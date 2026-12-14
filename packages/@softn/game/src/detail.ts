import * as THREE from 'three';
import type { GameNode } from './project';

export interface DetailStats { near:number; medium:number; far:number; trianglesSaved:number }
type Level=0|1|2;
type Mesh=THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
const triangles=(g:THREE.BufferGeometry)=>(g.index?.count ?? g.attributes.position.count)/3;

function roundPrimitive(kind:string,level:Level) {
  const radial=level===1?14:8;
  if(kind==='sphere')return new THREE.SphereGeometry(.5,level===1?20:10,level===1?12:6);
  if(kind==='cone')return new THREE.ConeGeometry(.5,1,radial);
  return new THREE.CylinderGeometry(.5,.5,1,radial);
}

// Cluster vertices on an object-local grid. Each surviving vertex uses an
// original point, keeping the result inside the authored bounds. Only used
// on the untextured, flat-shaded triangle soup created by meshGeometry().
function cluster(source:THREE.BufferGeometry,level:Level) {
  const pos=source.attributes.position, box=source.boundingBox!;
  const span=box.getSize(new THREE.Vector3());
  const cells=level===1?20:9;
  const factor=cells/Math.max(span.x,span.y,span.z);
  if(!Number.isFinite(factor))return source;
  const slots=new Map<number,number>();
  const lookup=new Int32Array(pos.count);
  for(let i=0;i<pos.count;i++){
    const x=Math.round((pos.getX(i)-box.min.x)*factor);
    const y=Math.round((pos.getY(i)-box.min.y)*factor);
    const z=Math.round((pos.getZ(i)-box.min.z)*factor);
    const key=x+y*32+z*1024;
    let index=slots.get(key);
    if(index===undefined)slots.set(key,index=i);
    lookup[i]=index;
  }
  const vertices:number[]=[];
  const faces=new Set<string>();
  for(let i=0;i<pos.count;i+=3){
    const a=lookup[i],b=lookup[i+1],c=lookup[i+2];
    if(a===b||a===c||b===c)continue;
    const lo=Math.min(a,b,c),hi=Math.max(a,b,c);
    const key=lo+','+(a+b+c-lo-hi)+','+hi;
    if(faces.has(key))continue;
    faces.add(key);
    for(const v of [a,b,c])vertices.push(pos.getX(v),pos.getY(v),pos.getZ(v));
  }
  if(vertices.length<36 || vertices.length>=pos.count*2.7)return source;
  const result=new THREE.BufferGeometry();
  result.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  result.computeVertexNormals();
  return result;
}

class Detail {
  readonly source:THREE.BufferGeometry;
  readonly diameter:number;
  readonly center=new THREE.Vector3();
  readonly variants:THREE.BufferGeometry[]=[];
  level:Level=0;
  constructor(readonly mesh:Mesh,readonly kind:string) {
    this.source=mesh.geometry;
    if(kind==='mesh') {
      this.source.computeBoundingBox();
      this.source.boundingBox!.getCenter(this.center);
      this.diameter=this.source.boundingBox!.getSize(new THREE.Vector3()).length();
    } else this.diameter=1;
  }
}

export class DetailLevels {
  readonly stats:DetailStats={near:0,medium:0,far:0,trianglesSaved:0};
  private members=new Map<THREE.Object3D,Detail>();
  private shared=new Map<string,THREE.BufferGeometry>();
  private changed:Detail[]=[];
  private offset=new THREE.Vector3();
  constructor(private bias:number) {}

  add(nodes:GameNode[],objects:Map<string,THREE.Object3D>) {
    for(const node of nodes) {
      if(node.shader || node.softBody || node.fixedDetail ||
         !['sphere','cylinder','cone','mesh'].includes(node.kind))continue;
      const mesh=objects.get(node.id) as Mesh;
      if(!mesh?.isMesh || (node.kind==='mesh' && (mesh.geometry.index || triangles(mesh.geometry)<128)))continue;
      this.members.set(mesh,new Detail(mesh,node.kind));
    }
  }

  remove(nodes:GameNode[],objects:Map<string,THREE.Object3D>) {
    for(const node of nodes) {
      const object=objects.get(node.id)!;
      const member=this.members.get(object);
      if(member) this.release(member);
      this.members.delete(object);
    }
  }

  // Reading this map costs nothing when LOD is disabled. Instancing uses
  // the temporary geometry only when we explicitly selected that level.
  variant(mesh:Mesh,source:THREE.BufferGeometry) {
    const item=this.members.get(mesh);
    return item && item.source===source && item.variants[item.level]===mesh.geometry ? item.level : 0;
  }

  begin(scene:THREE.Scene,camera:THREE.Camera) {
    const stats=this.stats;
    stats.near=stats.medium=stats.far=stats.trianglesSaved=0;
    if(!(camera instanceof THREE.OrthographicCamera || camera instanceof THREE.PerspectiveCamera)) return;
    camera.updateWorldMatrix(true,false);
    const m=camera.matrixWorldInverse.elements;
    const perspective=camera instanceof THREE.PerspectiveCamera;
    const projection=Math.abs(camera.projectionMatrix.elements[5])*.5*this.bias;
    for(const child of scene.children) {
      const item=this.members.get(child);
      if(!item || !child.visible)continue;
      const {mesh,source,kind}=item;
      const mat=mesh.material;
      if(!mat.isMeshStandardMaterial || !mat.visible || mat.transparent || mat.wireframe || mat.map ||
         mat.normalMap || mat.displacementMap || mat.emissiveMap || mat.vertexColors || mat.alphaMap ||
         !mesh.matrixAutoUpdate || mesh.geometry!==source || source.drawRange.count!==Infinity ||
         (source.attributes.position as THREE.BufferAttribute)?.version!==0 || (source.index?.version ?? 0)!==0)continue;
      const s=mesh.scale, p=kind==='mesh' ? this.offset.copy(item.center).multiply(s).applyQuaternion(mesh.quaternion).add(mesh.position) : mesh.position;
      const depth=perspective ? -(m[2]*p.x+m[6]*p.y+m[10]*p.z+m[14]) : 1;
      const size=depth<=0 ? Infinity : projection*item.diameter*Math.max(Math.abs(s.x),Math.abs(s.y),Math.abs(s.z))/depth;
      // Independent entry and exit thresholds suppress flicker near a boundary.
      const big=item.level===0 ? .135 : .165, small=item.level===2 ? .044 : .036;
      const level=item.level=size>=big ? 0 : size<small ? 2 : 1;
      if(level===0){stats.near++; continue;}
      let geometry=item.variants[level];
      if(!geometry){
        if(kind==='mesh')geometry=cluster(source,level);
        else {
          const key=kind+level;
          geometry=this.shared.get(key) ?? roundPrimitive(kind,level);
          this.shared.set(key,geometry);
        }
        item.variants[level]=geometry;
      }
      if(geometry===source){stats.near++;continue;}
      if(level===1)stats.medium++;else stats.far++;
      stats.trianglesSaved+=triangles(source)-triangles(geometry);
      mesh.geometry=geometry;
      this.changed.push(item);
    }
  }

  end() {
    for(const item of this.changed)item.mesh.geometry=item.source;
    this.changed.length=0;
  }

  private release(item:Detail) {
    if(item.kind==='mesh')for(const geometry of item.variants)if(geometry && geometry!==item.source)geometry.dispose();
  }
  dispose() {
    this.end();
    for(const member of this.members.values())this.release(member);
    for(const geometry of this.shared.values())geometry.dispose();
    this.members.clear();
    this.shared.clear();
  }
}
