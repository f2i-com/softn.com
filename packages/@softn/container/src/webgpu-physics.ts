import type {BufferAttribute,BufferGeometry,Mesh,Scene} from 'three';
import type {Reserve} from './studio-webgpu';
import type {ClothTopology,ClothFrame,ClothPacket} from './webgpu-physics-data';
import {clothKernel} from './webgpu-physics-kernel';

type GPU=typeof import('three/webgpu');
type Renderer=InstanceType<GPU['WebGPURenderer']>;
type NativeAttributes={
  createStorageAttribute(attribute:BufferAttribute):void;
  get(attribute:BufferAttribute):{buffer:GPUBuffer};
};

function initialState(points:number[]) {
  const state=new Float32Array(points.length/3*8);
  for(let i=0;i<points.length/3;i++)state.set([points[3*i],points[3*i+1],points[3*i+2],1],8*i);
  return state;
}

function packTable(data:ClothTopology) {
  const {points,links,triangles,slots}=data;
  const count=points.length/3;
  const rows=Array.from({length:count},()=>({edges:[] as number[],faces:[] as number[]}));
  for(let i=0;i<links.length;i+=4) {
    const a=links[i],b=links[i+1],rest=links[i+2],strength=links[i+3];
    rows[a].edges.push(b,rest,strength,0);
    rows[b].edges.push(a,rest,strength,0);
  }
  for(let i=0;i<triangles.length;i+=3) {
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2];
    rows[a].faces.push(b,c,0,0);
    rows[b].faces.push(c,a,0,0);
    rows[c].faces.push(a,b,0,0);
  }
  const table=new Float32Array((count+slots.length+triangles.length)*4+links.length*2);
  slots.forEach((point,i)=>table[4*(i+count)]=point);
  let k=4*(count+slots.length);
  rows.forEach(({edges,faces},i)=>{
    table.set([k/4,edges.length/4,(k+edges.length)/4,faces.length/4],i*4);
    table.set(edges,k); k+=edges.length;
    table.set(faces,k); k+=faces.length;
  });
  return table;
}

export interface ClothKernels {
  layout:GPUBindGroupLayout;
  simulate:GPUComputePipeline;
  publish:GPUComputePipeline;
}

// Both warm and first-use paths must share the same explicit layout.
export function clothDescriptors(device:GPUDevice) {
  const types:GPUBufferBindingType[]=['storage','read-only-storage','read-only-storage','uniform','storage','storage'];
  const layout=device.createBindGroupLayout({entries:types.map((type,binding)=>({
    binding,visibility:GPUShaderStage.COMPUTE,buffer:{type},
  }))});
  const bindings=device.createPipelineLayout({bindGroupLayouts:[layout]});
  const module=device.createShaderModule({label:'SoftN cloth',code:clothKernel});
  const spec=(entryPoint:string)=>({layout:bindings,compute:{module,entryPoint}});
  return {layout,simulate:spec('simulate'),publish:spec('publish')};
}

export function createClothKernels(device:GPUDevice):ClothKernels {
  const {layout,simulate,publish}=clothDescriptors(device);
  return {layout,simulate:device.createComputePipeline(simulate),publish:device.createComputePipeline(publish)};
}

class Cloth {
  readonly geometry:BufferGeometry;
  readonly source:BufferGeometry;
  private readonly clock=new Float32Array(28);
  private readonly sizes=new Uint32Array(this.clock.buffer,96);
  private readonly controls:Float32Array;
  private readonly storage:GPUBuffer[];
  private readonly outputs:GPUBuffer[];
  private readonly group:GPUBindGroup;
  private tick=-1;
  constructor(readonly object:Mesh,private topology:ClothTopology,private device:GPUDevice,
    backend:NativeAttributes,private kernels:ClothKernels) {
    this.source=object.geometry;
    const state=initialState(topology.points),table=packTable(topology);
    this.controls=new Float32Array(160+state.length);
    const buffer=(data:Float32Array,usage=GPUBufferUsage.STORAGE)=>{
      const b=device.createBuffer({size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST});
      device.queue.writeBuffer(b,0,data.buffer as ArrayBuffer);
      return b;
    };
    this.storage=[buffer(state),buffer(table),buffer(this.controls),buffer(this.clock,GPUBufferUsage.UNIFORM)];
    // Allocate normal packed vec3 vertex buffers with STORAGE usage before
    // Three first sees the geometry. Its regular material/shadow pipelines
    // consume these very same buffers; there is no GPU-to-JS copy.
    const geometry=this.geometry=this.source.clone();
    this.outputs=['position','normal'].map(name=>{
      const a=geometry.getAttribute(name) as BufferAttribute;
      backend.createStorageAttribute(a);
      return backend.get(a).buffer;
    });
    this.group=device.createBindGroup({layout:kernels.layout,
      entries:this.storage.concat(this.outputs).map((buffer,binding)=>({binding,resource:{buffer}}))});
  }

  /** A fresh topology packet signals a reset, even at the same tick.
   * Keep the output geometry and bindings if the storage layout still fits. */
  reset(next:ClothTopology) {
    const old=this.topology;
    if(next===old)return true;
    if(next.points.length!==old.points.length || next.links.length!==old.links.length ||
       next.slots.length!==old.slots.length || next.triangles.length!==old.triangles.length)return false;
    this.device.queue.writeBuffer(this.storage[0],0,initialState(next.points).buffer);
    const same=(a:number[],b:number[])=>a.every((v,i)=>v===b[i]);
    if(!same(next.links,old.links) || !same(next.slots,old.slots) || !same(next.triangles,old.triangles))
      this.device.queue.writeBuffer(this.storage[1],0,packTable(next).buffer);
    this.topology=next;
    this.tick=-1;
    return true;
  }

  encode(encoder:GPUCommandEncoder,f:ClothFrame) {
    if(this.tick===f.tick)return;
    const n=this.topology.points.length/3;
    const steps=Math.min(12,Math.max(0,f.tick-Math.max(0,this.tick)));
    this.tick=f.tick;
    const a=this.controls;
    a.fill(0);
    a.set(f.solids);
    for(let i=0;i<f.pins.length;i+=4) {
      const p=f.pins;
      a.set([p[i+1],p[i+2],p[i+3],1],160+p[i]*8);
    }
    for(let i=0;i<f.kicks.length;i+=4) {
      const k=f.kicks;
      const first=k[i]<0?0:k[i],end=k[i]<0?n:k[i]+1;
      for(let j=first;j<end;j++)for(let axis=0;axis<3;axis++)a[164+j*8+axis]+=k[i+1+axis];
    }
    this.clock.set(f.params);
    this.clock[23]=f.solids.length/20;
    this.sizes.set([n,this.topology.slots.length,f.passes,steps]);
    this.device.queue.writeBuffer(this.storage[2],0,a.buffer as ArrayBuffer);
    this.device.queue.writeBuffer(this.storage[3],0,this.clock.buffer);
    const pass=encoder.beginComputePass();
    pass.setBindGroup(0,this.group);
    if(steps) {
      pass.setPipeline(this.kernels.simulate);
      pass.dispatchWorkgroups(1);
    }
    pass.setPipeline(this.kernels.publish);
    pass.dispatchWorkgroups(Math.ceil(this.sizes[1]/64));
    pass.end();
  }

  dispose() {
    for(const buffer of this.storage)buffer.destroy();
    this.geometry.dispose();
    // A hidden parent or a failed render may prevent Three from ever
    // seeing a storage attribute. GPUBuffer.destroy is idempotent.
    for(const buffer of this.outputs)buffer.destroy();
  }
}

export class WebGPUPhysics {
  private readonly entries=new Map<Mesh,Cloth>();
  private readonly active:Cloth[]=[];
  private kernels?:ClothKernels;
  private reserve?:Reserve;
  constructor(_kit:GPU,private renderer:Renderer,private device:GPUDevice,
    private getKernels?:()=>ClothKernels) {}

  begin(scene:Scene,reserve:Reserve):string|undefined {
    if(scene.userData.softnHasCloth===false && !this.entries.size)return;
    this.reserve=reserve;
    const requested:Mesh[]=[];
    scene.traverse(child=>{
      if(child.userData.softnCloth && requested.length<=8)requested.push(child as Mesh);
    });
    if(!requested.length && !this.entries.size)return;
    if(requested.length>8)return 'Cloth count limit';
    let bytes=0,particles=0;
    for(const obj of requested) {
      const {topology:t}=obj.userData.softnCloth as ClothPacket;
      const g=obj.geometry;
      if(!g || Object.keys(g.attributes).length>5 || g.index && g.index.count>12288)return 'Unsupported cloth geometry';
      for(const a of Object.values(g.attributes)) {
        if(a.count!==t.slots.length || a.itemSize>4)return 'Unsupported cloth attributes';
        bytes+=a.array.byteLength;
      }
      for(const name of ['position','normal']){
        const a=g.attributes[name];
        if(a?.itemSize!==3 || !(a?.array instanceof Float32Array))return 'Unsupported cloth vertices';
      }
      const n=t.points.length/3;
      particles+=n;
      bytes+=1024+n*80+(t.slots.length+t.triangles.length)*16+t.links.length*8+(g.index?.array.byteLength ?? 0);
    }
    if(particles>2048 || !reserve('gpu-cloth',bytes))return 'Cloth memory limit';
    for(const [obj,c] of this.entries) {
      if(!requested.includes(obj) || c.source!==obj.geometry || !c.reset(obj.userData.softnCloth.topology)) {
        c.dispose();
        this.entries.delete(obj);
      }
    }
    let encoder:GPUCommandEncoder|undefined;
    for(const obj of requested) {
      if(!obj.visible)continue;
      const {topology,frame}=obj.userData.softnCloth as ClothPacket;
      let cloth=this.entries.get(obj);
      if(!cloth) {
        this.kernels??=this.getKernels?.() ?? createClothKernels(this.device);
        cloth=new Cloth(obj,topology,this.device,this.renderer.backend as unknown as NativeAttributes,this.kernels);
        this.entries.set(obj,cloth);
      }
      encoder??=this.device.createCommandEncoder();
      cloth.encode(encoder,frame);
      this.active.push(cloth);
      obj.geometry=cloth.geometry;
    }
    if(encoder)this.device.queue.submit([encoder.finish()]);
  }

  end() {
    for(const c of this.active)c.object.geometry=c.source;
    this.active.length=0;
  }

  dispose() {
    this.end();
    for(const c of this.entries.values())c.dispose();
    this.entries.clear();
    this.reserve?.('gpu-cloth',0);
  }
}
