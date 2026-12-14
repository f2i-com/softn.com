// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Mesh } from 'three';
import { StudioModelCache, type StudioModelStore } from '../src/studio-model-cache';

function source(height=1) {
  const data = new Float32Array([0,0,0, 1,0,0, 0,height,0, 0,1, 0,0,0, 1,0,0]);
  return new TextEncoder().encode(JSON.stringify({
    asset:{version:'2.0'}, scene:0, scenes:[{nodes:[0]}], nodes:[{name:'Treetop', mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    animations:[{name:'Sway',samplers:[{input:1,output:2}],channels:[{sampler:0,target:{node:0,path:'translation'}}]}],
    buffers:[{byteLength:data.byteLength, uri:'data:application/octet-stream;base64,'+Buffer.from(data.buffer).toString('base64')}],
    bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteLength:8,byteOffset:36},{buffer:0,byteLength:24,byteOffset:44}],
    accessors:[
      {bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,height,0]},
      {bufferView:1,componentType:5126,count:2,type:'SCALAR',min:[0],max:[1]},
      {bufferView:2,componentType:5126,count:2,type:'VEC3'},
    ],
  }));
}

function memory() {
  const records = new Map<string,Parameters<StudioModelStore['put']>[0]>();
  const store:StudioModelStore = {
    get:async key=>records.get(key),
    put:record=>{ records.set(record.key, record); },
    close:vi.fn(),
  };
  return { store, records, first:()=>Array.from(records.values())[0] };
}

const identity = async (data:string|ArrayBuffer) => data;

describe('Studio model cache', () => {
  it('reuses the binary payload across worker sessions and recreates independent animated meshes', async () => {
    const { store, first } = memory();
    const parse = async (payload:string|ArrayBuffer) => {
      expect(payload).toBeInstanceOf(ArrayBuffer);
      return new GLTFLoader().parseAsync(payload,'');
    };
    const firstWorker = new StudioModelCache('one',store);
    const a = await firstWorker.load(source(),parse);
    firstWorker.dispose();
    expect(first()).toMatchObject({hits:0});
    const binary = first().data;
    const b = await new StudioModelCache('one',store).load(source(),parse);
    expect(first().hits).toBe(1);
    expect(first().data).toBe(binary);
    expect(a!.scene).not.toBe(b!.scene);
    expect(b!.animations[0].name).toBe('Sway');
    expect(b!.animations[0].duration).toBe(1);
    for (const item of [a!,b!]) {
      const mesh = item.scene.getObjectByName('Treetop') as Mesh;
      expect(mesh.geometry.attributes.position.getY(2)).toBe(1);
      mesh.geometry.dispose();
    }
  });

  it('invalidates edits and separates app identities without storing their names or paths', async () => {
    const { store, records } = memory();
    const cache = new StudioModelCache('first',store);
    await cache.load(source(),identity);
    await cache.load(source(2),identity);
    await new StudioModelCache('second',store).load(source(),identity);
    expect(records.size).toBe(3);
    for (const key of records.keys()) expect(key).toMatch(/^v1:[a-f0-9]{64}$/);
  });

  it.each([22,-3])('rejects altered JSON and buffer bytes, even at the original length (%s)', async offset=>{
    const { store, first } = memory();
    const cache = new StudioModelCache('first',store);
    const original = await cache.load(source(),identity);
    const corrupt = new Uint8Array(await first().data.arrayBuffer());
    corrupt[offset < 0 ? corrupt.length + offset : offset] ^= 1;
    first().data = new Blob([corrupt]);
    expect(await cache.load(source(),identity)).toEqual(original);
    expect(first().hits).toBe(0);
    expect(await first().data.arrayBuffer()).toEqual(original);
  });

  it('leaves side files, multiple buffers, unsupported headers and disabled storage on the original path',async()=>{
    const { store, records } = memory();
    const text = new TextDecoder().decode(source());
    const cache = new StudioModelCache('one',store);
    for (const input of [
      text.replace('data:application/octet-stream;base64,','external.bin?'),
      text.replace('"buffers":[','"buffers":[{},'),
      text.replace('"version":"2.0"', '"version":"1.0"'),
      text.replace('"buffers":','"images":[{"uri":"other.png"}],"buffers":'),
    ]) expect(await cache.load(new TextEncoder().encode(input),identity)).toBe(input);
    store.get = async ()=>{ throw new Error('Storage denied'); };
    expect(await cache.load(source(),identity)).toBe(text);
    expect(records.size).toBe(0);
  });

  it('drops late lookups when a model or game is closed',async()=>{
    const { store, records } = memory();
    const cache = new StudioModelCache('one',store);
    store.get = async ()=>{ cache.dispose(); return undefined; };
    const parse = vi.fn(identity);
    expect(await cache.load(source(),parse)).toBeNull();
    expect(parse).not.toHaveBeenCalled();
    expect(store.close).toHaveBeenCalledOnce();
    expect(records.size).toBe(0);
  });

  it('falls back on a stalled lookup, a failed loader, or a full disk',async()=>{
    const text = new TextDecoder().decode(source());
    const { store, records } = memory();
    const cache = new StudioModelCache('one',store);
    expect(await cache.load(source(),async data=>typeof data==='string' ? data : null)).toBe(text);
    store.put = ()=>{ throw new Error('No quota'); };
    expect(await cache.load(source(),identity)).toBeInstanceOf(ArrayBuffer);
    store.get = ()=>new Promise(()=>{});
    expect(await cache.load(source(),identity)).toBe(text);
    expect(records.size).toBe(0);
  });
});
