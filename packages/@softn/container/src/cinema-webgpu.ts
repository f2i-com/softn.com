import type { Camera, Matrix4, Mesh, MeshStandardMaterial, Scene, SkinnedMesh, Skeleton, Vector2 } from 'three';
import type { NodeMaterial, WebGPURenderer } from 'three/webgpu';
import { CinemaFrame } from './cinema';
import { cinemaSource } from './cinema-dialect';
import { cinemaLibrary, cinemaPasses, encode, rows, type CinemaPassName } from './cinema-shaders';
import { cinemaSize, CinemaSurfaces, wgslSurface, type SurfaceInfo, type SurfaceMaterials } from './cinema-surfaces';
import type { GameLens } from './lens';
import type { Reserve } from './studio-webgpu';

type Kit=typeof import('three/webgpu');
type Three=typeof import('three');
type Bones=Skeleton & {softnBefore?:Float32Array};
interface Picture { texture:GPUTexture; view:GPUTextureView; width:number; height:number }

/** The surface materials of the WebGPU renderer, one for each copy. */
function gpuSurfaces(g:Kit,frame:CinemaFrame,depth:{value:import('three').DepthTexture},terms:{value:import('three').Vector4}):SurfaceMaterials {
  interface Inputs { was:{value:Matrix4}; rough:{value:number}; metal:{value:number}; bump?:{value:Vector2} }
  const inputs=new WeakMap<object,Inputs>();
  const kernel=g.wgslFn(wgslSurface) as unknown as (...args:unknown[])=>ReturnType<Kit['vec4']>;
  // These live as long as the renderer, so every material reads the same ones.
  const steady=g.uniform(frame.steady,'mat4'),earlier=g.uniform(frame.earlier,'mat4');
  const depthTerms=g.uniform(terms.value,'vec4');
  return {
    make(proxy:Mesh,source:MeshStandardMaterial|undefined) {
      const material=new g.NodeMaterial() as NodeMaterial & {fragmentNode:unknown};
      material.blending=g.NoBlending;
      const own:Inputs={was:g.uniform(new g.Matrix4(),'mat4'),rough:g.uniform(1,'float'),metal:g.uniform(0,'float')};
      const was=own.was as unknown as ReturnType<Kit['mat4']>;
      let rest=g.vec4(g.positionLocal,1) as unknown as ReturnType<Kit['vec4']>;
      if((proxy as SkinnedMesh).isSkinnedMesh) {
        const {length}=(proxy as SkinnedMesh).skeleton.bones;
        const bones=g.referenceBuffer('skeleton.softnBefore','mat4',length,undefined as never) as unknown as {element(i:unknown):ReturnType<Kit['mat4']>};
        const index=g.attribute('skinIndex','uvec4') as unknown as Record<string,unknown>;
        const weight=g.attribute('skinWeight','vec4') as unknown as Record<string,ReturnType<Kit['float']>>;
        const bound=g.reference('bindMatrix','mat4',undefined as never).mul(g.vec4(g.positionGeometry,1));
        const part=(axis:string)=>bones.element(index[axis]).mul(bound).mul(weight[axis]);
        rest=g.reference('bindMatrixInverse','mat4',undefined as never)
          .mul(part('x').add(part('y')).add(part('z')).add(part('w'))) as unknown as typeof rest;
      }
      const world=g.modelWorldMatrix.mul(g.vec4(g.positionLocal,1));
      const here=g.varying(steady.mul(world)),there=g.varying(earlier.mul(was.mul(rest)));
      const seen=g.varying(g.cameraViewMatrix.mul(world).xyz);
      const turned=g.varying(g.cameraViewMatrix.mul(g.vec4(g.modelNormalMatrix.mul(g.normalLocal),0)).xyz);
      const maps=[source?.normalMap,source?.roughnessMap,source?.metalnessMap];
      const picture=maps.find(Boolean);
      picture?.updateMatrix();
      const chart=picture ? g.varying(g.uniform(picture.matrix,'mat3').mul(g.vec3(g.uv(),1)).xy) : g.vec2(0);
      const read=(map:typeof picture|null)=>map ? g.texture(map,chart) : g.vec4(1);
      if(source?.normalMap)own.bump=g.uniform(source.normalScale,'vec2');
      material.fragmentNode=kernel(here,there,seen,turned,chart,
        g.textureLoad(depth.value as never,g.ivec2(g.screenCoordinate.xy)),depthTerms,
        maps[0] ? read(maps[0]) : g.vec4(.5,.5,1,1),own.bump ?? g.vec2(0),
        (own.rough as unknown as ReturnType<Kit['float']>).mul(read(maps[1]).y),
        (own.metal as unknown as ReturnType<Kit['float']>).mul(read(maps[2]).z),g.frontFacing);
      inputs.set(material,own);
      return material;
    },
    update(proxy,info:SurfaceInfo) {
      const own=inputs.get(proxy.material as object)!;
      own.was.value.copy(info.was);
      own.rough.value=info.rough;
      own.metal.value=info.metal;
      const skeleton=(proxy as SkinnedMesh).skeleton as Bones|undefined;
      if(skeleton)skeleton.softnBefore??=new Float32Array(skeleton.boneMatrices);
    },
    keepBones(skeleton:Bones) {
      skeleton.softnBefore?.set(skeleton.boneMatrices);
    },
  };
}

/** The cinematic pipeline on WebGPU. The passes are those of WebGL 2. */
export class CinemaGPU {
  readonly target;
  private readonly frame;
  private readonly surface;
  private readonly surfaces;
  private readonly terms:{value:import('three').Vector4};
  private readonly uniforms:GPUBuffer;
  private readonly sampler:GPUSampler;
  private readonly pipelines=new Map<string,{pipeline:GPURenderPipeline;layout:GPUBindGroupLayout}>();
  private work:Picture[]=[];
  private glow:Picture[]=[];
  private eye:Picture[]=[];
  private tiles?:Picture;
  private readonly blank:Picture;
  private readonly far:GPUTextureView;
  private readonly spare:GPUTexture[]=[];
  private readonly views=new WeakMap<GPUTexture,GPUTextureView>();
  private readonly tint;
  private readonly nothing;
  private turn=0;
  private active=false;

  constructor(kit:Kit,private readonly device:GPUDevice,private readonly context:GPUCanvasContext,
    private readonly shaders?:{module(code:string,label:string):GPUShaderModule}) {
    const T=kit as unknown as Three;
    this.frame=new CinemaFrame(T,true);
    this.target=new kit.RenderTarget(1,1,{type:kit.HalfFloatType,depthBuffer:true});
    this.target.depthTexture=new kit.DepthTexture(1,1,kit.FloatType);
    this.surface=new kit.RenderTarget(1,1,{type:kit.FloatType,minFilter:kit.NearestFilter,magFilter:kit.NearestFilter,depthBuffer:true});
    this.terms={value:new kit.Vector4()};
    this.surfaces=new CinemaSurfaces(T,gpuSurfaces(kit,this.frame,{value:this.target.depthTexture},this.terms));
    this.tint=new kit.Color();
    this.nothing=new kit.Color(0);
    this.uniforms=device.createBuffer({size:this.frame.values.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
    this.blank=this.picture(1,1,'rgba16float');
    // One pixel of shadow map where nothing stands in the light.
    const lit=device.createTexture({size:[1,1],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    this.far=lit.createView();
    this.spare.push(lit,this.blank.texture);
    const encoder=device.createCommandEncoder();
    encoder.beginRenderPass({colorAttachments:[],
      depthStencilAttachment:{view:this.far,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'}}).end();
    device.queue.submit([encoder.finish()]);
  }

  private picture(width:number,height:number,format:GPUTextureFormat='rgba16float'):Picture {
    const texture=this.device.createTexture({size:[width,height],format,
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    return {texture,view:texture.createView(),width,height};
  }

  private pipeline(name:CinemaPassName,format:GPUTextureFormat) {
    const key=name+format;
    let made=this.pipelines.get(key);
    if(!made) {
      const pass=cinemaPasses.find(p=>p.name===name)!;
      const code=cinemaSource(pass,cinemaLibrary,name==='finish' ? encode : undefined).wgsl;
      const label='SoftN '+name;
      const module=this.shaders?.module(code,label) ?? this.device.createShaderModule({code,label});
      const visibility=GPUShaderStage.FRAGMENT;
      // Movement is kept in full floats, which many devices cannot filter.
      const layout=this.device.createBindGroupLayout({entries:[
        {binding:0,visibility,buffer:{type:'uniform'}},{binding:1,visibility,sampler:{type:'filtering'}},
        ...pass.textures.map(({name:t,kind},i)=>({binding:i+2,visibility,
          texture:{sampleType:(kind ? 'depth' : t==='surface' ? 'unfilterable-float' : 'float') as GPUTextureSampleType}})),
      ]});
      const pipeline=this.device.createRenderPipeline({label,
        layout:this.device.createPipelineLayout({bindGroupLayouts:[layout]}),
        vertex:{module,entryPoint:'vertex'},fragment:{module,entryPoint:'fragment',targets:[{format}]}});
      this.pipelines.set(key,made={pipeline,layout});
    }
    return made;
  }

  private resize(w:number,h:number) {
    if(this.work[0]?.width===w && this.work[0].height===h)return;
    this.clear();
    this.work=[0,1,2].map(()=>this.picture(w,h));
    this.tiles=this.picture(Math.ceil(w/16),Math.ceil(h/16));
    this.glow=[1,2,3,4].map(i=>this.picture(Math.max(1,w>>i),Math.max(1,h>>i)));
    this.eye=[this.picture(1,1),this.picture(1,1)];
  }

  private view(texture:GPUTexture) {
    let view=this.views.get(texture);
    if(!view)this.views.set(texture,view=texture.createView());
    return view;
  }

  render(renderer:WebGPURenderer,scene:Scene,camera:Camera,reserve:Reserve,lens:GameLens) {
    const canvas=this.context.getCurrentTexture();
    const fit=cinemaSize(canvas.width,canvas.height,lens,scene.userData.softnFast===true,bytes=>reserve('gpu-post',bytes));
    if(!fit)throw new Error('Graphics memory limit');
    const {w,h}=fit,{frame}=this;
    this.active=true;
    this.target.setSize(w,h);
    this.surface.setSize(w,h);
    this.resize(w,h);
    renderer.getClearColor(this.tint as never);
    const alpha=renderer.getClearAlpha();
    const read=(t:unknown)=>(renderer.backend as unknown as {get:(item:unknown)=>{texture:GPUTexture}}).get(t).texture;
    frame.begin(camera,lens,w,h,performance.now());
    let sun:import('three').DirectionalLight|undefined;
    try {
      renderer.setRenderTarget(this.target);
      renderer.render(scene,camera);
      sun=frame.fill(scene,camera,lens,h);
      this.terms.value.fromArray(frame.values,rows.depth*4);
      const moving=lens.edges==='temporal' || lens.edges==='fine' || !!lens.motionBlur;
      this.surfaces.begin(scene,camera,moving,!!lens.reflections,frame.cut);
      renderer.setClearColor(this.nothing,0);
      renderer.setRenderTarget(this.surface);
      renderer.render(this.surfaces.scene,camera);
      this.surfaces.end();
    } finally {
      renderer.setRenderTarget(null);
      renderer.setClearColor(this.tint as never,alpha);
      frame.end(camera);
    }
    frame.finish();

    const v=frame.values;
    this.device.queue.writeBuffer(this.uniforms,0,v);
    const encoder=this.device.createCommandEncoder();
    const run=(name:CinemaPassName,to:Picture|undefined,textures:Record<string,GPUTextureView>)=>{
      const {pipeline,layout}=this.pipeline(name,to ? 'rgba16float' : canvas.format);
      const pass=encoder.beginRenderPass({colorAttachments:[{view:to?.view ?? canvas.createView(),
        loadOp:'clear',storeOp:'store',clearValue:[0,0,0,1]}]});
      const names=cinemaPasses.find(p=>p.name===name)!.textures;
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,this.device.createBindGroup({layout,entries:[
        {binding:0,resource:{buffer:this.uniforms}},{binding:1,resource:this.sampler},
        ...names.map((t,i)=>({binding:i+2,resource:textures[t.name]})),
      ]}));
      pass.draw(3);
      pass.end();
    };
    const depth=this.view(read(this.target.depthTexture)), surface=this.view(read(this.surface.texture));
    let source=this.view(read(this.target.texture));
    if(v[rows.contact*4]>0 || v[rows.contact*4+2]>0 || lens.reflections || lens.mist) {
      const map=(sun?.shadow.map as unknown as {depthTexture?:unknown}|undefined)?.depthTexture;
      const shadow=map ? read(map) : undefined;
      run('lit',this.work[2],{source,depth,surface,shadow:shadow ? this.view(shadow) : this.far});
      source=this.work[2].view;
    }
    if(v[rows.state*4]>0) {
      const [now,then]=this.turn ? [this.work[0],this.work[1]] : [this.work[1],this.work[0]];
      this.turn^=1;
      run('temporal',now,{source,depth,surface,history:then.view});
      source=now.view;
    }
    const smear=v[rows.motion*4]>0;
    if(smear || lens.aperture) {
      if(smear)run('tiles',this.tiles,{depth,surface});
      const to=source===this.work[2].view ? this.work[0] : this.work[2];
      run('camera',to,{source,depth,surface,tiles:smear ? this.tiles!.view : this.blank.view});
      source=to.view;
    }
    const bloom=v[rows.detail*4+1]>0;
    if(bloom)this.glow.forEach((level,i)=>run(i ? 'reduce' : 'extract',level,{source:i ? this.glow[i-1].view : source}));
    if(lens.autoExposure) {
      this.eye.reverse();
      run('exposure',this.eye[0],{source,history:this.eye[1].view});
    }
    const glow=(i:number)=>bloom ? this.glow[i].view : this.blank.view;
    run('finish',undefined,{source,nearGlow:glow(0),midGlow:glow(1),farGlow:glow(2),halo:glow(3),exposure:this.eye[0].view});
    this.device.queue.submit([encoder.finish()]);
  }

  private clear() {
    for(const p of [...this.work,...this.glow,...this.eye,...this.tiles ? [this.tiles] : []])p.texture.destroy();
    this.work=[];
    this.glow=[];
    this.eye=[];
    this.tiles=undefined;
    this.frame.restart();
  }
  /** Give the memory back while a game does without these effects. */
  suspend() {
    if(!this.active)return false;
    this.active=false;
    this.clear();
    this.target.dispose();
    this.surface.dispose();
    return true;
  }
  dispose() {
    this.suspend();
    this.surfaces.dispose();
    for(const texture of this.spare)texture.destroy();
    this.uniforms.destroy();
  }
}
