import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ThreeWorkerHost } from '../src/three-worker-host';

// Use the real Object3D hierarchy and event dispatcher without a renderer.
function mirror(size:number) {
  const host=new ThreeWorkerHost();
  const objects=new Map<number,THREE.Object3D>();
  Object.assign(host,{THREE,renderers:new Map([[1,{objects}]])});
  host.frame(1,Array.from({length:size},(_,i)=>['obj',i+1,i?'Group':'Scene',{}]),'');
  const node=(id:number)=>objects.get(id)!;
  const update=(parent:number,ids:number[])=>host.frame(1,[['ch',parent,ids]],'');
  const children=(id:number)=>node(id).children.map(child=>child.userData.__snId);
  return {node,update,children};
}

describe('mirrored Three children',()=>{
  it('compacts each large sibling list in place without repeated linear searches or splices',()=>{
    const {node,update,children}=mirror(1026);
    const ids=Array.from({length:1024},(_,i)=>i+3);
    const left=ids.slice(0,512),right=ids.slice(512);
    update(1,left);
    update(2,right);
    const a=node(1).children,b=node(2).children;
    const searches=[a,b].map(list=>vi.spyOn(list,'indexOf'));
    const splices=[a,b].map(list=>vi.spyOn(list,'splice'));
    const incoming=right.filter(id=>id%2===0).reverse();
    const survivors=left.filter(id=>id%2!==0);
    update(1,[...incoming,...survivors]);
    for(const spy of [...searches,...splices])expect(spy).not.toHaveBeenCalled();
    expect(node(1).children).toBe(a);
    expect(node(2).children).toBe(b);
    expect(children(1)).toEqual([...incoming,...survivors]);
    expect(children(2)).toEqual(right.filter(id=>id%2!==0));
    expect(left.every(id=>node(id).parent===(id%2 ? node(1):null))).toBe(true);
    expect(right.every(id=>node(id).parent===node(id%2 ? 2:1))).toBe(true);
  });

  it('keeps native model children first, including metadata with a duplicate guest ID',()=>{
    const {node,update}=mirror(5);
    const holder=node(2);
    const native=new THREE.Group(),extra=new THREE.Mesh();
    extra.userData.__snId=3;
    holder.add(native,node(3),extra,node(4));
    update(2,[4,5]);
    expect(holder.children).toEqual([native,extra,node(4),node(5)]);
    expect(node(3).parent).toBeNull();
    update(2,[]);
    expect(holder.children).toEqual([native,extra]);
    expect(extra.parent).toBe(holder);
  });

  it('rejects ancestors, self, missing and duplicate IDs while reparenting from multiple sources',()=>{
    const {node,update,children}=mirror(8);
    update(1,[2,3,4]);
    update(2,[5,6]);
    update(5,[7,8]);
    update(5,[1,7,2,3,5,999,3,6,8,1]);
    expect(children(1)).toEqual([2,4]);
    expect(children(2)).toEqual([5]);
    expect(children(5)).toEqual([7,3,6,8]);
    expect(node(1).parent).toBeNull();
    expect(node(2).parent).toBe(node(1));
    expect(node(5).parent).toBe(node(2));
  });

  it('preserves Three event sequencing and intermediate sibling lists when listeners are present',()=>{
    const {node,update,children}=mirror(6);
    update(1,[2,3,4]);
    update(5,[6]);
    const calls:string[]=[];
    node(1).addEventListener('childremoved',e=>calls.push('remove '+e.child.userData.__snId+' from 1 leaving '+children(1)));
    node(1).addEventListener('childadded',e=>calls.push('add '+e.child.userData.__snId+' to 1 with '+children(1)));
    node(5).addEventListener('childremoved',e=>calls.push('remove '+e.child.userData.__snId+' from 5'));
    node(6).addEventListener('removed',()=>calls.push('6 parent '+node(6).parent));
    node(6).addEventListener('added',()=>calls.push('6 joins '+node(6).parent!.userData.__snId));
    update(1,[6,2]);
    expect(calls).toEqual([
      'remove 4 from 1 leaving 2,3','remove 3 from 1 leaving 2',
      '6 parent null','remove 6 from 5','6 joins 1','add 6 to 1 with 2,6',
    ]);
    expect(children(1)).toEqual([6,2]);
    expect(children(5)).toEqual([]);
  });

  it('honours listeners on a single departing child or a previous parent and custom methods',()=>{
    const {node,update}=mirror(6);
    update(1,[2,3]);
    update(4,[5]);
    const removed=vi.fn(),moved=vi.fn();
    node(3).addEventListener('removed',removed);
    node(4).addEventListener('childremoved',moved);
    update(1,[2]);
    expect(removed).toHaveBeenCalledOnce();
    update(1,[5,2]);
    expect(moved).toHaveBeenCalledOnce();
    const add=vi.spyOn(node(1),'add');
    update(1,[2,5,6]);
    expect(add).toHaveBeenCalledExactlyOnceWith(node(6));
  });
});

describe('mirrored WebGPU vertex buffers',()=>{
  it('defers aggregate scans to the first CPU frustum test or raycast and keeps cached bounds for tint edits',()=>{
    const host=new ThreeWorkerHost();
    const batch=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial(),8);
    batch.setColorAt(0,new THREE.Color());
    batch.computeBoundingSphere();
    batch.computeBoundingBox();
    const rebuild=vi.spyOn(batch,'computeBoundingSphere');
    const entry={objects:new Map([[1,batch]]),gpu:{}};
    Object.assign(host,{THREE,renderers:new Map([[1,entry]])});
    const payload=(values:number[])=>Buffer.from(new Float32Array(values).buffer).toString('base64');

    // Move only the last slot outside the previous aggregate sphere.
    host.frame(1,[['im',1,8,[0,7*16,16],'']],payload(new THREE.Matrix4().makeTranslation(10,0,0).toArray()));
    expect(batch.boundingBox).toBeNull();
    expect(batch.boundingSphere).toBeNull();
    expect(rebuild).not.toHaveBeenCalled();
    const ray=new THREE.Raycaster(new THREE.Vector3(10,0,5),new THREE.Vector3(0,0,-1));
    expect(ray.intersectObject(batch)[0]?.instanceId).toBe(7);
    expect(rebuild).toHaveBeenCalledOnce();
    const cached=batch.boundingSphere;
    host.frame(1,[['im',1,8,'',[0,0,3]]],payload([0,1,0]));
    expect(batch.boundingSphere).toBe(cached);
    expect(batch.instanceColor!.array[0]).toBe(0);

    // A secondary view still gets the updated count and shape on demand.
    const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,10);
    camera.position.set(10,0,5);
    camera.updateMatrixWorld();
    const frustum=new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    expect(frustum.intersectsObject(batch)).toBe(true);
    host.frame(1,[['im',1,7,'','']],'');
    expect(rebuild).toHaveBeenCalledOnce();
    expect(frustum.intersectsObject(batch)).toBe(false);
    expect(rebuild).toHaveBeenCalledTimes(2);
    batch.geometry.translate(10,0,0);
    host.frame(1,[['im',1,7,'','',true]],'');
    expect(rebuild).toHaveBeenCalledTimes(2);
    expect(frustum.intersectsObject(batch)).toBe(true);
    expect(rebuild).toHaveBeenCalledTimes(3);
  });

  it('updates compatible storage in place and rebinds every owner when the layout changes',()=>{
    const host=new ThreeWorkerHost();
    const entry={
      objects:new Map<number,THREE.Object3D>(), geometries:new Map<number,THREE.BufferGeometry>(),
      resourceBytes:new Map<string,number>(), allocatedBytes:0, gpu:{},
    };
    Object.assign(host,{THREE,renderers:new Map([[1,entry]])});
    const position=(values:number[])=>({tc:'f32',s:3,b64:Buffer.from(new Float32Array(values).buffer).toString('base64')});
    const apply=(spec:object)=>host.frame(1,[['geo',1,spec]],'');
    const update=(values:number[])=>apply({attrs:{position:position(values)}});
    update([-1,0,0, 1,0,0, 0,1,0]);
    const original=entry.geometries.get(1)!;
    const vertex=original.attributes.position as THREE.BufferAttribute;
    const mesh=new THREE.Mesh(original);
    const instances=new THREE.InstancedMesh(original,mesh.material,2);
    const unrelated=new THREE.Mesh();
    instances.computeBoundingSphere();
    entry.objects.set(1,mesh).set(2,instances).set(3,unrelated);
    const dispose=vi.spyOn(original,'dispose');
    update([10,0,0, 12,0,0, 11,1,0]);
    expect(mesh.geometry).toBe(original);
    expect(original.attributes.position).toBe(vertex);
    expect(vertex.version).toBe(1);
    expect(original.boundingSphere?.center.x).toBe(11);
    expect(dispose).not.toHaveBeenCalled();
    const uv={tc:'f32',s:2,b64:Buffer.from(new Float32Array(8).buffer).toString('base64')};
    apply({attrs:{position:position([1,0,0, 2,0,0, 3,1,0, 4,1,0]),uv}});
    expect(dispose).toHaveBeenCalledOnce();
    expect(mesh.geometry).not.toBe(original);
    expect(mesh.geometry).toBe(entry.geometries.get(1));
    expect(instances.geometry).toBe(mesh.geometry);
    expect(instances.boundingSphere).toBeNull();
    expect(unrelated.geometry).not.toBe(mesh.geometry);
    expect(mesh.geometry.attributes.position.count).toBe(4);
    expect(entry.allocatedBytes).toBe(80);
    apply({removed:['uv']});
    expect(instances.geometry).toBe(mesh.geometry);
    expect(mesh.geometry.attributes.uv).toBeUndefined();
    expect(entry.allocatedBytes).toBe(48);
  });
});
