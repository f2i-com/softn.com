import { filterVariants, type ShaderPlan, type ShaderVariant } from './studio-shader-plans';
import { composite, compositeFine, reduce } from './webgpu-post';
import { clothDescriptors, createClothKernels, type ClothKernels } from './webgpu-physics';
import { visibilityKernel } from './webgpu-visibility';

type PostVariant=Exclude<ShaderVariant,'cloth'|'visibility'>;
const source=(key:PostVariant)=>key==='extract'||key==='reduce' ? reduce : key.endsWith('Fine') ? compositeFine : composite;
const maxModules=48, maxSourceChars=512*1024;

// Native handles never cross devices or the guest boundary. A stored plan
// selects only the small, closed set of descriptors shipped with this build.
export class WebGPUShaderCache {
  private warmPipelines=0;
  private moduleHits=0;
  get stats() {
    const ready=this.post.size+(this.clothPrograms?2:0)+(this.visibleReady && !this.used.has('visibility')?1:0);
    return {warmPipelines:this.warmPipelines,moduleHits:this.moduleHits,readyPipelines:ready};
  }
  private modules=new Map<string,GPUShaderModule>();
  private chars=0;
  private post=new Map<PostVariant,{format:GPUTextureFormat;pipeline:GPURenderPipeline}>();
  private clothPrograms?:ClothKernels;
  private visible?:Promise<GPUComputePipeline>;
  private visibleReady=false;
  private used=new Set<ShaderVariant>();
  private loaded=false;
  private stopped=false;
  private save?:ReturnType<typeof setTimeout>;

  constructor(private device:GPUDevice,private format:GPUTextureFormat,private plan?:ShaderPlan) {
    if(plan)void this.restore(plan);
  }

  private async restore(plan:ShaderPlan) {
    try {
      const known=filterVariants(await plan.read());
      if(this.stopped)return;
      this.loaded=true;
      if(this.used.size)this.scheduleSave();
      // The read and async pipeline requests are never on the launch path.
      for(const key of known)if(!this.used.has(key))void this.warm(key).catch(()=>{});
    } catch {
      // Storage denial, a blocked database or an incompatible store is a miss.
      plan.close();
    }
  }

  private record(key:ShaderVariant) {
    if(this.used.has(key))return;
    this.used.add(key);
    if(this.loaded)this.scheduleSave();
  }

  private scheduleSave() {
    if(this.save===undefined)this.save=setTimeout(()=>this.flush(),50);
  }

  private flush() {
    this.save=undefined;
    try{this.plan?.write([...this.used]);}catch{/* Quota or version change. */}
  }

  // Three drops its last reference to a stage when a streamed cell leaves.
  // Reuse only byte-identical generated WGSL, with bounded device-local LRU.
  module(code:string,label:string) {
    const old=this.modules.get(code);
    if(old) {
      this.modules.delete(code);
      this.modules.set(code,old);
      this.moduleHits++;
      return old;
    }
    const module=this.device.createShaderModule({code,label});
    if(code.length>maxSourceChars || this.stopped)return module;
    while(this.modules.size>=maxModules || this.chars+code.length>maxSourceChars) {
      const first=this.modules.keys().next().value!;
      this.chars-=first.length;
      this.modules.delete(first);
    }
    this.chars+=code.length;
    this.modules.set(code,module);
    return module;
  }

  private spec(key:PostVariant,format:GPUTextureFormat,code:string):GPURenderPipelineDescriptor {
    const module=this.module(code,'SoftN '+key);
    const constants:Record<string,number>=key==='reduce'||key==='extract'
      ? {extract:Number(key==='extract')} : {useLens:Number(key.startsWith('lens'))};
    return {label:'SoftN '+key,layout:'auto',vertex:{module,entryPoint:'vertex'},
      fragment:{module,entryPoint:'fragment',targets:[{format}],constants}};
  }

  private async warm(key:ShaderVariant) {
    if(key==='visibility') {
      this.visible=this.compileVisibility();
      try {await this.visible;this.visibleReady=!this.stopped;}
      catch {this.visible=undefined;}
    } else if(key==='cloth') {
      const {layout,simulate,publish}=clothDescriptors(this.device);
      const [a,b]=await Promise.all([this.device.createComputePipelineAsync(simulate),
        this.device.createComputePipelineAsync(publish)]);
      if(!this.stopped && !this.used.has(key))this.clothPrograms={layout,simulate:a,publish:b};
    } else {
      const reduction=key==='reduce' || key==='extract';
      const format=reduction?'rgba16float':this.format;
      const pipeline=await this.device.createRenderPipelineAsync(this.spec(key,format,source(key)));
      if(!this.stopped && !this.used.has(key))this.post.set(key,{format,pipeline});
    }
  }

  // First use consumes a prepared handle or creates one immediately. A late
  // speculative result must never replace a live pipeline and its bindings.
  render(key:PostVariant,format:GPUTextureFormat,code:string) {
    this.record(key);
    const ready=this.post.get(key);
    this.post.delete(key);
    if(ready?.format===format && code===source(key)) {
      this.warmPipelines++;
      return ready.pipeline;
    }
    return this.device.createRenderPipeline(this.spec(key,format,code));
  }

  cloth() {
    this.record('cloth');
    if(!this.clothPrograms)return createClothKernels(this.device);
    const programs=this.clothPrograms;
    this.clothPrograms=undefined;
    this.warmPipelines+=2;
    return programs;
  }

  private compileVisibility() {
    const module=this.module(visibilityKernel,'SoftN visibility');
    return this.device.createComputePipelineAsync({label:'SoftN visibility',layout:'auto',compute:{module,entryPoint:'visible'}});
  }

  async visibility() {
    this.record('visibility');
    if(this.visible) {
      if(this.visibleReady)this.warmPipelines++;
      try{return await this.visible;}
      catch(error){if(this.stopped)throw error;}
    }
    return this.compileVisibility();
  }

  dispose() {
    this.stopped=true;
    if(this.save!==undefined){clearTimeout(this.save);this.flush();}
    this.plan?.close();
    this.modules.clear();
    this.post.clear();
    this.chars=0;
    this.visible=undefined;
    this.clothPrograms=undefined;
  }
}
