import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import * as T from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { WebGPUVisibility } from '../src/webgpu-visibility';

function setup(warmVisibility?:()=>Promise<GPUComputePipeline>){
  const scene=new T.Scene();
  const camera=new T.PerspectiveCamera();
  camera.coordinateSystem=T.WebGPUCoordinateSystem;
  camera.updateProjectionMatrix();
  const material=new T.MeshStandardMaterial();
  const mesh=new T.InstancedMesh(new T.SphereGeometry(),material,64);
  mesh.geometry.computeBoundingSphere();
  mesh.setColorAt(0,new T.Color());
  scene.add(mesh);
  const draw={object:mesh,material,camera,scene,context:{},getIndirect:()=>null};
  const params={instanceCount:64,vertexCount:180,firstVertex:8};
  const matrix=new T.InstancedInterleavedBuffer(mesh.instanceMatrix.array,16,1);
  const tint=mesh.instanceColor!;
  const streams=[matrix,tint];
  const buffers=new Map<object,{size:number;usage:number}>();
  const backend={softnIndirect:true,softnVisibility:undefined as WebGPUVisibility|undefined,
    get:(stream:T.BufferAttribute)=>{
      if(!buffers.has(stream))buffers.set(stream,{size:stream.array.byteLength,usage:GPUBufferUsage.COPY_SRC});
      return {buffer:buffers.get(stream)!};
    }};
  const reserve=vi.fn((_key:string,_bytes:number)=>true);
  const createBuffer=vi.fn(({size,label}:{size:number;label:string})=>({size,label,destroy:vi.fn()}));
  const compute={setPipeline:vi.fn(),setBindGroup:vi.fn(),dispatchWorkgroups:vi.fn(),end:vi.fn()};
  const encoder={copyBufferToBuffer:vi.fn(),beginComputePass:()=>compute,finish:vi.fn(()=>({}))};
  const pipeline={getBindGroupLayout:vi.fn()};
  const device={createCommandEncoder:vi.fn(()=>encoder),createShaderModule:vi.fn(),createBuffer,
    createComputePipelineAsync:vi.fn(async()=>pipeline),createBindGroup:vi.fn(()=>({})),
    queue:{writeBuffer:vi.fn()}};
  const pass={setVertexBuffer:vi.fn(),drawIndirect:vi.fn(),drawIndexedIndirect:vi.fn()};
  const attributes:Record<number,unknown>={0:matrix,1:tint};
  const state={currentPass:pass as unknown as GPURenderPassEncoder,currentSets:{attributes}};
  const visibility=new WebGPUVisibility(T as unknown as typeof import('three/webgpu'),
    {backend} as unknown as WebGPURenderer,device as unknown as GPUDevice,warmVisibility);
  const begin=(walls?:Float32Array)=>visibility.begin(scene,camera,reserve,walls);
  const issue=(indexed=true)=>visibility.draw(draw,params,streams,indexed,state);
  return {visibility,begin,issue,draw,params,mesh,material,scene,camera,streams,backend,
    reserve,device,compute,encoder,pass,attributes,buffers};
}
describe('GPU visibility pass',()=>{
  beforeEach(()=>vi.stubGlobal('GPUBufferUsage',{COPY_SRC:4,COPY_DST:8,VERTEX:32,UNIFORM:64,STORAGE:128,INDIRECT:256}));
  afterEach(()=>vi.unstubAllGlobals());

  it('preserves LOD history across compaction and uses independent indirect draws without recopying static inputs',async()=>{
    const {visibility,begin,issue,draw,params,mesh,camera,device,encoder,pass}=setup();
    const writes=device.queue.writeBuffer.mock.calls;
    const {geometry}=mesh;
    params.firstVertex=0;
    params.instanceCount=3;
    geometry.setDrawRange(0,180);
    geometry.addGroup(0,180,0);
    geometry.addGroup(180,90,1);
    geometry.addGroup(270,geometry.index!.count-270,2);
    const lod=mesh.userData.softnLOD={owner:7,bias:1.5,slots:new Uint32Array(16),count:3};
    lod.slots[0]=0x020100;
    begin();
    expect(issue()).toBe(false);
    await Promise.resolve();
    expect(issue()).toBe(true);
    expect(issue()).toBe(false); // No second writer to this batch's history.
    expect(visibility.finish(draw.context)).toBeDefined();
    expect(visibility.stats.lodInstances).toBe(3);
    expect(pass.drawIndexedIndirect.mock.calls.map(c=>c[1])).toEqual([0,2560,5120]);
    expect(pass.setVertexBuffer.mock.calls.map(c=>c[2])).toEqual([0,0,8192*64,8192*12,16384*64,16384*12]);
    const metadata=writes[1][2] as Float32Array;
    const words=new Uint32Array(metadata.buffer);
    expect(metadata[24]).toBeCloseTo(camera.projectionMatrix.elements[5]*.75);
    expect(words[28]).toBe(lod.slots[0]);
    const id=words.slice(25,27);
    expect(id[1]).toBeGreaterThan(0);
    expect(writes.slice(2).map(c=>[c[1],c[2][c[3]],c[2][c[3]+2]]))
      .toEqual([[0,180,0],[2560,90,180],[5120,geometry.index!.count-270,270]]);
    const submit=()=>{
      visibility.end();
      begin();
      expect(issue()).toBe(true);
      return visibility.finish(draw.context);
    };
    expect(submit()).toBeUndefined();
    camera.position.z=2;
    camera.updateMatrixWorld();
    expect(submit()).toBeDefined();
    expect(encoder.copyBufferToBuffer).toHaveBeenCalledTimes(2);
    lod.count=params.instanceCount=2;
    lod.slots[0]=0x0201;
    expect(submit()).toBeDefined();
    expect(words.slice(25,27)).toEqual(id);
    expect(words[28]).toBe(0x0201);
    lod.owner++;
    expect(submit()).toBeDefined();
    expect(words.slice(25,27)).not.toEqual(id);
    geometry.groups[1].start++;
    visibility.end();
    begin();
    expect(issue()).toBe(false);
    expect(visibility.stats.lodInstances).toBeUndefined();
  });

  it('keeps direct draws until ready, then compacts indexed and plain batches in one dispatch',async()=>{
    const {visibility,begin,issue,draw,params,device,compute,encoder,pass,attributes,reserve,backend}=setup();
    begin();
    expect(backend.softnVisibility).toBe(visibility);
    expect(issue()).toBe(false);
    expect(device.createBuffer).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(issue()).toBe(true);
    params.instanceCount=32;
    params.firstVertex=3;
    expect(issue(false)).toBe(true);
    expect(visibility.stats).toEqual({batches:2,instances:96});
    expect(attributes).toEqual({0:null,1:null});
    expect(encoder.copyBufferToBuffer.mock.calls.map(call=>call.slice(3)))
      .toEqual([[0,4096],[0,768],[4096,2048],[768,384]]);
    expect(pass.drawIndexedIndirect).toHaveBeenCalledWith(expect.objectContaining({label:'SoftN visibility draws'}),0);
    expect(pass.drawIndirect).toHaveBeenCalledWith(expect.anything(),20);
    expect(visibility.finish({})).toBeUndefined();
    expect(compute.dispatchWorkgroups).not.toHaveBeenCalled();
    expect(visibility.finish(draw.context)).toBeDefined();
    expect(compute.dispatchWorkgroups).toHaveBeenCalledWith(2);
    expect(Array.from(device.queue.writeBuffer.mock.calls.at(-1)![2].slice(0,10))).toEqual([180,0,8,0,0,180,0,3,0,0]);
    visibility.end();
    expect(backend.softnVisibility).toBeUndefined();
    begin();
    expect(visibility.stats).toEqual({batches:0,instances:0});
    expect(issue()).toBe(true);
    expect(reserve).toHaveBeenCalledTimes(1);
    visibility.dispose();
    for(const result of device.createBuffer.mock.results)expect(result.value.destroy).toHaveBeenCalledOnce();
    expect(reserve).toHaveBeenLastCalledWith('studio-visibility',0);
  });

  it('schedules only real workgroups for uneven batches in a single dispatch',async()=>{
    const {visibility,begin,issue,draw,params,streams,mesh,device,compute}=setup();
    begin();
    issue();
    await Promise.resolve();
    const large=new T.InstancedMesh(mesh.geometry,mesh.material,4096);
    large.setColorAt(0,new T.Color());
    const small=streams.slice();
    params.instanceCount=4096;
    draw.object=large;
    streams.splice(0,2,new T.InstancedInterleavedBuffer(large.instanceMatrix.array,16,1),large.instanceColor!);
    expect(issue()).toBe(true);
    draw.object=mesh;
    streams.splice(0,2,...small);
    params.instanceCount=32;
    for(let i=1;i<128;i++)expect(issue()).toBe(true);
    visibility.finish(draw.context);
    expect(compute.dispatchWorkgroups).toHaveBeenCalledExactlyOnceWith(128);
    expect(visibility.stats).toMatchObject({instances:8160,batches:128,reused:0,workgroups:128});
    const view=device.queue.writeBuffer.mock.calls[0];
    // 256 jobs for the large draw and two per small draw. Two unused
    // jobs in the last workgroup must not replay stale slots.
    expect(view[4]).toBe(28+510);
    expect(view[2][27]).toBe(510);
    const jobs=new Uint32Array(view[2].buffer,112,510);
    expect(jobs.slice(0,256)).toEqual(Uint32Array.from({length:256},(_,i)=>i*16*256));
    expect(jobs.slice(256)).toEqual(Uint32Array.from({length:254},(_,i)=>(i%2)*16*256+(i>>1)+1));
    visibility.dispose();
  });

  it('packs small batches and invalidates cached draws for changed or removed wall planes',async()=>{
    const {visibility,begin,issue,draw,params,device,compute,mesh,camera}=setup();
    const walls=new Float32Array(40);
    walls.set([1,1,.002,0,4,2,2,.0001, 1,0,0,2, -1,0,0,2, 0,1,0,2, 0,-1,0,2]);
    params.instanceCount=4;
    mesh.count=4;
    begin(walls);
    expect(visibility.projectInstances(mesh,camera)).toBe(false);
    expect(issue()).toBe(false);
    await Promise.resolve();
    expect(visibility.projectInstances(mesh,camera)).toBe(true);
    expect(visibility.projectInstances(mesh,new T.PerspectiveCamera())).toBe(false);
    const finish=()=>{
      for(const count of [4,5,16,9]) {
        params.instanceCount=count;
        expect(issue()).toBe(true);
      }
      const commands=visibility.finish(draw.context);
      visibility.end();
      return commands;
    };
    expect(finish()).toBeDefined();
    expect(visibility.stats).toMatchObject({workgroups:1,instances:34,occluders:1});
    const [,,view,,size]=device.queue.writeBuffer.mock.calls[0];
    expect(view[24]).toBe(1);
    expect(view[27]).toBe(4);
    expect(view.slice(size-36,size)).toEqual(walls.slice(4));
    begin(walls.slice());
    expect(finish()).toBeUndefined();
    walls[11]=.5;
    begin(walls);
    expect(finish()).toBeDefined();
    begin();
    expect(finish()).toBeDefined();
    expect(view[24]).toBe(0);
    expect(visibility.stats.occluders).toBeUndefined();
    for(const [offset,value] of [[0,13],[0,0],[1,2],[2,0],[4,9],[4,3.5],[6,Infinity],[8,NaN]]){
      const invalid=walls.slice();
      invalid[offset]=value;
      begin(invalid);
      expect(finish()).toBeUndefined();
    }
    expect(compute.dispatchWorkgroups).toHaveBeenCalledTimes(3);
    visibility.dispose();
  });

  it('keeps stable indirect commands and input buffers, reculling on view or bounds changes',async()=>{
    const {visibility,begin,issue,draw,camera,mesh,streams,device,pass,encoder,compute,buffers}=setup();
    begin();
    issue();
    await Promise.resolve();
    const submit=()=>{
      expect(issue()).toBe(true);
      const commands=visibility.finish(draw.context);
      visibility.end();
      begin();
      return commands;
    };
    expect(submit()).toBeDefined();
    expect(submit()).toBeUndefined();
    expect(pass.drawIndexedIndirect).toHaveBeenCalledTimes(2);
    expect(encoder.copyBufferToBuffer).toHaveBeenCalledTimes(2);
    expect(device.createCommandEncoder).toHaveBeenCalledOnce();
    expect(device.queue.writeBuffer).toHaveBeenCalledTimes(3);
    camera.position.x=1;
    camera.updateMatrixWorld();
    expect(submit()).toBeDefined();
    mesh.matrixWorld.makeTranslation(1,0,0);
    expect(submit()).toBeDefined();
    mesh.geometry.boundingSphere!.radius+=.5;
    expect(submit()).toBeDefined();
    expect(compute.dispatchWorkgroups).toHaveBeenCalledTimes(4);
    expect(encoder.copyBufferToBuffer).toHaveBeenCalledTimes(2);
    streams[1].needsUpdate=true;
    expect(submit()).toBeDefined();
    expect(encoder.copyBufferToBuffer).toHaveBeenCalledTimes(3);
    buffers.delete(streams[0]); // replacement allocation at the same version
    expect(submit()).toBeDefined();
    expect(encoder.copyBufferToBuffer).toHaveBeenCalledTimes(4);
    expect(submit()).toBeUndefined();
    streams[0].setUsage(T.DynamicDrawUsage);
    expect(submit()).toBeDefined();
    expect(submit()).toBeDefined();
    expect(encoder.copyBufferToBuffer).toHaveBeenCalledTimes(6);
    visibility.dispose();
  });

  it('recomputes just the changed middle draw and invalidates an interrupted pass',async()=>{
    const {visibility,begin,issue,draw,params,device,compute,encoder}=setup();
    begin();
    issue();
    await Promise.resolve();
    const three=(start:number)=>{
      for(const first of [0,start,2]){
        params.firstVertex=first;
        expect(issue()).toBe(true);
      }
    };
    three(1);
    visibility.finish(draw.context);
    visibility.end();
    begin();
    three(10);
    visibility.finish(draw.context);
    expect(visibility.stats).toMatchObject({reused:2,workgroups:1});
    expect(compute.dispatchWorkgroups).toHaveBeenLastCalledWith(1);
    const args=device.queue.writeBuffer.mock.calls.at(-1)!;
    expect(args.slice(1)).toEqual([20,expect.any(Uint32Array),5,5]);
    expect(args[2][7]).toBe(10);
    expect(encoder.copyBufferToBuffer).toHaveBeenCalledTimes(6);
    visibility.end();
    begin();
    three(10);
    expect(visibility.finish(draw.context)).toBeUndefined();
    expect(visibility.stats).toMatchObject({reused:3,workgroups:0});
    visibility.end();
    begin();
    three(1);
    visibility.end(); // abandoned the commands, so no GPU state can be assumed
    begin();
    three(1);
    expect(visibility.finish(draw.context)).toBeDefined();
    expect(encoder.copyBufferToBuffer).toHaveBeenCalledTimes(12);
    visibility.dispose();
  });

  it('uses the prepared device pipeline without starting another compilation',async()=>{
    const pipeline={getBindGroupLayout:vi.fn()} as unknown as GPUComputePipeline;
    const warm=vi.fn(async()=>pipeline);
    const {begin,issue,visibility,draw,device,compute}=setup(warm);
    begin();
    expect(issue()).toBe(false);
    await Promise.resolve();
    expect(issue()).toBe(true);
    visibility.finish(draw.context);
    expect(compute.setPipeline).toHaveBeenCalledWith(pipeline);
    expect(warm).toHaveBeenCalledOnce();
    expect(device.createShaderModule).not.toHaveBeenCalled();
    visibility.dispose();
  });

  it('does not reuse old slots after shortening a list, changing offsets or restoring tint',async()=>{
    const {visibility,begin,issue,draw,params,streams,mesh,encoder}=setup();
    begin();
    issue();
    await Promise.resolve();
    const submit=(...counts:number[])=>{
      encoder.copyBufferToBuffer.mockClear();
      for(const count of counts){
        params.instanceCount=count;
        expect(issue()).toBe(true);
      }
      visibility.finish(draw.context);
      const copies=encoder.copyBufferToBuffer.mock.calls.length;
      visibility.end();
      begin();
      return copies;
    };
    expect(submit(32,64)).toBe(4);
    expect(submit(32,64)).toBe(0);
    expect(submit(64,64)).toBe(4);
    expect(submit(64)).toBe(0);
    expect(submit(64,64)).toBe(2);
    const tint=mesh.instanceColor!;
    mesh.instanceColor=null;
    streams.pop();
    expect(submit(64,64)).toBe(0);
    streams.push(tint);
    mesh.instanceColor=tint;
    expect(submit(64,64)).toBe(2);
    visibility.dispose();
  });

  it('preserves full batches for shadows, other cameras, transparent draws and unsupported streams',async()=>{
    const {visibility,begin,issue,draw,camera,streams,params,material,mesh,device}=setup();
    begin();
    issue();
    await Promise.resolve();
    draw.camera=new T.PerspectiveCamera();
    expect(issue()).toBe(false);
    draw.camera=camera;
    draw.material=new T.MeshStandardMaterial();
    expect(issue()).toBe(false);
    draw.material=material;
    params.instanceCount=3;
    expect(issue()).toBe(false);
    params.instanceCount=64;
    material.transparent=true;
    expect(issue()).toBe(false);
    material.transparent=false;
    material.depthFunc=T.AlwaysDepth;
    expect(issue()).toBe(false);
    material.depthFunc=T.LessEqualDepth;
    material.stencilWrite=true;
    expect(issue()).toBe(false);
    material.stencilWrite=false;
    material.polygonOffset=true;
    expect(issue()).toBe(false);
    material.polygonOffset=false;
    mesh.frustumCulled=false;
    expect(issue()).toBe(false);
    mesh.frustumCulled=true;
    streams.pop();
    expect(issue()).toBe(false);
    expect(device.createBuffer).not.toHaveBeenCalled();
    visibility.dispose();
  });

  it('honours opt-out, unsupported vendors, memory limits and queue bounds',async()=>{
    const {visibility,begin,issue,device,scene,reserve,backend}=setup();
    scene.userData.softnGPUCulling=false;
    begin();
    expect(backend.softnVisibility).toBeUndefined();
    scene.userData.softnGPUCulling=true;
    backend.softnIndirect=false;
    begin();
    expect(backend.softnVisibility).toBeUndefined();
    backend.softnIndirect=true;
    begin();
    issue();
    await Promise.resolve();
    reserve.mockReturnValueOnce(false);
    expect(issue()).toBe(false);
    expect(device.createBuffer).not.toHaveBeenCalled();
    for(let i=0;i<128;i++)expect(issue()).toBe(true);
    expect(issue()).toBe(false);
    expect(visibility.stats).toEqual({batches:128,instances:8192});
    visibility.dispose();
  });

  it('bounds wind and collapsed petals without enabling unknown vertex shaders',async()=>{
    const {visibility,begin,issue,material,mesh,streams,draw,device,encoder}=setup();
    begin();
    Object.assign(material,{isNodeMaterial:true});
    mesh.instanceColor=null;
    streams.pop();
    expect(issue()).toBe(false);
    material.userData.softnFoliageBreeze={x:1,y:2};
    expect(issue()).toBe(false);
    expect(device.createComputePipelineAsync).not.toHaveBeenCalled();
    material.userData.softnFoliageBreeze=new T.Vector2(.3,.4);
    mesh.geometry.boundingSphere=new T.Sphere(new T.Vector3(0,3,0),1);
    issue();
    await Promise.resolve();
    expect(issue(false)).toBe(true);
    expect(encoder.copyBufferToBuffer).toHaveBeenCalledOnce();
    visibility.finish(draw.context);
    const batch=device.queue.writeBuffer.mock.calls[1][2];
    expect(batch[19]).toBe(3);
    expect(batch[23]).toBe(2);
    visibility.dispose();
  });

  it('stays on the direct path when the async kernel fails to compile',async()=>{
    const {visibility,begin,issue,device}=setup();
    device.createComputePipelineAsync.mockRejectedValueOnce(new Error('No compute'));
    begin();
    expect(issue()).toBe(false);
    await Promise.resolve();
    expect(issue()).toBe(false);
    expect(device.createComputePipelineAsync).toHaveBeenCalledOnce();
    expect(device.createBuffer).not.toHaveBeenCalled();
    visibility.dispose();
  });
});
