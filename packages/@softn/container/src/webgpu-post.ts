import type { Camera, Scene, RenderTarget } from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { Reserve } from './studio-webgpu';
import { lensWGSL,postSettings } from './webgpu-lens';

// Composite directly to the canvas. HDR colour and scene depth never leave the device.
// Three's WebGPU backend owns the main target. Only the four bloom levels are external.
const common=`
struct Vertex { @builtin(position) position:vec4f, @location(0) uv:vec2f }
@vertex fn vertex(@builtin(vertex_index) i:u32) -> Vertex {
  let p=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Vertex(vec4f(2.*p-1.,0.,1.),vec2f(p.x,1.-p.y));
}
@group(0) @binding(0) var linearClamp:sampler;
@group(0) @binding(1) var source:texture_2d<f32>;
fn sampleColour(p:vec2f)->vec4f {return textureSampleLevel(source,linearClamp,p,0.);}
`;

const reduce=common+`
override extract:bool=false;
fn highlight(uv:vec2f)->vec3f{
  let c=clamp(sampleColour(uv).rgb,vec3f(0.),vec3f(12.));
  if(!extract){return c;}
  let p=max(c.r,max(c.g,c.b));
  return c*smoothstep(.65,1.45,p)*(1.-.5/max(.5,p));
}
@fragment fn fragment(in:Vertex)->@location(0) vec4f{
  let d=vec2f(.8)/vec2f(textureDimensions(source));
  let t=d*vec2f(1.,-1.);
  return vec4f((highlight(in.uv+d)+highlight(in.uv-d)+highlight(in.uv+t)+highlight(in.uv-t))*.25,1.);
}`;

const composite=common+lensWGSL+`
override useLens:bool=false;
@group(0) @binding(3) var nearGlow:texture_2d<f32>;
@group(0) @binding(4) var midGlow:texture_2d<f32>;
@group(0) @binding(5) var farGlow:texture_2d<f32>;
@group(0) @binding(6) var halo:texture_2d<f32>;

fn lightness(rgb:vec3f)->f32 { return dot(rgb,vec3f(.2126,.7152,.0722)); }
fn visibility(uv:vec2f)->f32 {
  let p=vec2i(uv*settings.dims.xy);
  let z=distanceAt(p);
  if(z<=0. || z>=settings.dims.w*.9999){return 1.;}
  let reach=settings.dims.z;
  let pixels=clamp(reach*settings.dims.y/max(z,1.)*.4,2.,18.);
  var sum=0.;
  var step=vec2f(1.,0.);
  for(var i=0;i<4;i++){
    let offset=vec2i(round(step*pixels*(.4+.2*f32(i))));
    let a=z-distanceAt(p+offset);
    let b=z-distanceAt(p-offset);
    // Opposed depth taps cancel first-order slopes, keeping inclined floors bright.
    let occlusion=smoothstep(.015,.24,(a+b)/reach)*(1.-smoothstep(.42,1.,max(abs(a),abs(b))/reach));
    sum+=occlusion;
    step=vec2f(step.x-step.y,step.y+step.x)*.70710678;
  }
  return max(.24,1.-.15*settings.effects.y*sum);
}

@fragment fn fragment(in:Vertex)->@location(0) vec4f {
  let uv=in.uv;
  let base=sampleColour(uv);
  let f=settings.effects;
  let g=settings.grade;
  var rgb=base.rgb;
  if(f.w>=2.){
    let d=vec2f(.67)/settings.dims.xy;
    let avg=(sampleColour(uv+d).rgb+sampleColour(uv-d).rgb+
      sampleColour(uv+vec2f(d.x,-d.y)).rgb+sampleColour(uv+vec2f(-d.x,d.y)).rgb)*.25;
    rgb+=.4*(avg-base.rgb)*smoothstep(.04,.25,abs(lightness(avg)-lightness(base.rgb)));
  }
  if(useLens && settings.focus.z>0.){rgb=lensSample(uv,rgb);}
  if(useLens && settings.sheen.x>0.){rgb=reflectScene(uv,rgb);}
  if(settings.dims.w>0. && f.y>0.){rgb*=visibility(uv);}
  if(f.x>0.){
    let glow=textureSampleLevel(nearGlow,linearClamp,uv,0.)*.16+textureSampleLevel(midGlow,linearClamp,uv,0.)*.29+
      textureSampleLevel(farGlow,linearClamp,uv,0.)*.31+textureSampleLevel(halo,linearClamp,uv,0.)*.24;
    rgb+=f.x*glow.rgb;
  }
  if(useLens && settings.haze.x>0.){rgb=scatterMist(uv,rgb);}
  rgb=max(vec3f(0.),rgb*g.x*vec3f(1.+g.w*.28,1.,1.-g.w*.24));
  rgb=max(vec3f(0.),mix(vec3f(lightness(rgb)),rgb,g.y));
  rgb=max(vec3f(0.),(rgb-.18)*g.z+.18);
  if(fract(f.w*.5)>.25){
    rgb=min(rgb,vec3f(100.));
    rgb=clamp((rgb*(2.51*rgb+.03))/(rgb*(2.43*rgb+.59)+.14),vec3f(0.),vec3f(1.));
  }
  let p=uv*2.-1.;
  rgb*=1.-f.z*smoothstep(.14,1.9,dot(p,p));
  let srgb=select(1.055*pow(rgb,vec3f(1./2.4))-.055,12.92*rgb,rgb<=vec3f(.0031308));
  return vec4f(srgb*base.a,base.a);
}`;

export class WebGPUPost {
  private readonly target:RenderTarget;
  private readonly sampler:GPUSampler;
  private readonly params:GPUBuffer;
  private readonly settings;
  private readonly levels:GPUTexture[]=[];
  private readonly reductions:GPURenderPipeline[];
  private readonly presentations:GPURenderPipeline[]=[];
  private readonly compositeModule:GPUShaderModule;
  private compositeEntries:GPUBindGroupEntry[]=[];
  private readonly presentationBindings:GPUBindGroup[]=[];
  private readonly reductionBindings:GPUBindGroup[]=[];
  private colour?:GPUTexture;

  constructor(kit:typeof import('three/webgpu'),private device:GPUDevice,private context:GPUCanvasContext) {
    this.target=new kit.RenderTarget(1,1,{type:kit.HalfFloatType,depthBuffer:true});
    this.target.depthTexture=new kit.DepthTexture(1,1,kit.FloatType);
    this.sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
    this.settings=postSettings(kit);
    this.params=device.createBuffer({size:this.settings.values.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.compositeModule=device.createShaderModule({code:composite});
    const module=device.createShaderModule({code:reduce});
    const reduction=(extract:number)=>{
      return device.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'vertex'},
        fragment:{module,entryPoint:'fragment',targets:[{format:'rgba16float'}],constants:{extract}}});
    };
    this.reductions=[reduction(1),reduction(0)];
  }

  // Specialize lazily. Even entirely disabled, dynamic ray loops slow down
  // the basic grade/bloom pass on software adapters. Cache at most two variants.
  private presentation(format:GPUTextureFormat,useLens:boolean) {
    const index=Number(useLens);
    const module=this.compositeModule;
    const pipeline=this.presentations[index]??=this.device.createRenderPipeline({
      layout:'auto',vertex:{module,entryPoint:'vertex'},
      fragment:{module,entryPoint:'fragment',targets:[{format}],constants:{useLens:index}},
    });
    this.presentationBindings[index]??=this.device.createBindGroup({
      layout:pipeline.getBindGroupLayout(0),entries:this.compositeEntries,
    });
    return index;
  }

  private resize(colour:GPUTexture,depth:GPUTexture) {
    this.clear();
    this.colour=colour;
    const views=[colour.createView()];
    let w=colour.width,h=colour.height;
    for(let i=0;i<4;i++){
      w=Math.max(1,w>>1);h=Math.max(1,h>>1);
      const next=this.device.createTexture({size:[w,h],format:'rgba16float',
        usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
      this.levels.push(next);
      views.push(next.createView());
    }
    const presentation:GPUBindingResource[]=[this.sampler,views[0],depth.createView(),...views.slice(1),{buffer:this.params}];
    this.compositeEntries=presentation.map((resource,binding)=>({binding,resource}));
    for(let i=0;i<4;i++){
      const resources=[this.sampler,views[i]];
      this.reductionBindings.push(this.device.createBindGroup({layout:this.reductions[i?1:0].getBindGroupLayout(0),
        entries:resources.map((resource,binding)=>({binding,resource}))}));
    }
  }

  render(renderer:WebGPURenderer,scene:Scene,camera:Camera,reserve:Reserve) {
    const surface=this.context.getCurrentTexture();
    const scale=Math.min(1,3072/Math.max(surface.width,surface.height),Math.sqrt(2097152/(surface.width*surface.height)));
    const w=Math.max(1,Math.floor(surface.width*scale)),h=Math.max(1,Math.floor(surface.height*scale));
    if(!reserve('gpu-post',w*h*16))throw new Error('Graphics memory limit');
    this.target.setSize(w,h);
    renderer.setRenderTarget(this.target);
    try{renderer.render(scene,camera);}finally{renderer.setRenderTarget(null);}
    const read=(t:unknown)=>(renderer.backend as unknown as {get:(item:unknown)=>{texture:GPUTexture}}).get(t).texture;
    const colour=read(this.target.texture);
    if(colour!==this.colour)this.resize(colour,read(this.target.depthTexture));
    this.settings.update(scene,camera,w,h);
    this.device.queue.writeBuffer(this.params,0,this.settings.values);
    const lens=scene.userData.softnLens;
    const index=this.presentation(surface.format,!!(lens?.aperture || lens?.reflections || lens?.mist));
    const encoder=this.device.createCommandEncoder();
    for(let i=scene.userData.softnBloom>0 ? 0:4;i<5;i++) {
      const pass=encoder.beginRenderPass({colorAttachments:[{
        view:(i===4 ? surface:this.levels[i]).createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,1],
      }]});
      pass.setPipeline(i===4?this.presentations[index]:this.reductions[i?1:0]);
      pass.setBindGroup(0,i===4?this.presentationBindings[index]:this.reductionBindings[i]);
      pass.draw(3);
      pass.end();
    }
    this.device.queue.submit([encoder.finish()]);
  }
  private clear(){
    for(const level of this.levels)level.destroy();
    this.levels.length=0;
    this.presentationBindings.length=0;
    this.reductionBindings.length=0;
    this.compositeEntries=[];
    this.colour=undefined;
  }
  dispose(){this.clear();this.target.dispose();this.params.destroy();}
}
