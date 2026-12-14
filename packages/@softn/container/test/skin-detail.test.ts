import { expect,it,vi } from 'vitest';
import * as THREE from 'three';
import { GltfPlayback } from '../src/gltf-playback';
import { skinVariant } from '../src/skin-detail';

function banner() {
  const root=new THREE.Group(),bone=new THREE.Bone(),tip=new THREE.Bone();
  root.add(bone);
  bone.add(tip);
  tip.position.y=1;
  const geo=new THREE.PlaneGeometry(4,4,80,80);
  const count=geo.attributes.position.count;
  geo.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(new Uint16Array(count*4),4));
  geo.setAttribute('skinWeight',new THREE.Float32BufferAttribute(Float32Array.from({length:count*4},(_,i)=>i%4===0 ? 1:0),4));
  const mesh=new THREE.SkinnedMesh(geo,new THREE.MeshStandardMaterial());
  root.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([bone,tip]));
  return {root,geo};
}
const mesh=(o:THREE.Object3D)=>o.children[1] as THREE.SkinnedMesh;

it('shares reduced indices per template and restores the full skinned source',()=>{
  const {root,geo}=banner();
  const a=new GltfPlayback(),b=new GltfPlayback();
  a.setDetail(2);
  const instance=mesh(a.instantiate(THREE,root)),other=mesh(b.instantiate(THREE,root));
  const far=instance.geometry;
  expect(other.geometry).toBe(geo);
  b.setDetail(2);
  expect(other.geometry).toBe(far);
  b.setDetail(1);
  const medium=other.geometry;
  expect(far.index!.count).toBeLessThan(medium.index!.count);
  expect(medium.index!.count).toBeLessThan(geo.index!.count);
  for(const name of ['position','uv','normal','skinIndex','skinWeight'])
    expect(far.attributes[name]).toBe(geo.attributes[name]);
  expect(instance.skeleton.bones[0]).not.toBe(other.skeleton.bones[0]);
  a.setDetail(NaN);
  expect(instance.geometry).toBe(far);
  a.setDetail(0);
  expect(instance.geometry).toBe(geo);
  const release=vi.spyOn(far,'dispose');
  geo.dispose();
  expect(release).toHaveBeenCalledTimes(1);
});

it('leaves morph targets, custom draw ranges and grouped meshes unchanged',()=>{
  const {geo}=banner();
  geo.setDrawRange(2,48);
  expect(skinVariant(THREE,geo,1)).toBe(geo);
  const copy=geo.clone();
  copy.setDrawRange(0,Infinity);
  copy.addGroup(0,30);
  expect(skinVariant(THREE,copy,2)).toBe(copy);
  const morph=copy.clone();
  morph.clearGroups();
  morph.morphAttributes.position=[morph.attributes.position];
  expect(skinVariant(THREE,morph,2)).toBe(morph);
});

it('applies sparse deltas atomically before and after load, including a return to bind translation',()=>{
  const {root}=banner();
  const a=new GltfPlayback();
  a.sample(-1,0,[[0,0,0,0,1],[1,0,0,0,1]]);
  const moved=[0,0,0,0,1,3,1,0,1,2,1];
  a.patch(.25,[[0,moved]]);
  const instance=mesh(a.instantiate(THREE,root)),[base,tip]=instance.skeleton.bones;
  expect(base.position.toArray()).toEqual([3,1,0]);
  expect(base.scale.toArray()).toEqual([1,2,1]);
  expect(instance.frustumCulled).toBe(false);
  a.patch(.5,[[0,[0,0,0,0,1]],[1,[1,NaN,0,0,1]]]);
  expect(base.position.x).toBe(3);
  a.patch(.75,[[0,[0,0,0,0,1]]]);
  expect(base.scale.toArray()).toEqual([1,1,1]);
  expect(base.position.length()).toBe(0);
  expect(tip.position.y).toBe(1);
  expect(instance.frustumCulled).toBe(true);
});
