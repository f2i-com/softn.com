import type { BufferGeometry, Camera, Scene, WebGLRenderer } from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { StudioSky } from './studio-sky';
import { drawnSky, skyAngle, SkyDome } from './sky-dome';
import { WebGPUMaterials } from './webgpu-materials';
import { WebGPUPreparation } from './webgpu-preparation';
import { WebGPUUploads } from './webgpu-uploads';
import { WebGPUVisibility } from './webgpu-visibility';
import { WebGPUPost } from './webgpu-post';
import { cinematic } from './cinema-settings';
import { CinemaGPU } from './cinema-webgpu';
import { WebGPUViews } from './webgpu-reflections';
import { WebGPUPhysics } from './webgpu-physics';
import { WebGPUShaderCache } from './webgpu-shader-cache';
import { StudioShaderPlans } from './studio-shader-plans';

type CachedBackend={
  softnShaderModule?:(code:string,label:string)=>GPUShaderModule;
};

type WebGPU = typeof import('three/webgpu');
export type Reserve = (slot:string, bytes:number)=>boolean;

/** Only the trusted worker owns a GPU device. The app still submits bounded
 * scene deltas through the normal Three host. No adapter or device enters ZIPP. */
export async function prepareStudioGPU(url:string,post:boolean,scope?:string):Promise<StudioGPU> {
  const adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});
  if(!adapter)throw new Error('No WebGPU adapter');
  const canvas=new OffscreenCanvas(1,1);
  const context=canvas.getContext('webgpu');
  if(!context)throw new Error('WebGPU canvas unavailable');
  // Open storage while requesting the device. Start the known shaders
  // before importing Three so the compiler can run during vendor startup.
  const plans=scope ? new StudioShaderPlans(scope,url,post) : undefined;
  void plans?.read().catch(()=>plans.close());
  let renderer:WebGPURenderer|undefined,device:GPUDevice|undefined,shaders:WebGPUShaderCache|undefined;
  try {
    device=await adapter.requestDevice({
      requiredFeatures:(['float32-filterable','bgra8unorm-storage','texture-compression-bc'] as GPUFeatureName[])
        .filter(feature=>adapter.features.has(feature)),
    });
    shaders=new WebGPUShaderCache(device,navigator.gpu.getPreferredCanvasFormat(),plans);
    const kit=await import(/* @vite-ignore */ url) as WebGPU;
    renderer=new kit.WebGPURenderer({canvas:canvas as unknown as HTMLCanvasElement,context,device,
      alpha:true,antialias:!post,trackTimestamp:false});
    await renderer.init();
    if(!(renderer.backend as {isWebGPUBackend?:boolean}).isWebGPUBackend)throw new Error('WebGPU backend unavailable');
    const info=adapter.info as {isFallbackAdapter?:boolean}|undefined;
    return new StudioGPU(kit,renderer,canvas,device,context,info?.isFallbackAdapter===true,shaders);
  } catch(error) {
    try{renderer?.dispose();}catch{/* backend failed to initialize */}
    if(shaders)shaders.dispose();else plans?.close();
    device?.destroy();
    throw error;
  }
}

export class StudioGPU {
  private readonly materials:WebGPUMaterials;
  private readonly views:WebGPUViews;
  get shaderCache(){return this.shaders.stats;}
  private readonly preparation:WebGPUPreparation;
  private readonly uploads:WebGPUUploads;
  private readonly culling:WebGPUVisibility;
  get visibility(){return this.culling.stats;}
  private readonly physics:WebGPUPhysics;
  private readonly sky:StudioSky;
  private dome?:SkyDome;
  private post?:WebGPUPost;
  private cinema?:CinemaGPU;
  private stopped=false;
  private failed=false;
  private reserve?:Reserve;
  onFailure?:(reason:string)=>void;
  get healthy(){return !this.stopped && !this.failed;}
  // Three's node library identifies lights by constructor. Both vendor builds
  // have their own classes, so use the WebGPU module for lights as well.
  get lights(){return this.kit;}

  constructor(private kit:WebGPU,readonly renderer:WebGPURenderer,readonly canvas:OffscreenCanvas,
    private device:GPUDevice,private context:GPUCanvasContext,readonly software:boolean,private readonly shaders:WebGPUShaderCache) {
    const backend=renderer.backend as CachedBackend;
    backend.softnShaderModule=(code,label)=>this.shaders.module(code,label);
    this.materials=new WebGPUMaterials(kit);
    this.views=new WebGPUViews(kit);
    this.uploads=new WebGPUUploads(renderer,device,(key,bytes)=>this.reserve?.(key,bytes)??false);
    this.culling=new WebGPUVisibility(kit,renderer,device,()=>this.shaders.visibility());
    this.preparation=new WebGPUPreparation(renderer,this.materials,this.uploads);
    this.physics=new WebGPUPhysics(kit,renderer,device,()=>this.shaders.cloth());
    this.sky=new StudioSky(kit as unknown as typeof import('three'),bytes=>this.reserve?.('studio-sky',bytes)??true);
    renderer.onDeviceLost=()=>this.fail('WebGPU device lost');
    device.addEventListener('uncapturederror',this.error);
  }

  private readonly error=(event:GPUUncapturedErrorEvent)=>{
    if(this.stopped || this.failed)return;
    console.warn('SoftN WebGPU',event.error.message);
    this.fail('WebGPU validation error');
  };
  private fail(reason:string) {
    if(!this.healthy)return;
    this.failed=true;
    this.onFailure?.(reason);
  }

  // The mirror uses only the size, colour, shadow and clear interfaces here.
  // The WebGL scene pass and GL context calls stay on the WebGL branch.
  get controls(){return this.renderer as unknown as WebGLRenderer;}

  stageGeometry(geometry:BufferGeometry) {
    if(this.healthy)void this.uploads.stage(geometry);
  }

  render(scene:Scene,camera:Camera,reserve:Reserve,walls?:Float32Array):string|undefined {
    if(!this.healthy)return 'WebGPU device unavailable';
    this.reserve=reserve;
    const lens=scene.userData.softnLens;
    const hooks=this.views.prepare(this.renderer,scene,camera,reserve);
    if(!this.materials.begin(scene,hooks))return 'A material requires WebGL 2';
    const environment=scene.environment,background=scene.background;
    const intensity=scene.environmentIntensity,angle=scene.environmentRotation.y;
    const bgIntensity=scene.backgroundIntensity,bgAngle=scene.backgroundRotation.y;
    try {
      const issue=this.physics.begin(scene,reserve);
      if(issue)return issue;
      const sky=this.sky.prepare(scene), drawn=!!drawnSky(scene);
      if(sky) {
        const env=scene.userData.softnEnvironment;
        scene.environment=sky;
        scene.environmentIntensity=env.intensity;
        scene.environmentRotation.y=skyAngle(scene);
        if(env.background && !drawn){
          scene.background=sky;
          scene.backgroundIntensity=env.intensity;
          scene.backgroundRotation.y=scene.environmentRotation.y;
        }
      }
      if(drawn)(this.dome??=new SkyDome(this.kit,true)).begin(scene,camera);
      this.views.capture(this.renderer,scene,camera);
      this.culling.begin(scene,camera,reserve,walls);
      const composite=lens || scene.userData.softnBloom || scene.userData.softnOcclusion;
      const film=!!lens && cinematic(lens);
      if(film) {
        this.post?.suspend();
        this.cinema??=new CinemaGPU(this.kit,this.device,this.context,this.shaders);
        this.cinema.render(this.renderer,scene,camera,reserve,lens);
      } else if(composite) {
        this.cinema?.suspend();
        this.post??=new WebGPUPost(this.kit,this.device,this.context,this.shaders);
        this.post.render(this.renderer,scene,camera,reserve);
      } else {
        const held=this.post?.suspend(),used=this.cinema?.suspend();
        if(held || used)reserve('gpu-post',0);
        this.renderer.render(scene,camera);
      }
      this.preparation.schedule(scene,camera,film ? this.cinema?.target : composite ? this.post?.target : undefined);
    } finally {
      this.dome?.end();
      this.culling.end();
      this.physics.end();
      this.materials.end();
      scene.environment=environment;
      scene.background=background;
      scene.environmentIntensity=intensity;
      scene.environmentRotation.y=angle;
      scene.backgroundIntensity=bgIntensity;
      scene.backgroundRotation.y=bgAngle;
    }
  }

  dispose(){
    if(this.stopped)return;
    this.stopped=true;
    this.onFailure=undefined;
    this.device.removeEventListener('uncapturederror',this.error);
    try {
      delete (this.renderer.backend as CachedBackend).softnShaderModule;
      this.shaders.dispose();
      this.preparation.dispose();
      this.uploads.dispose();
      this.culling.dispose();
      this.post?.dispose();
      this.cinema?.dispose();
      this.views.dispose();
      this.physics.dispose();
      this.sky.dispose();
      this.dome?.dispose();
      this.materials.dispose();
      this.renderer.dispose();
    } finally {
      this.context.unconfigure();
      this.device.destroy();
    }
  }
}
