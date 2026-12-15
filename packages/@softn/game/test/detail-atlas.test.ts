import * as THREE from 'three';
import {describe,expect,it,vi} from 'vitest';
import {detailAtlas} from '../src/detail-atlas';

function triangle(vertices=3) {
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(vertices*3),3));
  geometry.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(vertices*3),3));
  geometry.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(vertices*2),2));
  geometry.setIndex([0,1,vertices-1]);
  return geometry;
}

describe('primitive detail atlas',()=>{
  it.each(['sphere','cylinder','cone'])('matches every indexed %s triangle and preserves the direct draw',kind=>{
    const make=(segments:number,rows:number)=>kind==='sphere' ? new THREE.SphereGeometry(.5,segments,rows) :
      kind==='cone' ? new THREE.ConeGeometry(.5,1,segments) : new THREE.CylinderGeometry(.5,.5,1,segments);
    const parts=kind==='sphere' ? [make(32,20),make(20,12),make(10,6)] : [make(24,1),make(14,1),make(8,1)];
    const originals=parts.map(g=>({
      groups:g.groups.map(group=>({...group})),indices:g.index!.array.slice(),
      position:g.attributes.position.array.slice(),normal:g.attributes.normal.array.slice(),uv:g.attributes.uv.array.slice(),
    }));
    // A procedural clone or a per-vertex accessor loop costs VM calls.
    const clones=parts.map(g=>vi.spyOn(g,'clone'));
    const reads=parts.flatMap(g=>Object.values(g.attributes).map(a=>vi.spyOn(a,'getX')));
    const atlas=detailAtlas(parts[0],parts[1],parts[2]);
    for(const spy of [...clones,...reads])expect(spy).not.toHaveBeenCalled();
    expect(atlas.drawRange).toEqual({start:0,count:parts[0].index!.count});
    expect(atlas.groups).toHaveLength(3);
    expect(atlas.index!.array).toBeInstanceOf(Uint16Array);
    let start=0,base=0;
    for(const [i,part] of parts.entries()) {
      const before=originals[i],count=before.indices.length;
      expect(atlas.groups[i]).toEqual({start,count,materialIndex:i});
      expect(atlas.index!.array.subarray(start,start+count)).toEqual(before.indices.map(n=>n+base));
      expect(part.index!.array).toEqual(before.indices);
      expect(part.groups).toEqual(before.groups);
      expect(part.drawRange).toEqual({start:0,count:Infinity});
      for(const name of ['position','normal','uv'] as const) {
        const attribute=atlas.attributes[name],offset=base*attribute.itemSize;
        expect(attribute.array.subarray(offset,offset+before[name].length)).toEqual(before[name]);
        expect(attribute.array.buffer).not.toBe(part.attributes[name].array.buffer);
        expect(part.attributes[name].array).toEqual(before[name]);
      }
      base+=part.attributes.position.count;
      start+=count;
    }
    expect(atlas.attributes.position.count).toBe(base);
    expect(atlas.index!.count).toBe(start);
    const ray=new THREE.Raycaster(new THREE.Vector3(.12,0,3),new THREE.Vector3(0,0,-1));
    const hits=(g:THREE.BufferGeometry)=>ray.intersectObject(new THREE.Mesh(g)).map(hit=>[hit.faceIndex,hit.distance]);
    const near=hits(parts[0]);
    expect(near.length).toBeGreaterThan(0);
    expect(hits(atlas)).toEqual(near);
  });

  it('widens the indices before a rebased vertex would use the 16-bit restart index',()=>{
    for(const count of [65535,65536]) {
      const atlas=detailAtlas(triangle(count-6),triangle(),triangle());
      expect(atlas.index!.array).toBeInstanceOf(count===65535 ? Uint16Array : Uint32Array);
      expect(atlas.index!.array[8]).toBe(count-1);
    }
  });

  it('rejects incomplete streams, partial draws and indices outside any input level',()=>{
    const invalid=[
      triangle().deleteAttribute('uv'),
      triangle().setAttribute('normal',new THREE.BufferAttribute(new Float32Array(6),3)),
      triangle().setAttribute('uv',new THREE.BufferAttribute(new Float32Array(6),3)),
      triangle().setIndex(null),triangle().setIndex([0,1]),
      triangle().setIndex([0,1,3]),triangle().setIndex([0,1,65537]),
    ];
    const partial=triangle();
    partial.setDrawRange(1,2);
    invalid.push(partial);
    for(const bad of invalid) {
      expect(()=>detailAtlas(bad,triangle(),triangle())).toThrow(RangeError);
      expect(()=>detailAtlas(triangle(),bad,triangle())).toThrow(RangeError);
      expect(()=>detailAtlas(triangle(),triangle(),bad)).toThrow(RangeError);
    }
  });
});
