import * as THREE from 'three';
import type { FrameBudget } from './frame-budget';
import type { GameNode } from './project';
import { primitiveSource } from './primitive-source';
import { detailAtlas } from './detail-atlas';
import { MeshCluster } from './mesh-cluster';
import {preparedBounds} from './mesh-preparation';

declare const __SOFTN_GAME_GUEST__: boolean;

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

class Detail {
  readonly source:THREE.BufferGeometry;
  readonly primitive?:ReturnType<typeof primitiveSource>;
  readonly diameter:number;
  readonly center=new THREE.Vector3();
  readonly variants:THREE.BufferGeometry[]=[];
  private readonly position:THREE.BufferAttribute;
  private readonly array:THREE.BufferAttribute['array'];
  level:Level=0;
  constructor(readonly mesh:Mesh,readonly kind:string) {
    this.source=mesh.geometry;
    this.position=this.source.attributes.position as THREE.BufferAttribute;
    this.array=this.position.array;
    if(kind==='mesh') {
      const bounds=preparedBounds(this.source);
      if(bounds)this.source.boundingBox=bounds.clone();
      else this.source.computeBoundingBox();
      this.source.boundingBox!.getCenter(this.center);
      this.diameter=this.source.boundingBox!.getSize(new THREE.Vector3()).length();
    } else {this.diameter=1;this.primitive=primitiveSource(this.source);}
  }

  unchanged() {
    return this.mesh.geometry===this.source && this.source.attributes.position===this.position &&
      this.position.array===this.array && this.position.version===0 && !this.source.index &&
      this.source.drawRange.start===0 && this.source.drawRange.count===Infinity;
  }
}

type Job={level:1|2;frame:number;cluster?:MeshCluster};

export class DetailLevels {
  readonly stats:DetailStats={near:0,medium:0,far:0,trianglesSaved:0};
  private members=new Map<THREE.Object3D,Detail>();
  private shared=new Map<string,THREE.BufferGeometry>();
  private changed:Detail[]=[];
  private offset=new THREE.Vector3();
  private readonly background=typeof __SOFTN_GAME_GUEST__!=='undefined' && __SOFTN_GAME_GUEST__ &&
    typeof globalThis.setTimeout==='function' && typeof globalThis.clearTimeout==='function';
  private readonly queue=new Map<Detail,Job>();
  private timer?:ReturnType<typeof setTimeout>;
  private frame=0;
  constructor(readonly bias:number,private budget?:FrameBudget) {}

  get pending(){return this.queue.size;}

  add(nodes:GameNode[],objects:Map<string,THREE.Object3D>) {
    for(const node of nodes) {
      if(node.shader || node.surface || node.smooth || node.softBody || node.fixedDetail ||
         !['sphere','cylinder','cone','mesh'].includes(node.kind))continue;
      const mesh=objects.get(node.id) as Mesh;
      if(!mesh?.isMesh || !mesh.geometry.attributes.position)continue;
      if(node.kind==='mesh'){
        const pos=mesh.geometry.attributes.position;
        if(mesh.geometry.index || triangles(mesh.geometry)<128 || !('isBufferAttribute' in pos) || pos.itemSize!==3 || pos.normalized ||
           !(pos.array instanceof Float32Array) || pos.count%3)continue;
      }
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

  private request(item:Detail,level:1|2) {
    // Manually rendered SDK scenes may have no event loop or future frames.
    if(!this.background)return new MeshCluster(item.source,level).step(Infinity)!;
    const job=this.queue.get(item);
    if(job?.level===level) job.frame=this.frame;
    else if(job || this.queue.size<32)this.queue.set(item,{level,frame:this.frame});
    this.schedule();
  }

  private schedule() {
    if(this.queue.size && this.timer===undefined)this.timer=globalThis.setTimeout(this.run,0);
  }

  private cancel(item:Detail) {
    if(this.queue.delete(item) && !this.queue.size && this.timer!==undefined) {
      globalThis.clearTimeout(this.timer);
      this.timer=undefined;
    }
  }

  // ZIPP's pausable timers yield to the renderer and input between slices.
  // Only the first job owns scratch buffers, even in a crowded scene.
  private readonly run=()=>{
    this.timer=undefined;
    const next=this.queue.entries().next().value;
    if(!next)return;
    const [item,job]=next;
    if(job.frame!==this.frame || !item.unchanged() || !item.mesh.visible || item.level!==job.level) {
      this.queue.delete(item);
    } else {
      try {
        const deadline=performance.now()+(this.budget?.milliseconds ?? 2);
        const cluster=job.cluster??=new MeshCluster(item.source,job.level);
        // A second limit keeps the slice bounded on coarse clocks.
        for(let i=0;i<32;i++) {
          const result=cluster.step(64);
          if(result) {
            item.variants[job.level]=result;
            this.queue.delete(item);
            break;
          }
          if(performance.now()>=deadline)break;
        }
      } catch {
        // Background work is optional. Keep the authored geometry if it fails.
        item.variants[job.level]=item.source;
        this.queue.delete(item);
      }
    }
    // Under load, let the next rendered frame request the next slice.
    // A fast scene can continue using spare time between presentations.
    if(!this.budget || this.budget.milliseconds>=2)this.schedule();
  };

  private perspective=false;
  private projection=0;
  private view?:THREE.Matrix4;
  private pass={};

  prepare(camera:THREE.Camera) {
    this.frame++;
    this.pass={};
    const stats=this.stats;
    stats.near=stats.medium=stats.far=stats.trianglesSaved=0;
    this.view=undefined;
    if(!(camera instanceof THREE.OrthographicCamera || camera instanceof THREE.PerspectiveCamera))return;
    camera.updateWorldMatrix(true,false);
    this.view=camera.matrixWorldInverse;
    this.perspective=camera instanceof THREE.PerspectiveCamera;
    this.projection=Math.abs(camera.projectionMatrix.elements[5])*.5*this.bias;
  }

  begin(scene:THREE.Scene,camera:THREE.Camera) {
    this.prepare(camera);
    for(const child of scene.children)this.select(child,false);
  }

  private levelFor(item:Detail):Level {
    const {mesh,kind}=item;
    const m=this.view!.elements,{perspective,projection}=this;
    const s=mesh.scale, p=kind==='mesh' ? this.offset.copy(item.center).multiply(s).applyQuaternion(mesh.quaternion).add(mesh.position) : mesh.position;
    const depth=perspective ? -(m[2]*p.x+m[6]*p.y+m[10]*p.z+m[14]) : 1;
    const size=depth<=0 ? Infinity : projection*item.diameter*Math.max(Math.abs(s.x),Math.abs(s.y),Math.abs(s.z))/depth;
    // Independent entry and exit thresholds suppress flicker near a boundary.
    const big=item.level===0 ? .135 : .165, small=item.level===2 ? .044 : .036;
    return size>=big ? 0 : size<small ? 2 : 1;
  }

  private primitiveGeometry(kind:string,level:1|2) {
    const key=kind+level;
    let geometry=this.shared.get(key);
    if(!geometry)this.shared.set(key,geometry=roundPrimitive(kind,level));
    return geometry;
  }

  gpuKind(child:THREE.Object3D) {
    const item=this.members.get(child);
    return this.view && item?.primitive ? item.kind : undefined;
  }

  atlas(source:THREE.BufferGeometry,kind:string) {
    return detailAtlas(source,this.primitiveGeometry(kind,1),this.primitiveGeometry(kind,2));
  }

  // A hidden primitive can enter the view at a reduced detail level. Share
  // the projection math without advancing hysteresis or counting a draw.
  preview(child:THREE.Object3D) {
    const item=this.members.get(child);
    if(!this.view || !item?.primitive)return;
    const level=this.levelFor(item);
    if(level)return {level,geometry:this.primitiveGeometry(item.kind,level)};
  }

  // Accepted instances have already passed the stricter draw-state checks.
  // Give their batch the selected variant directly. Only unbatched objects
  // need a temporary swap of the live mesh's geometry.
  select(child:THREE.Object3D,batched:boolean) {
    const item=this.members.get(child);
    if(!item || !this.view || !child.visible)return;
    const {mesh,source,kind}=item;
    if(mesh.geometry!==source)return;
    if(!batched) {
      if(item.primitive ? !item.primitive.unchanged(this.pass) : !item.unchanged())return;
      const mat=mesh.material;
      if(!mat.isMeshStandardMaterial || !mat.visible || mat.transparent || mat.wireframe || mat.map ||
         mat.normalMap || mat.displacementMap || mat.emissiveMap || mat.vertexColors || mat.alphaMap ||
         !mesh.matrixAutoUpdate)return;
    }
    const {stats}=this;
    const level=item.level=this.levelFor(item);
    if(level===0){stats.near++; return;}
    let geometry=item.variants[level];
    if(!geometry){
      if(kind==='mesh') {
        const reduced=this.request(item,level);
        if(!reduced){stats.near++;return;}
        geometry=reduced;
      } else {
        geometry=this.primitiveGeometry(kind,level);
      }
      item.variants[level]=geometry;
    }
    if(geometry===source){stats.near++;return;}
    if(level===1)stats.medium++;else stats.far++;
    stats.trianglesSaved+=triangles(source)-triangles(geometry);
    if(!batched) {
      mesh.geometry=geometry;
      this.changed.push(item);
    }
    return item;
  }

  end() {
    if(this.queue.size)for(const [item,job] of this.queue)if(job.frame!==this.frame)this.cancel(item);
    for(const item of this.changed)item.mesh.geometry=item.source;
    this.changed.length=0;
  }

  private release(item:Detail) {
    this.cancel(item);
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
