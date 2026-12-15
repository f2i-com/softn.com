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
  stride?:number; itemSize?:number; meshPerAttribute?:number; version?:number; usage?:number;
};
type Parameters={vertexCount:number;instanceCount:number;firstVertex:number};
type State={currentPass:GPURenderPassEncoder;currentSets:{attributes:Record<number,unknown>}};

// One allocation per renderer, shared by every eligible draw. Excess draws
// retain Three's ordinary instance streams. No GPU results cross into ZIPP.
const maxInstances=8192, maxBatches=128, batchWords=44, drawWords=5;
const levels=3, historySlots=64;
type InstanceLOD={owner:number;bias:number;slots:Uint32Array;count:number};
type History={bank:number;stamp:number;owner:number};
// Pack four independent 16-lane jobs per workgroup, including tails.
const groupSize=64, jobSize=16, maxJobs=maxInstances/jobSize+maxBatches;
const maxWalls=12, wallWords=36, headerWords=28, cameraOffset=headerWords+maxJobs;
const wallOffset=cameraOffset+16;
export const visibilityKernel=`
struct Wall {
  // Plane count, farthest depth, depth-buffer bound, projection error.
  bounds:vec4f, edges:array<vec4f,8>,
};
struct View {
  planes:array<vec4f,6>,
  // Wall count, orthographic flag, depth separation and job count.
  info:vec4f,
  jobs:array<vec4u,${maxJobs/4}>,
  worldToView:mat4x4f,
  walls:array<Wall,${maxWalls}>,
};
struct Batch {
  model:mat4x4f, sphere:vec4f,
  first:u32, count:u32, tinted:u32, sway:f32,
  projection:f32, bank:u32, stamp:u32, pad:u32,
  ids:array<vec4u,4>,
};
struct Args { vertices:u32, count:atomic<u32>, start:u32, base:u32, first:u32 };
@group(0) @binding(0) var<uniform> view:View;
@group(0) @binding(1) var<storage,read> batches:array<Batch>;
@group(0) @binding(2) var<storage,read> transforms:array<mat4x4f>;
@group(0) @binding(3) var<storage,read> colours:array<f32>;
@group(0) @binding(4) var<storage,read_write> matrices:array<mat4x4f>;
@group(0) @binding(5) var<storage,read_write> tints:array<f32>;
@group(0) @binding(6) var<storage,read_write> draws:array<Args>;
@group(0) @binding(7) var<storage,read_write> history:array<vec2u>;

// Same diameter and hysteresis bands as DetailLevels.levelFor. Use the
// original member ordinal even if another object just left this draw.
fn detail(slot:u32,index:u32,frame:mat4x4f)->u32 {
  let packed=batches[slot].ids[index/16u][(index/4u)%4u];
  let ordinal=(packed>>((index%4u)*8u))&63u;
  let key=batches[slot].bank*${historySlots}u+ordinal;
  let stamp=batches[slot].stamp;
  let last=history[key];
  let previous=select(0u,last.y,last.x==stamp);
  let d=select(-(view.worldToView*frame[3]).z,1.,view.info.y!=0.);
  var level=0u;
  if(d>0.){
    let scale=max(length(frame[0].xyz),max(length(frame[1].xyz),length(frame[2].xyz)));
    let size=batches[slot].projection*scale/d;
    if(size<select(0.165,0.135,previous==0u)){
      level=select(1u,2u,size<select(0.036,0.044,previous==2u));
    }
  }
  history[key]=vec2u(stamp,level);
  return level;
}

// Support radius of a transformed sphere in the given direction.
fn extent(frame:mat4x4f,p:vec4f,r:f32)->f32 {
  let axes=vec3f(dot(frame[0],p),dot(frame[1],p),dot(frame[2],p));
  return r*length(axes);
}

fn hidden(frame:mat4x4f,centre:vec4f,r:f32,sway:f32)->bool {
  let local=view.worldToView*frame;
  let point=view.worldToView*centre;
  let d= -point.z;
  let padding=0.002+0.001*abs(d)+0.00002*(length(centre.xyz)+length(view.worldToView[3].xyz));
  let reach=extent(local,vec4f(0.,0.,1.,0.),r)+sway+padding;
  let nearest=d-reach;
  if(nearest<=0.){return false;}
  var depth=nearest;
  if(view.info.y==0.){depth= -1./nearest;}
  depth-=view.info.z;
  // A single opaque wall must strictly cover every point of the bound.
  // Test each inward edge against the ellipsoid, even for rotated scales.
  for(var i=0u;i<u32(view.info.x);i++) {
    let wall=view.walls[i].bounds;
    if(nearest<=wall.y || depth<=wall.z){continue;}
    let margin=sway+padding+wall.w*max(1.,d+reach);
    var covered=true;
    for(var j=0u;j<u32(wall.x);j++){
      let edge=view.walls[i].edges[j];
      if(dot(edge,point)<=extent(local,edge,r)+margin){
        covered=false;
        break;
      }
    }
    if(covered){return true;}
  }
  return false;
}

@compute @workgroup_size(${groupSize})
fn visible(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32) {
  let task=group.x*4u+lane/${jobSize}u;
  if(task>=u32(view.info.w)){return;}
  let job=view.jobs[task/4u][task%4u];
  let slot=job&255u;
  let index=(job>>8u)+lane%${jobSize}u;
  let batch=batches[slot];
  if(index>=batch.count){return;}
  let src=batch.first+index;
  let transform=transforms[src];
  let frame=batch.model*transform;
  var level=0u;
  if(batch.projection>0.){level=detail(slot,index,frame);}
  let centre=frame*vec4f(batch.sphere.xyz,1.);
  // Project the transformed sphere onto each world-space plane. This
  // handles non-uniform scale, rotation and shear without underestimating.
  for(var i=0u;i<6u;i++) {
    let p=view.planes[i];
    let radius=extent(frame,p,batch.sphere.w)+batch.sway;
    let tolerance=0.00001*(1.+abs(p.w)+dot(abs(centre.xyz),abs(p.xyz)));
    if(dot(centre,p)< -radius-tolerance){return;}
  }
  if(view.info.x>0. && hidden(frame,centre,batch.sphere.w,batch.sway)){return;}
  let draw=level*${maxBatches}u+slot;
  let dst=level*${maxInstances}u+batch.first+atomicAdd(&draws[draw].count,1u);
  matrices[dst]=transform;
  if(batch.tinted!=0u){
    for(var i=0u;i<3u;i++){ tints[3u*dst+i]=colours[3u*src+i]; }
  }
}`;

// A guest supplies only bounded, finite, camera-local wall records. Reject
// the whole packet on a bad record and keep the frustum pass available.
function validWalls(data:Float32Array) {
  const n=data[0];
  if(!Number.isInteger(n) || n<1 || n>maxWalls || data.length!==4+n*wallWords ||
     (data[1]!==0 && data[1]!==1) || !(data[2]>0) || !Number.isFinite(data[2]))return false;
  for(let i=4;i<data.length;i+=wallWords) {
    const edges=data[i];
    if(!Number.isInteger(edges) || edges<3 || edges>8 || !(data[i+1]>0) || data[i+3]<0)return false;
    for(let k=1;k<4+4*edges;k++)if(!Number.isFinite(data[i+k]))return false;
  }
  return true;
}

/** r170 supplies the final draw parameters and already uploaded instance
 * buffers. Compact copies only for the main view. A shadow or reflection
 * camera always sees the original batch, as do raycasts and scripts. */
export class WebGPUVisibility {
  readonly stats:{batches:number;instances:number;reused?:number;workgroups?:number;occluders?:number;lodInstances?:number}={batches:0,instances:0};
  private readonly backend:Backend;
  private readonly metadata=new Float32Array(batchWords*maxBatches);
  private readonly words=new Uint32Array(this.metadata.buffer);
  private readonly prior=new Uint32Array(batchWords);
  private readonly args=new Uint32Array(drawWords*maxBatches*levels);
  private readonly histories=new WeakMap<InstancedMesh,History>();
  private readonly stamps=new Uint32Array(maxBatches);
  private readonly lastUsed=new Float64Array(maxBatches);
  private frame=0;
  private readonly view=new Float32Array(wallOffset+maxWalls*wallWords);
  private readonly jobs=new Uint32Array(this.view.buffer,headerWords*4,maxJobs);
  private walls?:Float32Array;
  private readonly projection:InstanceType<GPU['Matrix4']>;
  private readonly frustum:InstanceType<GPU['Frustum']>;
  private readonly bufferIds=new WeakMap<GPUBuffer,number>();
  private nextId=1;
  private readonly sources=new Float64Array(maxBatches*4);
  private readonly buffers:GPUBuffer[]=[];
  private pipeline?:GPUComputePipeline;
  private group?:GPUBindGroup;
  private encoder?:GPUCommandEncoder;
  private context?:object;
  private scene?:Scene;
  private camera?:Camera;
  private reserve?:Reserve;
  private reusable=0;
  private changedView=false;
  private firstDirty=maxBatches;
  private lastDirty=-1;
  private finished=false;
  private compiling=false;
  private disabled=false;

  constructor(private kit:GPU,renderer:WebGPURenderer,private device:GPUDevice,
    private warmVisibility?:()=>Promise<GPUComputePipeline>) {
    this.backend=renderer.backend as unknown as Backend;
    this.projection=new kit.Matrix4();
    this.frustum=new kit.Frustum();
  }

  begin(scene:Scene,camera:Camera,reserve:Reserve,walls?:Float32Array) {
    this.frame++;
    delete this.stats.lodInstances;
    delete this.stats.occluders;
    this.stats.batches=this.stats.instances=0;
    this.stats.reused=this.stats.workgroups=undefined;
    if(this.disabled || !this.backend.softnIndirect || scene.userData.softnGPUCulling===false ||
       (camera as {isArrayCamera?:boolean}).isArrayCamera)return;
    this.scene=scene;
    this.camera=camera;
    this.walls=walls && validWalls(walls) ? walls : undefined;
    this.reserve=reserve;
    this.backend.softnVisibility=this;
  }

  // A depth bias or a custom comparison can intentionally draw through
  // a wall. Stencil writes must run even for fully hidden instances.
  private ordinaryDepth(material:MeshStandardMaterial) {
    return !material.transparent && material.depthWrite && material.depthTest &&
      !material.polygonOffset && !material.stencilWrite && !material.displacementMap &&
      (material.depthFunc===this.kit.LessEqualDepth || material.depthFunc===this.kit.LessDepth);
  }

  // Called only for invalidated aggregate bounds by the patched renderer.
  // If an individual draw later exceeds its budget, drawing the original
  // stream is always safe. Shadow and reflection cameras keep Three's test.
  projectInstances(object:InstancedMesh,camera:Camera) {
    const material=object.material as MeshStandardMaterial;
    return !!this.pipeline && camera===this.camera && !this.finished &&
      object.count>=4 && object.count<=maxInstances && !object.morphTargetInfluences &&
      material.isMeshStandardMaterial && !('isNodeMaterial' in material) && this.ordinaryDepth(material);
  }

  // Evict the least recently drawn group only when a new owner arrives.
  // The stamp makes reuse safe without reading back or clearing GPU memory.
  private historyFor(mesh:InstancedMesh,owner:number) {
    let entry=this.histories.get(mesh);
    if(!entry || this.stamps[entry.bank]!==entry.stamp || owner!==entry.owner) {
      let bank=0;
      for(let i=1;i<maxBatches && this.lastUsed[bank];i++)
        if(this.lastUsed[i]<this.lastUsed[bank])bank=i;
      const stamp=++this.stamps[bank];
      this.histories.set(mesh,entry={bank,stamp,owner});
    }
    if(this.lastUsed[entry.bank]===this.frame)return;
    this.lastUsed[entry.bank]=this.frame;
    return entry;
  }

  private updateView() {
    const {walls,view}=this;
    // LOD also needs view depth when no occluders are present.
    const matrix=this.camera!.matrixWorldInverse.elements;
    for(let i=0;i<16;i++){
      const value=Math.fround(matrix[i]);
      if(view[cameraOffset+i]!==value)this.changedView=true;
      view[cameraOffset+i]=value;
    }
    if(!walls) {
      const ortho=(this.camera as {isOrthographicCamera?:boolean}).isOrthographicCamera ? 1 : 0;
      if(view[24] || view[25]!==ortho)this.changedView=true;
      view[24]=0;
      view[25]=ortho;
      return;
    }
    // A wall can move or disappear with the camera and instances parked.
    // Compare the Float32 inputs, never the transient packet's identity.
    this.stats.occluders=walls[0];
    for(let i=0;i<3;i++){
      if(view[24+i]!==walls[i])this.changedView=true;
      view[24+i]=walls[i];
    }
    for(let i=4;i<walls.length && !this.changedView;i++)
      if(view[wallOffset+i-4]!==walls[i])this.changedView=true;
    if(this.changedView)view.set(walls.subarray(4),wallOffset);
  }

  private compile(){
    if(this.compiling)return;
    this.compiling=true;
    try {
      const ready=this.warmVisibility ? this.warmVisibility() : this.device.createComputePipelineAsync({
        label:'SoftN visibility',layout:'auto',compute:{entryPoint:'visible',
          module:this.device.createShaderModule({label:'SoftN visibility',code:visibilityKernel})},
      });
      void ready.then(pipeline=>{if(!this.disabled)this.pipeline=pipeline;},()=>{this.disabled=true;});
    }catch{this.disabled=true;}
  }

  private allocate() {
    if(this.group)return true;
    const sizes=[this.view.byteLength,this.metadata.byteLength,64*maxInstances,12*maxInstances,
      levels*64*maxInstances,levels*12*maxInstances,this.args.byteLength,8*maxBatches*historySlots];
    if(!this.reserve?.('studio-visibility',sizes.reduce((a,b)=>a+b,0)))return false;
    try {
      const u=GPUBufferUsage;
      const input=u.COPY_DST|u.STORAGE, output=u.VERTEX|u.STORAGE;
      const flags=[u.COPY_DST|u.UNIFORM,input,input,input,output,output,input|u.INDIRECT|u.COPY_SRC,u.STORAGE];
      const labels=['planes','batches','transforms','colours','visible matrices','visible colours','draws','LOD history'];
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

  private commands(){
    return this.encoder??=this.device.createCommandEncoder({label:'SoftN visibility'});
  }

  // Keep immutable source copies in their previous slots, even when the
  // camera changes. Weak keys avoid retaining deleted instance buffers.
  private changed(buffer:GPUBuffer,stream:Stream,key:number) {
    let id=this.bufferIds.get(buffer);
    if(!id)this.bufferIds.set(buffer,id=this.nextId++);
    const version=stream.version;
    const dirty=this.sources[key]!==id || this.sources[key+1]!==version ||
      stream.usage===this.kit.DynamicDrawUsage;
    this.sources[key]=id;
    this.sources[key+1]=version??-1;
    return dirty;
  }

  // drawRange covers only the original shape for ordinary draws and
  // secondary passes. Extend it only for a complete, indexed SDK atlas.
  private atlas(object:InstancedMesh,count:number,vertices:number) {
    const lod=object.userData.softnLOD as InstanceLOD|undefined;
    const {groups,index}=object.geometry;
    if(!lod || lod.count!==count || count>historySlots || !index ||
       groups.length!==levels || groups[0].count!==vertices)return;
    let end=0;
    for(const group of groups) {
      if(group.start!==end || !Number.isSafeInteger(group.count) || group.count<=0 || group.count%3)return;
      end+=group.count;
    }
    if(end===index.count)return lod;
  }

  draw(draw:DrawObject,params:Parameters,streams:Stream[],indexed:boolean,state:State) {
    const {object,material,context}=draw;
    const {instanceCount:count,vertexCount,firstVertex}=params;
    const {batches,instances}=this.stats;
    if(this.finished || count<1 || (count<4 && !object.userData.softnLOD) || instances+count>maxInstances || batches>=maxBatches || !vertexCount ||
       this.disabled || !this.camera || draw.camera!==this.camera || draw.scene!==this.scene ||
       (this.context && this.context!==context) || draw.bundle || draw.getIndirect()!=null ||
       !object.frustumCulled || 'isSkinnedMesh' in object || object.morphTargetInfluences ||
       'isInstancedBufferGeometry' in object.geometry || material!==object.material || Array.isArray(material) ||
       !this.ordinaryDepth(material as MeshStandardMaterial))return false;
    // A node material can change vertex positions beyond the source bounds.
    // Only the known foliage adapter supplies a bounded displacement.
    const foliage=material.userData.softnFoliageBreeze;
    if(foliage) {
      if(!foliage.isVector2 || !Number.isFinite(foliage.x) || !Number.isFinite(foliage.y))return false;
    } else if(!(material as MeshStandardMaterial).isMeshStandardMaterial || 'isNodeMaterial' in material)return false;
    const lod=indexed && firstVertex===0 && !foliage && !(material as MeshStandardMaterial).wireframe
      ? this.atlas(object,count,vertexCount) : undefined;
    if(count<4 && !lod)return false;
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
    const history=lod && this.historyFor(object,lod.owner);
    if(lod && !history)return false;
    if(!this.context) {
      this.projection.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.projection,this.kit.WebGPUCoordinateSystem);
      this.changedView=false;
      for(const [i,plane] of this.frustum.planes.entries()) {
        const p=i*4,n=plane.normal;
        if(this.view[p]!==Math.fround(n.x) || this.view[p+1]!==Math.fround(n.y) ||
           this.view[p+2]!==Math.fround(n.z) || this.view[p+3]!==Math.fround(plane.constant))this.changedView=true;
        n.toArray(this.view,p);
        this.view[p+3]=plane.constant;
      }
      this.updateView();
      this.context=context;
    }
    const pos=batches*batchWords;
    const moved=batches>=this.reusable || this.words[pos+20]!==instances || this.words[pos+21]!==count;
    const matrixChanged=this.changed(transform,streams[matrix],4*batches) || moved;
    const colourChanged=tint && (this.changed(tint,streams[colour],4*batches+2) || moved || !this.words[pos+22]);
    const start=batches*drawWords;
    let dirty=this.changedView || matrixChanged || !!colourChanged ||
      this.args[start]!==vertexCount || this.args[start+2]!==firstVertex;
    if(!dirty)for(let i=0;i<batchWords;i++)this.prior[i]=this.words[pos+i];
    object.matrixWorld.toArray(this.metadata,pos);
    sphere.center.toArray(this.metadata,pos+16);
    // The grass shader can collapse petals to the origin and displace the
    // tip by up to |breeze| * height in world space.
    this.metadata[pos+19]=foliage ? Math.max(sphere.radius,sphere.center.length()) : sphere.radius;
    this.words[pos+20]=instances;
    this.words[pos+21]=count;
    this.words[pos+22]=tint?1:0;
    this.metadata[pos+23]=foliage ? Math.max(0,sphere.center.y+sphere.radius)*Math.hypot(foliage.x,foliage.y) : 0;
    this.metadata[pos+24]=0;
    if(lod && history) {
      this.metadata[pos+24]=Math.abs(this.camera.projectionMatrix.elements[5])*.5*lod.bias;
      this.words[pos+25]=history.bank;
      this.words[pos+26]=history.stamp;
      this.words.set(lod.slots,pos+28);
      for(let level=1;level<levels;level++) {
        const group=object.geometry.groups[level], offset=start+level*maxBatches*drawWords;
        if(this.args[offset]!==group.count || this.args[offset+2]!==group.start)dirty=true;
        this.args[offset]=group.count;
        this.args[offset+2]=group.start;
      }
      this.stats.lodInstances=(this.stats.lodInstances ?? 0)+count;
    }
    this.args[start]=vertexCount;
    this.args[start+2]=firstVertex;
    for(let i=0;!dirty && i<batchWords;i++)dirty=this.words[pos+i]!==this.prior[i];
    if(dirty){
      this.firstDirty=Math.min(this.firstDirty,batches);
      this.lastDirty=batches;
    }
    const [,,source,tints,matrices,colours,indirect]=this.buffers;
    if(matrixChanged)this.commands().copyBufferToBuffer(transform,0,source,instances*64,count*64);
    if(tint && colourChanged)this.commands().copyBufferToBuffer(tint,0,tints,instances*12,count*12);
    const pass=state.currentPass;
    state.currentSets.attributes[matrix]=null;
    if(tint)state.currentSets.attributes[colour]=null;
    // Bind an independent slice per level. firstInstance stays zero on
    // adapters without indirect-first-instance.
    for(let level=0;level<(lod?levels:1);level++) {
      const base=level*maxInstances+instances;
      pass.setVertexBuffer(matrix,matrices,base*64,count*64);
      if(tint)pass.setVertexBuffer(colour,colours,base*12,count*12);
      const offset=(level*maxBatches+batches)*drawWords*4;
      if(indexed)pass.drawIndexedIndirect(indirect,offset);
      else pass.drawIndirect(indirect,offset);
    }
    this.stats.instances+=count;
    this.stats.batches++;
    return true;
  }

  finish(context:object) {
    if(context!==this.context || this.finished)return;
    const [view,metadata,,,,,args]=this.buffers;
    const {queue}=this.device;
    const {firstDirty:first,lastDirty:last,stats}=this;
    this.reusable=stats.batches;
    stats.reused=stats.batches;
    stats.workgroups=0;
    if(last<first){this.finished=true;return;}
    // A single contiguous dirty span bounds queue writes even for alternating
    // updates. Untouched ends retain both compacted streams and draw counts.
    const count=last-first+1;
    let jobs=0;
    for(let slot=first;slot<=last;slot++) {
      const instances=this.words[slot*batchWords+21];
      for(let base=0;base<instances;base+=jobSize)this.jobs[jobs++]=(base<<8)|slot;
    }
    stats.reused-=count;
    stats.workgroups=Math.ceil(jobs*jobSize/groupSize);
    this.view[27]=jobs;
    const size=this.view[24] || stats.lodInstances ? wallOffset+this.view[24]*wallWords : headerWords+jobs;
    queue.writeBuffer(view,0,this.view,0,size);
    queue.writeBuffer(metadata,first*batchWords*4,this.metadata,first*batchWords,count*batchWords);
    for(let level=0;level<(stats.lodInstances?levels:1);level++) {
      const start=(level*maxBatches+first)*drawWords;
      queue.writeBuffer(args,start*4,this.args,start,count*drawWords);
    }
    const encoder=this.commands();
    const pass=encoder.beginComputePass({label:'SoftN visibility'});
    pass.setPipeline(this.pipeline!);
    pass.setBindGroup(0,this.group!);
    pass.dispatchWorkgroups(stats.workgroups);
    pass.end();
    const commands=encoder.finish();
    this.finished=true;
    this.encoder=undefined;
    return commands;
  }

  end(){
    this.backend.softnVisibility=undefined;
    if(this.context && !this.finished)this.reusable=0;
    this.context=this.encoder=this.scene=this.camera=undefined;
    this.walls=undefined;
    this.firstDirty=maxBatches;
    this.lastDirty=-1;
    this.finished=false;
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
