import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import * as T from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import Attributes from 'three/src/renderers/common/Attributes.js';
import { AttributeType } from 'three/src/renderers/common/Constants.js';
import { WebGPUUploads } from '../src/webgpu-uploads';

const slice=256*1024;
type Buffer={ bytes:Uint8Array; destroy:()=>void };

// Exercise Three's actual version and disposal code with a recording device.
function fixture(size=slice+8) {
  const geometry=new T.BufferGeometry();
  const array=new Float32Array(new ArrayBuffer(size+16),8,size/4);
  for(let i=0;i<array.length;i++)array[i]=i+0.125;
  const position=new T.BufferAttribute(array,3);
  geometry.setAttribute('position',position);
  const allocations=new Map<T.BufferAttribute,{buffer?:Buffer}>();
  const createBuffer=vi.fn(({size}:{size:number})=>({bytes:new Uint8Array(size),destroy:vi.fn()}));
  const writeBuffer=vi.fn((buffer:Buffer,dest:number,src:ArrayBuffer,start:number,size:number)=>{
    buffer.bytes.set(new Uint8Array(src,start,size),dest);
  });
  const device={createBuffer,queue:{writeBuffer}} as unknown as GPUDevice;
  const get=(attribute:T.BufferAttribute)=>{
    if(!allocations.has(attribute))allocations.set(attribute,{});
    return allocations.get(attribute)!;
  };
  const createAttribute=vi.fn((a:T.BufferAttribute)=>{
    get(a).buffer={bytes:new Uint8Array(a.array.byteLength),destroy:vi.fn()};
  });
  const backend={get,createAttribute,createIndexAttribute:createAttribute,updateAttribute:vi.fn(),
    destroyAttribute(a:T.BufferAttribute){get(a).buffer!.destroy();allocations.delete(a);}};
  const attributes=new Attributes(backend as unknown as WebGPURenderer['backend']);
  const renderer={backend,_attributes:attributes} as unknown as WebGPURenderer;
  const reserve=vi.fn((_name:string,_bytes:number)=>true);
  const uploads=new WebGPUUploads(renderer,device,reserve);
  return {geometry,position,backend,attributes,uploads,reserve,writeBuffer,createBuffer};
}

describe('asynchronous WebGPU geometry uploads',()=>{
  beforeEach(()=>{
    vi.useFakeTimers();
    vi.stubGlobal('GPUBufferUsage',{INDEX:16,VERTEX:32,COPY_DST:8,COPY_SRC:4});
  });
  afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

  it('slices data and publishes each complete buffer once with the correct offset and version',async()=>{
    const {geometry,position,backend,attributes,uploads,reserve,writeBuffer,createBuffer}=fixture();
    const index=new T.BufferAttribute(new Uint16Array([0,1,2,2,1,0]),1);
    geometry.setIndex(index);
    const ready=uploads.stage(geometry);
    expect(uploads.stage(geometry)).toBe(ready);
    expect(createBuffer).not.toHaveBeenCalled();
    vi.advanceTimersToNextTimer();
    expect(writeBuffer.mock.calls[0].slice(1)).toEqual([0,position.array.buffer,8,slice]);
    expect(backend.get(position).buffer).toBeUndefined();
    expect(attributes.has(position)).toBe(false);
    await vi.runAllTimersAsync();
    await ready;
    expect(writeBuffer).toHaveBeenCalledTimes(3);
    expect(createBuffer.mock.calls.map(([spec])=>spec)).toEqual([
      {label:'SoftN upload position',size:slice+8,usage:44},
      {label:'SoftN upload index',size:12,usage:28},
    ]);
    const buffer=backend.get(position).buffer!;
    expect(Buffer.from(buffer.bytes).equals(Buffer.from(position.array.buffer,8,slice+8))).toBe(true);
    expect(reserve).toHaveBeenLastCalledWith('studio-upload',0);
    attributes.update(position,AttributeType.VERTEX);
    attributes.update(index,AttributeType.INDEX);
    expect(backend.createAttribute).not.toHaveBeenCalled();
    expect(backend.updateAttribute).not.toHaveBeenCalled();
    position.needsUpdate=true;
    attributes.update(position,AttributeType.VERTEX);
    expect(backend.updateAttribute).toHaveBeenCalledOnce();
    uploads.stage(geometry);
    await vi.runAllTimersAsync();
    expect(createBuffer).toHaveBeenCalledTimes(2);
    attributes.delete(index);
    geometry.dispose();
    expect(buffer.destroy).toHaveBeenCalledOnce();
    expect(createBuffer.mock.results[1].value.destroy).toHaveBeenCalledOnce();
    uploads.dispose();
  });

  it.each(['draw','edit','replace','dispose','shutdown'])('abandons a partial copy on %s',async mode=>{
    const {geometry,position,backend,attributes,uploads,reserve,writeBuffer,createBuffer}=fixture();
    const ready=uploads.stage(geometry);
    vi.advanceTimersToNextTimer();
    const pending=createBuffer.mock.results[0].value;
    if(mode==='draw')attributes.update(position,AttributeType.VERTEX);
    if(mode==='edit')position.needsUpdate=true;
    if(mode==='replace')geometry.setAttribute('position',position.clone());
    if(mode==='dispose')geometry.dispose();
    if(mode==='shutdown')uploads.dispose();
    await vi.runAllTimersAsync();
    await ready;
    expect(writeBuffer).toHaveBeenCalledOnce();
    expect(pending.destroy).toHaveBeenCalledOnce();
    expect(reserve).toHaveBeenLastCalledWith('studio-upload',0);
    const foreground=backend.get(position).buffer;
    if(mode==='draw') {
      expect(foreground).toBeDefined();
      expect(foreground!.destroy).not.toHaveBeenCalled();
    }else expect(foreground).toBeUndefined();
    uploads.dispose();
  });

  it('skips excess work and recovers from reservation and write failures',async()=>{
    const {geometry,position,uploads,backend,reserve,writeBuffer,createBuffer}=fixture(12);
    reserve.mockReturnValueOnce(false);
    uploads.stage(geometry);
    await vi.runAllTimersAsync();
    expect(createBuffer).not.toHaveBeenCalled();
    writeBuffer.mockImplementationOnce(()=>{throw new Error('Busy');});
    uploads.stage(geometry);
    await vi.runAllTimersAsync();
    expect(backend.get(position).buffer).toBeUndefined();
    expect(createBuffer.mock.results[0].value.destroy).toHaveBeenCalledOnce();
    uploads.stage(geometry);
    await vi.runAllTimersAsync();
    expect(backend.get(position).buffer).toBeDefined();
    const original=backend.get(position).buffer!;
    geometry.setAttribute('position',position.clone());
    uploads.stage(geometry);
    await vi.runAllTimersAsync();
    expect(original.destroy).toHaveBeenCalledOnce();
    for(let i=0;i<32;i++)expect(uploads.stage(new T.BufferGeometry())).toBeDefined();
    expect(uploads.stage(new T.BufferGeometry())).toBeUndefined();
    uploads.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
