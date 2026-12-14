import type { Camera, Material, Matrix4, Mesh, Scene, ShaderMaterial, Texture, WebGLRenderTarget } from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { reflectedCamera, reflectionPlanes, reflectionSize, type ReflectionSlot, type WaterSurfaces } from './planar-reflection';
import type { Reserve } from './studio-webgpu';
import type { WebGPUMaterialHooks } from './webgpu-materials';

type GPU=typeof import('three/webgpu');
type Three=typeof import('three');
interface Binding {
  matrix:{value:Matrix4};
  enabled:{value:number};
  reflection:{value:Texture};
  screen?:{value:Texture};
}

// WebGPU samples from the top left. Both the projection matrix and the
// distortion offsets use this convention. Keep the wave field in world
// space so coplanar tiles join even when their mesh scales differ.
const waves=`
fn waveField(world:vec3f, normal:vec3f, model:mat4x4f, eye:vec3f, pixel:vec2f,
  projected:vec4f, paint:vec3f, accent:vec3f, t:f32, amount:f32, clarity:f32,
  reflectivity:f32, ready:f32)->mat4x4f {
  let up=normalize(model[1].xyz);
  let right=normalize(cross(up,select(vec3f(1.,0.,0.),vec3f(0.,0.,1.),abs(up.z)<.95)));
  let forward=cross(right,up);
  let plane=vec2f(dot(world,right),dot(world,forward));
  let a=dot(plane,vec2f(2.4,4.2))+t*1.7;
  let b=dot(plane,vec2f(-2.7,1.8))-t*1.3;
  let c=dot(plane,vec2f(1.8,9.3))+sin(b)+t;
  let wave=vec2f(.55*cos(a)-.54*cos(b)+.13*cos(c),.7*cos(a)+.25*cos(b)+.45*cos(c))*amount;
  let x=model[0].xyz;
  let y=model[1].xyz;
  let z=model[2].xyz;
  let lengths=max(vec3f(dot(x,x),dot(y,y),dot(z,z)),vec3f(1e-10));
  let surface=normalize((model*vec4f(normal/lengths,0.)).xyz);
  let n=normalize(surface+(right*wave.x+forward*wave.y)*.094);
  let v=normalize(eye-world);
  let rim=pow(1.-clamp(dot(n,v),0.,1.),4.);
  let tint=mix(paint,accent,.09+.09*sin(a)*cos(c)+.16*rim);
  let top=smoothstep(.6,.98,dot(surface,up));
  let shine=mix(reflectivity,1.,rim)*top*ready;
  let sparkle=pow(max(0.,dot(reflect(-v,n),normalize(vec3f(.42,.46,-.82)))),180.);
  let spec=accent*(sparkle*.58+amount*.24*smoothstep(1.76,2.,cos(c)+cos(a)))*top;
  let displacement=wave*vec2f(1.,-1.);
  let reflection=projected.xy/max(.001,projected.w)+displacement*.014;
  return mat4x4f(vec4f(tint,clarity),vec4f(spec,shine),
    clamp(vec4f(reflection,pixel-displacement*.009),vec4f(.001),vec4f(.999)),vec4f(0.));
}`;
const pool=`
fn pool(data:mat4x4f, reflection:vec4f, background:vec4f)->vec4f {
  let water=mix(data[0].rgb,background.rgb,data[0].a);
  return vec4f(mix(water,reflection.rgb,data[1].a)+data[1].rgb,1.);
}`;
const mirror=`
fn mirror(p:vec4f, normal:vec3f, axis:vec3f, pigment:vec3f, amount:f32, ready:f32, reflected:vec4f)->vec4f {
  let sampleUV=p.xy/max(p.w,.00001);
  let valid=p.w>0. && dot(normal,axis)>.99 && all(sampleUV>=vec2f(0.)) && all(sampleUV<=vec2f(1.));
  return vec4f(mix(pigment,reflected.rgb,select(0.,amount*ready,valid)),1.);
}`;

/** Offscreen scene colour and clipped planar reflections. No canvas readback.
 * Each mesh gets its own texture binding even when materials are shared. */
export class WebGPUViews {
  private readonly slots:ReflectionSlot[]=[];
  private readonly surfaces:WaterSurfaces=new Map();
  private readonly selected=new Map<Mesh,ReflectionSlot>();
  private readonly bindings=new WeakMap<Mesh,Binding>();
  private readonly excluded:Mesh[]=[];
  private readonly empty;
  private readonly size;
  private readonly hooks:WebGPUMaterialHooks={planar:(...args)=>this.planar(...args)};
  private screen?:WebGLRenderTarget;
  private reserve?:Reserve;
  private screenActive=false;
  private readonly three:Three;
  constructor(private g:GPU) {
    this.three=g as unknown as Three;
    this.size=new g.Vector2();
    this.empty=new g.DataTexture(new Uint8Array([0,0,0,255]),1,1);
    this.empty.needsUpdate=true;
  }

  private readonly planar:NonNullable<WebGPUMaterialHooks['planar']>=(obj,m,target,uniform)=>{
    const g=this.g;
    const view=this.selected.get(obj);
    const matrix=g.uniform(new g.Matrix4(),'mat4');
    const enabled=g.uniform(0,'float');
    const world=g.modelWorldMatrix.mul(g.vec4(g.positionGeometry,1));
    const projected=g.varying(matrix.mul(world));
    const normal=g.varying(g.normalGeometry);
    const pigment=uniform('pigment','vec3'),amount=uniform('strength','float');
    const f=(name:string)=>uniform(name,'float');
    const kernel=(text:string)=>g.wgslFn(text) as unknown as (...args:unknown[])=>ReturnType<GPU['mat4']>;
    const texture=view?.target.texture ?? this.empty;
    target.vertexNode=g.cameraProjectionMatrix.mul(g.cameraViewMatrix).mul(world);
    if(m.defines.SOFTN_WATER===1) {
      const data=kernel(waves)(g.varying(world.xyz),normal,g.modelWorldMatrix,g.cameraPosition,g.screenUV,
        projected,pigment,uniform('accent','vec3'),f('time'),amount,f('clarity'),f('reflectivity'),enabled).toVar();
      const coords=data.element(g.uint(2));
      const reflection=g.texture(texture,coords.xy,g.float(0));
      const screen=g.texture(this.hooks.screen ?? this.empty,coords.zw,g.float(0));
      target.fragmentNode=kernel(pool)(data,reflection,screen);
      this.bindings.set(obj,{matrix,enabled,reflection,screen});
    } else {
      const face=m.defines.SOFTN_MIRROR_AXIS;
      const axis=new g.Vector3().setComponent(Math.abs(face)-1,Math.sign(face));
      const uv=projected.xy.div(projected.w.max(.00001));
      const reflection=g.texture(texture,uv,f('mirrorRoughness').mul(6));
      target.fragmentNode=kernel(mirror)(projected,normal,g.vec3(axis),pigment,amount,enabled,reflection);
      this.bindings.set(obj,{matrix,enabled,reflection});
    }
  };

  private target(w:number,h:number) {
    return new this.g.WebGLRenderTarget(w,h,{minFilter:this.g.LinearMipmapLinearFilter,generateMipmaps:true});
  }

  prepare(renderer:WebGPURenderer,scene:Scene,camera:Camera,reserve:Reserve) {
    const g=this.g;
    this.reserve=reserve;
    this.screenActive=false;
    this.surfaces.clear();
    this.selected.clear();
    this.excluded.length=0;
    scene.traverseVisible(child=>{
      if(!child.layers.test(camera.layers))return;
      const obj=child as Mesh;
      const m=obj.material as ShaderMaterial;
      if(!m || !m.visible)return;
      const planar=m.isShaderMaterial && (m.defines?.SOFTN_WATER===1 || !!m.defines?.SOFTN_MIRROR_AXIS);
      const reads=m.isShaderMaterial && m.defines?.SOFTN_SCENE_COLOR===1;
      if(planar)this.surfaces.set(obj,[m]);
      if(reads)this.screenActive=true;
      if(reads || planar || m.transparent)this.excluded.push(obj);
    });
    renderer.getDrawingBufferSize(this.size);
    const {x,y}=this.size;
    if(this.screenActive){
      const scale=Math.min(1,2048/Math.max(1,x,y),1024/Math.sqrt(Math.max(1,x*y)));
      const w=Math.max(1,Math.floor(x*scale)),h=Math.max(1,Math.floor(y*scale));
      if(!reserve('gpu-screen',w*h*12))throw new Error('Scene capture memory limit');
      if(!this.screen)this.screen=this.target(w,h);
      else this.screen.setSize(w,h);
    } else if(this.screen) {
      this.screen.dispose();
      this.screen=undefined;
      reserve('gpu-screen',0);
    }
    this.hooks.screen=this.screen?.texture;
    if(!this.surfaces.size) {
      if(this.slots.length)this.releasePlanes();
      return this.hooks;
    }
    // Choose the WebGPU projection before clipping. Otherwise the renderer
    // updates the camera on first draw, overwriting its oblique near plane.
    if(camera.coordinateSystem!==g.WebGPUCoordinateSystem) {
      camera.coordinateSystem=g.WebGPUCoordinateSystem;
      (camera as import('three').PerspectiveCamera).updateProjectionMatrix();
    }
    const {surfaces,groups,limit}=reflectionPlanes(this.three,camera,this.surfaces,scene.userData.softnReflectionPlanes);
    const {count,w,h}=reflectionSize(x,y,Math.min(groups.length,limit),bytes=>reserve('gpu-planar',bytes));
    while(this.slots.length>count)this.slots.pop()!.target.dispose();
    if(!count)reserve('gpu-planar',0);
    for(let i=0;i<count;i++) {
      const slot=this.slots[i]??={target:this.target(w,h),matrix:new g.Matrix4()};
      slot.target.setSize(w,h);
      reflectedCamera(this.three,camera,groups[i].plane,slot);
      groups[i].slot=slot;
    }
    for(const [obj,group] of surfaces)if(group.slot)this.selected.set(obj,group.slot);
    return this.hooks;
  }

  capture(renderer:WebGPURenderer,scene:Scene,camera:Camera) {
    if(!this.screen && !this.surfaces.size)return;
    for(const obj of this.surfaces.keys()){
      const b=this.bindings.get(obj);
      if(!b)continue;
      const slot=this.selected.get(obj);
      b.enabled.value=slot?1:0;
      if(slot)b.matrix.value.copy(slot.matrix);
      b.reflection.value=slot?.target.texture ?? this.empty;
      if(b.screen)b.screen.value=this.screen?.texture ?? this.empty;
    }
    if(!this.screen && !this.slots.length)return;
    const prior=renderer.getRenderTarget(),clear=renderer.autoClear;
    const hidden=new Set<Material>();
    try {
      for(const obj of this.excluded) {
        const mat=obj.material as Material;
        if(mat.visible){mat.visible=false;hidden.add(mat);}
      }
      renderer.autoClear=true;
      for(let i=0;i<this.slots.length;i++){
        renderer.setRenderTarget(this.slots[i].target);
        renderer.render(scene,this.slots[i].camera!);
      }
      if(this.screen) {
        renderer.setRenderTarget(this.screen);
        renderer.render(scene,camera);
      }
    } finally {
      for(const mat of hidden)mat.visible=true;
      renderer.setRenderTarget(prior);
      renderer.autoClear=clear;
    }
  }

  private releasePlanes(){
    for(const slot of this.slots)slot.target.dispose();
    this.slots.length=0;
    this.reserve?.('gpu-planar',0);
  }

  dispose(){
    this.releasePlanes();
    this.screen?.dispose();
    this.reserve?.('gpu-screen',0);
    this.empty.dispose();
    this.selected.clear();
    this.surfaces.clear();
    this.excluded.length=0;
  }
}
