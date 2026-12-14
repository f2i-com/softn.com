import type { Camera, InstancedMesh, MeshStandardMaterial, Scene } from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { Reserve } from './studio-webgpu';

type GPU=typeof import('three/webgpu');
type Backend={
  softnIndirect?:boolean;
  softnVisibility?:WebGPUVisibility;
  get(attribute:object):{buffer?:GPUBuffer};
};
type DrawObject={
  object:InstancedMesh; camera:Camera; context:object; scene:Scene;
  material:InstancedMesh['material']; bundle?:object; getIndirect():unknown;
};
type Stream={
  array:ArrayBufferView; isInstancedInterleavedBuffer?:boolean; isInstancedBufferAttribute?:boolean;
  stride?:number; itemSize?:number; meshPerAttribute?:number;
};
type Parameters={vertexCount:number;instanceCount:number;firstVertex:number};
type State={currentPass:GPURenderPassEncoder;currentSets:{attributes:Record<number,unknown>}};

// One allocation per renderer, shared by every eligible draw. Excess draws
// retain Three's ordinary instance streams. No GPU results cross into ZIPP.
const maxInstances=8192, maxBatches=128, batchWords=24, drawWords=5;
const kernel=`
struct Batch {
  model:mat4x4f, sphere:vec4f,
  first:u32, count:u32, tinted:u32, sway:f32,
};
struct Args { vertices:u32, count:atomic<u32>, start:u32, base:u32, first:u32 };
@group(0) @binding(0) var<uniform> planes:array<vec4f,6>;
@group(0) @binding(1) var<storage,read> batches:array<Batch>;
@group(0) @binding(2) var<storage,read> transforms:array<mat4x4f>;
@group(0) @binding(3) var<storage,read> colours:array<f32>;
@group(0) @binding(4) var<storage,read_write> matrices:array<mat4x4f>;
@group(0) @binding(5) var<storage,read_write> tints:array<f32>;
@group(0) @binding(6) var<storage,read_write> draws:array<Args>;

@compute @workgroup_size(64)
fn visible(@builtin(global_invocation_id) id:vec3u) {
  let batch=batches[id.y];
  if(id.x>=batch.count){return;}
  let src=batch.first+id.x;
  let transform=transforms[src];
  let frame=batch.model*transform;
  let centre=frame*vec4f(batch.sphere.xyz,1.);
  // Project the transformed sphere onto each world-space plane. This
  // handles non-uniform scale, rotation and shear without underestimating.
  for(var i=0u;i<6u;i++) {
    let p=planes[i];
    let axes=vec3f(dot(frame[0],p),dot(frame[1],p),dot(frame[2],p));
    let radius=batch.sphere.w*length(axes)+batch.sway;
    let tolerance=0.00001*(1.+abs(p.w)+dot(abs(centre.xyz),abs(p.xyz)));
    if(dot(centre,p)< -radius-tolerance){return;}
  }
  let dst=batch.first+atomicAdd(&draws[id.y].count,1u);
  matrices[dst]=transform;
  if(batch.tinted!=0u){
    for(var i=0u;i<3u;i++){ tints[3u*dst+i]=colours[3u*src+i]; }
  }
}`;

/** r170 supplies the final draw parameters and already uploaded instance
 * buffers. Compact copies only for the main view. A shadow or reflection
 * camera always sees the original batch, as do raycasts and scripts. */
export class WebGPUVisibility {
  readonly stats={batches:0,instances:0};
  private readonly backend:Backend;
  private readonly metadata=new Float32Array(batchWords*maxBatches);
  private readonly words=new Uint32Array(this.metadata.buffer);
  private readonly args=new Uint32Array(drawWords*maxBatches);
  private readonly planes=new Float32Array(24);
  private readonly buffers:GPUBuffer[]=[];
  private pipeline?:GPUComputePipeline;
  private group?:GPUBindGroup;
  private encoder?:GPUCommandEncoder;
  private context?:object;
  private scene?:Scene;
  private camera?:Camera;
  private reserve?:Reserve;
  private columns=0;
  private compiling=false;
  private disabled=false;

  constructor(private kit:GPU,renderer:WebGPURenderer,private device:GPUDevice) {
    this.backend=renderer.backend as unknown as Backend;
  }

  begin(scene:Scene,camera:Camera,reserve:Reserve) {
    this.stats.batches=this.stats.instances=0;
    if(this.disabled || !this.backend.softnIndirect || scene.userData.softnGPUCulling===false ||
       (camera as {isArrayCamera?:boolean}).isArrayCamera)return;
    this.scene=scene;
    this.camera=camera;
    this.reserve=reserve;
    this.backend.softnVisibility=this;
  }

  private compile(){
    if(this.compiling)return;
    this.compiling=true;
    try {
      const module=this.device.createShaderModule({label:'SoftN visibility',code:kernel});
      void this.device.createComputePipelineAsync({label:'SoftN visibility',layout:'auto',compute:{module,entryPoint:'visible'}})
        .then(pipeline=>{if(!this.disabled)this.pipeline=pipeline;},()=>{this.disabled=true;});
    }catch{this.disabled=true;}
  }

  private allocate() {
    if(this.group)return true;
    const sizes=[96,this.metadata.byteLength,64*maxInstances,12*maxInstances,64*maxInstances,12*maxInstances,this.args.byteLength];
    if(!this.reserve?.('studio-visibility',sizes.reduce((a,b)=>a+b,0)))return false;
    try {
      const u=GPUBufferUsage;
      const input=u.COPY_DST|u.STORAGE, output=u.VERTEX|u.STORAGE;
      const flags=[u.COPY_DST|u.UNIFORM,input,input,input,output,output,input|u.INDIRECT|u.COPY_SRC];
      const labels=['planes','batches','transforms','colours','visible matrices','visible colours','draws'];
      for(const [i,size] of sizes.entries())this.buffers.push(this.device.createBuffer({
        label:'SoftN visibility '+labels[i],size,usage:flags[i],
      }));
      this.group=this.device.createBindGroup({layout:this.pipeline!.getBindGroupLayout(0),
        entries:this.buffers.map((buffer,binding)=>({binding,resource:{buffer}}))});
      return true;
    }catch{
      this.dispose();
      return false;
    }
  }

  draw(draw:DrawObject,params:Parameters,streams:Stream[],indexed:boolean,state:State) {
    const {object,material,context}=draw;
    const {instanceCount:count,vertexCount,firstVertex}=params;
    const {batches,instances}=this.stats;
    if(count<32 || instances+count>maxInstances || batches>=maxBatches || !vertexCount ||
       this.disabled || !this.camera || draw.camera!==this.camera || draw.scene!==this.scene ||
       (this.context && this.context!==context) || draw.bundle || draw.getIndirect()!=null ||
       !object.frustumCulled || 'isSkinnedMesh' in object || object.morphTargetInfluences ||
       'isInstancedBufferGeometry' in object.geometry || material!==object.material || Array.isArray(material) ||
       material.transparent || !material.depthWrite || !material.depthTest || (material as MeshStandardMaterial).displacementMap)return false;
    // A node material can change vertex positions beyond the source bounds.
    // Only the known foliage adapter supplies a bounded displacement.
    const foliage=material.userData.softnFoliageBreeze;
    if(foliage) {
      if(!foliage.isVector2 || !Number.isFinite(foliage.x) || !Number.isFinite(foliage.y))return false;
    } else if(!(material as MeshStandardMaterial).isMeshStandardMaterial || 'isNodeMaterial' in material)return false;
    const sphere=object.geometry.boundingSphere;
    if(!sphere || !Number.isFinite(sphere.radius) || sphere.radius<0)return false;
    let matrix=-1,colour=-1;
    for(const [slot,stream] of streams.entries()){
      if(!stream.isInstancedInterleavedBuffer && !stream.isInstancedBufferAttribute)continue;
      if(stream.meshPerAttribute!==1 || !(stream.array instanceof Float32Array))return false;
      if(stream.array===object.instanceMatrix.array && stream.stride===16)matrix=slot;
      else if(stream.array===object.instanceColor?.array && stream.itemSize===3)colour=slot;
      else return false;
    }
    if(matrix<0 || (object.instanceColor && colour<0))return false;
    if(!this.pipeline){this.compile();return false;}
    const transform=this.backend.get(streams[matrix]).buffer;
    const tint=colour<0 ? undefined : this.backend.get(streams[colour]).buffer;
    if(!transform || transform.size<64*count || !(transform.usage&GPUBufferUsage.COPY_SRC) ||
       (colour>=0 && (!tint || tint.size<12*count || !(tint.usage&GPUBufferUsage.COPY_SRC))))return false;
    if(!this.allocate())return false;
    if(!this.encoder) {
      const projection=new this.kit.Matrix4().multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse);
      const frustum=new this.kit.Frustum().setFromProjectionMatrix(projection,this.kit.WebGPUCoordinateSystem);
      for(const [i,plane] of frustum.planes.entries()) {
        plane.normal.toArray(this.planes,i*4);
        this.planes[i*4+3]=plane.constant;
      }
      this.context=context;
      this.encoder=this.device.createCommandEncoder({label:'SoftN visibility'});
    }
    const pos=batches*batchWords;
    object.matrixWorld.toArray(this.metadata,pos);
    sphere.center.toArray(this.metadata,pos+16);
    // The grass shader can collapse petals to the origin and displace the
    // tip by up to |breeze| * height in world space.
    this.metadata[pos+19]=foliage ? Math.max(sphere.radius,sphere.center.length()) : sphere.radius;
    this.words[pos+20]=instances;
    this.words[pos+21]=count;
    this.words[pos+22]=tint?1:0;
    this.metadata[pos+23]=foliage ? Math.max(0,sphere.center.y+sphere.radius)*Math.hypot(foliage.x,foliage.y) : 0;
    this.args[batches*drawWords]=vertexCount;
    this.args[batches*drawWords+2]=firstVertex;
    this.columns=Math.max(this.columns,Math.ceil(count/64));
    const [,,source,tints,matrices,colours,indirect]=this.buffers;
    this.encoder.copyBufferToBuffer(transform,0,source,instances*64,count*64);
    if(tint)this.encoder.copyBufferToBuffer(tint,0,tints,instances*12,count*12);
    const pass=state.currentPass;
    pass.setVertexBuffer(matrix,matrices,instances*64,count*64);
    state.currentSets.attributes[matrix]=null;
    if(tint){
      pass.setVertexBuffer(colour,colours,instances*12,count*12);
      state.currentSets.attributes[colour]=null;
    }
    if(indexed)pass.drawIndexedIndirect(indirect,batches*drawWords*4);
    else pass.drawIndirect(indirect,batches*drawWords*4);
    this.stats.instances+=count;
    this.stats.batches++;
    return true;
  }

  finish(context:object) {
    if(context!==this.context || !this.encoder)return;
    const [planes,metadata,,,,,args]=this.buffers;
    const {queue}=this.device;
    queue.writeBuffer(planes,0,this.planes);
    queue.writeBuffer(metadata,0,this.metadata,0,this.stats.batches*batchWords);
    queue.writeBuffer(args,0,this.args,0,this.stats.batches*drawWords);
    const pass=this.encoder.beginComputePass({label:'SoftN visibility'});
    pass.setPipeline(this.pipeline!);
    pass.setBindGroup(0,this.group!);
    pass.dispatchWorkgroups(this.columns,this.stats.batches);
    pass.end();
    const commands=this.encoder.finish();
    this.encoder=undefined;
    return commands;
  }

  end(){
    this.backend.softnVisibility=undefined;
    this.context=this.encoder=this.scene=this.camera=undefined;
    this.columns=0;
  }

  dispose(){
    this.disabled=true;
    this.end();
    for(const buffer of this.buffers)buffer.destroy();
    this.buffers.length=0;
    this.group=this.pipeline=undefined;
    this.reserve?.('studio-visibility',0);
  }
}
