import type { BufferAttribute, BufferGeometry } from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { Reserve } from './studio-webgpu';

// Mirror Three r170's storage for ordinary geometry attributes only. Compute
// outputs, interleaved data and custom layouts stay on Three's normal path.
type Backend = { get(attribute:BufferAttribute):{buffer?:GPUBuffer} };
type Uploaded = {attribute:BufferAttribute; buffer:GPUBuffer};
const slots=['position','index','normal','uv','color','tangent'];
const sliceBytes=256*1024, maxAttribute=4*1024*1024, maxJobs=32;
type Copy = {
  attribute:BufferAttribute; version:number; array:BufferAttribute['array'];
  buffer:GPUBuffer; offset:number;
};
type Job = {
  geometry:BufferGeometry; next:number; active?:Copy;
  ready:Promise<void>; finish:()=>void;
};

/** Upload ahead of activation in worker tasks. The queue orders completed
 * writes before subsequent draws. Until the last slice, the buffer is private
 * and a draw can immediately use Three's ordinary allocation instead. */
export class WebGPUUploads {
  private readonly backend:Backend;
  private readonly jobs=new Map<BufferGeometry,Job>();
  private readonly uploaded=new Map<BufferGeometry,Map<string,Uploaded>>();
  private timer?:ReturnType<typeof setTimeout>;
  private stopped=false;

  constructor(private renderer:WebGPURenderer,private device:GPUDevice,private reserve:Reserve) {
    this.backend=renderer.backend as unknown as Backend;
  }

  stage(geometry:BufferGeometry) {
    if(this.stopped || !this.renderer._attributes || !this.backend?.get)return;
    const pending=this.jobs.get(geometry);
    if(pending)return pending.ready;
    if(this.jobs.size>=maxJobs)return;
    let finish!:()=>void;
    const ready=new Promise<void>(done=>{finish=done;});
    this.jobs.set(geometry,{geometry,next:0,ready,finish});
    geometry.addEventListener('dispose',this.onDispose);
    this.schedule();
    return ready;
  }

  private schedule() {
    if(!this.stopped && this.timer===undefined && this.jobs.size)
      this.timer=setTimeout(this.tick,0);
  }

  private readonly tick=()=>{
    this.timer=undefined;
    const job=this.jobs.values().next().value;
    if(!job || this.stopped)return;
    try {
      const deadline=performance.now()+2;
      let budget=sliceBytes;
      while(job.next<slots.length && budget>0 && performance.now()<deadline) {
        const slot=slots[job.next];
        const attribute=slot==='index' ? job.geometry.index : job.geometry.getAttribute(slot);
        const previous=this.uploaded.get(job.geometry)?.get(slot);
        if(previous && previous.attribute!==attribute) {
          this.release(previous);
          this.uploaded.get(job.geometry)!.delete(slot);
        }
        if(!job.active && attribute && 'isBufferAttribute' in attribute)
          job.active=this.start(attribute,slot);
        if(job.active) {
          const {buffer,array,version,offset}=job.active;
          const a=job.active.attribute;
          if(attribute===a && version===a.version && array===a.array && !this.backend.get(a).buffer) {
            const size=Math.min(budget,array.byteLength-offset);
            this.device.queue.writeBuffer(buffer,offset,array.buffer as ArrayBuffer,array.byteOffset+offset,size);
            budget-=size;
            job.active.offset+=size;
            if(job.active.offset<array.byteLength)break;
            // Transfer ownership in one task. Three sees the uploaded version
            // and sends normal updates if the attribute changes before use.
            const data=this.renderer._attributes!.get(a) as {version?:number};
            data.version=version;
            this.backend.get(a).buffer=buffer;
            let owned=this.uploaded.get(job.geometry);
            if(!owned)this.uploaded.set(job.geometry,owned=new Map());
            owned.set(slot,{attribute:a,buffer});
          } else buffer.destroy();
          job.active=undefined;
          this.reserve('studio-upload',0);
        }
        job.next++;
      }
      if(job.next===slots.length)this.finish(job);
    } catch {
      // A speculative allocation or copy failed. No partial storage is bound.
      this.finish(job);
    }
    this.schedule();
  };

  private start(attribute:BufferAttribute,slot:string):Copy|undefined {
    const {array,version}=attribute;
    const bytes=array.byteLength;
    const index=slot==='index';
    if(!bytes || bytes%4 || bytes>maxAttribute ||
        (index ? !(array instanceof Uint16Array || array instanceof Uint32Array) : !(array instanceof Float32Array)) ||
        this.backend.get(attribute).buffer || !this.reserve('studio-upload',bytes))return;
    try {
      const usage=(index ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX) | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
      const buffer=this.device.createBuffer({size:bytes,usage,label:'SoftN upload '+slot});
      return {attribute,array,version,buffer,offset:0};
    } catch(error) {
      this.reserve('studio-upload',0);
      throw error;
    }
  }

  private finish(job:Job) {
    if(job.active) {
      job.active.buffer.destroy();
      this.reserve('studio-upload',0);
    }
    this.jobs.delete(job.geometry);
    if(!this.uploaded.has(job.geometry))job.geometry.removeEventListener('dispose',this.onDispose);
    job.finish();
  }

  private readonly onDispose=({target}:{target:BufferGeometry})=>this.retire(target);

  private release({attribute,buffer}:Uploaded) {
    if(this.backend.get(attribute).buffer===buffer)this.renderer._attributes?.delete(attribute);
  }

  private retire(geometry:BufferGeometry) {
    const job=this.jobs.get(geometry);
    if(job)this.finish(job);
    // A predicted object can disappear before Three registers its geometry
    // listener. Attribute deletion is idempotent when Three disposed it first.
    const owned=this.uploaded.get(geometry);
    if(owned)for(const copy of owned.values())this.release(copy);
    this.uploaded.delete(geometry);
    geometry.removeEventListener('dispose',this.onDispose);
  }

  dispose() {
    this.stopped=true;
    if(this.timer!==undefined)clearTimeout(this.timer);
    for(const job of this.jobs.values())this.finish(job);
    for(const geometry of this.uploaded.keys())this.retire(geometry);
  }
}
