import * as THREE from 'three';
import type { MeshDisposals } from './unloading';
import type { GameNode, GameProject } from './project';
import { primitiveSource } from './primitive-source';
import { surfaced, surfaceKey } from './surface';
import type { Turn } from './turn';
import type { DetailLevels } from './detail';

declare const __SOFTN_GAME_GUEST__: boolean;
type Primitive = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
type Instances = THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

export interface InstanceStats {
  /** Visible primitives submitted in batches, before camera and shadow culling. */
  instances: number;
  /** Nonempty instanced draws in a single pass, before culling. */
  batches: number;
  /** Streamed batches that reused a matrix and colour allocation since scene startup. */
  reusedBatches?: number;
  /** Detached WebGPU batches available to other cells in this scene. */
  pooledBatches?: number;
}

// Keep batches local so a large world can still cull distant groups and
// moving a single object never streams an entire forest across the VM.
const minBatch = 4;
const atlasLevel = 3;
type Atlas = {detail:DetailLevels; kind:string};
type InstanceLOD = {owner:number; bias:number; ids:number[]; version:number};
let nextOwner=1;
const maxBatch = 64;
// At most 32 x 64 instances x 76 bytes = 152 KiB of idle transforms and RGB.
const maxIdle = 32;

// A sync can retain an object that was previously edited by a script. Never
// let a replacement or deformed mesh seed the buffer for the entire scene.
function unitPrimitive(kind: string, g: THREE.BufferGeometry) {
  if (!primitiveSource(g).unchanged()) return false;
  if (kind === 'box' && g instanceof THREE.BoxGeometry) {
    const p = g.parameters;
    return p.width === 1 && p.height === 1 && p.depth === 1 &&
      p.widthSegments === 1 && p.heightSegments === 1 && p.depthSegments === 1;
  }
  if (kind === 'sphere' && g instanceof THREE.SphereGeometry) {
    const p = g.parameters;
    return p.radius === .5 && p.widthSegments === 32 && p.heightSegments === 20 &&
      !p.phiStart && !p.thetaStart && p.phiLength === Math.PI*2 && p.thetaLength === Math.PI;
  }
  if (g instanceof THREE.CylinderGeometry) {
    const p = g.parameters;
    if (p.height !== 1 || p.radialSegments !== 24 || p.heightSegments !== 1 ||
        p.openEnded || p.thetaStart || p.thetaLength !== Math.PI*2) return false;
    if (g instanceof THREE.ConeGeometry) return kind === 'cone' && g.parameters.radius === .5;
    return kind === 'cylinder' && p.radiusTop === .5 && p.radiusBottom === .5;
  }
  return false;
}

// The native renderer mirrors a BufferGeometry once per identity. Only the
// SDK's unit primitives enter this pool. Each round shape can also have a
// three-level atlas for indirect draws. Keep private copies across cell exits.
// Colours, transforms, bounds and materials belong to the individual draws.
class PrimitiveBuffers {
  private readonly copies = new Map<string, THREE.BufferGeometry>();
  readonly idle:Instances[]=[];
  private webgpu=false;

  constructor(private stats:InstanceStats) {}

  setBackend(webgpu:boolean) {
    if(!webgpu && this.webgpu)this.flush();
    this.webgpu=webgpu;
  }

  acquire(source: THREE.BufferGeometry, level: number, atlas?:Atlas) {
    const key = source.type + '/' + level;
    let geometry = this.copies.get(key);
    if (!geometry) {
      // Cloning a sphere would also run its procedural constructor. The
      // guest sends only the copied attributes, indices and draw state.
      geometry = atlas ? atlas.detail.atlas(source,atlas.kind) : new THREE.BufferGeometry().copy(source);
      this.copies.set(key, geometry);
    }
    return geometry;
  }

  // A worker-side allocation belongs to the mirrored InstancedMesh. Preserve
  // that identity, its two attributes and its material together. Matching the
  // geometry and capacity also keeps the compiled WebGPU draw compatible.
  take(geometry:THREE.BufferGeometry,capacity:number) {
    for(let i=this.idle.length-1;i>=0;i--) {
      const mesh=this.idle[i];
      if(mesh.geometry!==geometry || mesh.instanceMatrix.count!==capacity)continue;
      this.idle.splice(i,1);
      this.stats.pooledBatches=this.idle.length;
      this.stats.reusedBatches=(this.stats.reusedBatches ?? 0)+1;
      return mesh;
    }
  }

  park(mesh:Instances,retired:MeshDisposals) {
    if(!this.webgpu || !mesh.instanceColor || mesh.parent)return false;
    mesh.visible=false;
    mesh.count=0;
    mesh.boundingBox=mesh.boundingSphere=null;
    if(this.idle.length===maxIdle) {
      const evicted=this.idle.shift()!;
      if(!retired.defer(evicted,true)){
        evicted.dispose();
        evicted.material.dispose();
      }
    }
    this.stats.pooledBatches=this.idle.push(mesh);
    return true;
  }

  private flush() {
    for(const mesh of this.idle) {
      mesh.dispose();
      mesh.material.dispose();
    }
    this.idle.length=0;
    if(this.stats.pooledBatches)this.stats.pooledBatches=0;
  }

  dispose() {
    this.flush();
    for (const geometry of this.copies.values()) geometry.dispose();
    this.copies.clear();
  }
}

// Slots arrive in draw order. Pack adjacent updates as a single span in
// the ZIPP stream, independently for transforms and tints.
function markSlot(attribute: THREE.InstancedBufferAttribute, i: number, first: boolean) {
  if (first) attribute.clearUpdateRanges();
  const start = i * attribute.itemSize;
  const tail = attribute.updateRanges[attribute.updateRanges.length - 1];
  if (tail && tail.start + tail.count === start) tail.count += attribute.itemSize;
  else attribute.addUpdateRange(start, attribute.itemSize);
}

class Batch {
  mesh!: Instances;
  readonly streamed: boolean;
  private readonly capacity: number;
  private readonly previous: number[];
  private readonly sources: Primitive[] = [];
  private lod?:InstanceLOD;
  private prepared?:{source:Primitive;geometry:THREE.BufferGeometry};
  private count = 0;
  private moved = false;
  private tinted = false;
  private readonly variants:Batch[]=[];

  constructor(source: Primitive, size: number, private live:Set<Batch>,
    private buffers?: PrimitiveBuffers, level=0, side:THREE.Side=THREE.DoubleSide, shape=source.geometry, atlas?:Atlas,
    deferred=false) {
    this.streamed = !!buffers && source.userData.softnStreamed === true;
    // The WebGPU shader declares a matrix array sized for the allocation.
    // Reuse a small set of sizes while drawing only the occupied slots.
    this.capacity = this.streamed ? 2 ** Math.ceil(Math.log2(size)) : size;
    // A private copy avoids mutating every instance when a script deforms
    // the first primitive. The editable objects keep their own materials.
    const geometry = buffers?.acquire(shape,level,atlas) ?? shape.clone();
    // A new owner always rewrites its active slots, including those previously
    // hidden by a smaller count. The native bridge sends the changed ranges.
    this.previous = new Array<number>(this.capacity * 13).fill(NaN);
    // A detached group owns no native allocation or live draw until commit.
    if(deferred)this.prepared={source,geometry};
    else this.activate(source,geometry,side,atlas);
  }

  publish(side:THREE.Side) {
    const {source,geometry}=this.prepared!;
    this.activate(source,geometry,side);
    this.prepared=undefined;
  }

  private activate(source:Primitive,geometry:THREE.BufferGeometry,side:THREE.Side,atlas?:Atlas) {
    const reused=this.streamed ? this.buffers?.take(geometry,this.capacity) : undefined;
    const { roughness, metalness }=source.material;
    if(reused) {
      this.mesh=reused;
      const material=reused.material;
      material.roughness=roughness;
      material.metalness=metalness;
      if(material.side!==side) {
        material.side=side;
        material.needsUpdate=true;
      }
    } else {
      const material=source.material.normalMap ? source.material.clone() :
        new THREE.MeshStandardMaterial({roughness,metalness,side});
      material.side=side;
      // Each instance brings its own colour.
      material.color.set('#ffffff');
      this.mesh=new THREE.InstancedMesh(geometry,material,this.capacity);
    }
    // Stable source ordinals survive compaction. A pooled mesh starts with
    // a fresh owner so its previous cell cannot affect LOD hysteresis.
    if(atlas) this.mesh.userData.softnLOD=this.lod={owner:nextOwner++,bias:atlas.detail.bias,ids:[],version:0};
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    // Guest-only lookup for native raycast hits. Never serialised to the GPU.
    this.mesh.userData.softnInstanceSources = this.sources;
    this.mesh.matrixAutoUpdate = false;
    this.live.add(this);
  }

  forGPU(source:Primitive,detail:DetailLevels,kind:string) {
    return this.variants[atlasLevel] ??= new Batch(source,this.capacity,this.live,this.buffers,
      atlasLevel,this.mesh.material.side,source.geometry,{detail,kind});
  }

  forLevel(level:number, source:Primitive, shape:THREE.BufferGeometry) {
    if (!level) return this;
    if (!this.variants[level]) {
      const variant=new Batch(source,this.capacity,this.live,this.buffers,level,this.mesh.material.side,shape);
      this.variants[level]=variant;
    }
    return this.variants[level];
  }

  prepare() {
    if (this.mesh.instanceColor) return false;
    // Bootstrap a full colour buffer while count stays zero. The first
    // visible pass writes the real colours and matrices into these slots.
    this.mesh.setColorAt(0, this.mesh.material.color);
    return true;
  }

  add(object: Primitive,ordinal:number) {
    // Compact visible instances in scene order. A cached pose belongs to a
    // GPU slot, so hiding/removing a sibling also updates the shifted slots.
    const i = this.count++, k = i * 13, last = this.previous;
    this.sources[i] = object;
    if(this.lod && this.lod.ids[i]!==ordinal) {
      this.lod.ids[i]=ordinal;
      this.lod.version++;
    }
    const p = object.position, q = object.quaternion as Turn, s = object.scale, c = object.material.color;
    if (last[k] !== p.x || last[k+1] !== p.y || last[k+2] !== p.z ||
        last[k+3] !== q._x || last[k+4] !== q._y || last[k+5] !== q._z || last[k+6] !== q._w ||
        last[k+7] !== s.x || last[k+8] !== s.y || last[k+9] !== s.z) {
      last[k] = p.x; last[k+1] = p.y; last[k+2] = p.z;
      last[k+3] = q._x; last[k+4] = q._y; last[k+5] = q._z; last[k+6] = q._w;
      last[k+7] = s.x; last[k+8] = s.y; last[k+9] = s.z;
      object.updateWorldMatrix(false, false);
      this.mesh.setMatrixAt(i, object.matrix);
      if (typeof __SOFTN_GAME_GUEST__ !== 'undefined' && __SOFTN_GAME_GUEST__) {
        markSlot(this.mesh.instanceMatrix, i, !this.moved);
      }
      this.moved = true;
    }
    if (last[k+10] !== c.r || last[k+11] !== c.g || last[k+12] !== c.b) {
      last[k+10] = c.r; last[k+11] = c.g; last[k+12] = c.b;
      this.mesh.setColorAt(i, c);
      if (typeof __SOFTN_GAME_GUEST__ !== 'undefined' && __SOFTN_GAME_GUEST__) {
        markSlot(this.mesh.instanceColor!, i, !this.tinted);
      }
      this.tinted = true;
    }
  }

  finish() {
    const mesh = this.mesh;
    this.sources.length = this.count;
    if(this.lod && this.lod.ids.length!==this.count) {
      this.lod.ids.length=this.count;
      this.lod.version++;
    }
    if (this.moved) mesh.instanceMatrix.needsUpdate = true;
    if (this.tinted) mesh.instanceColor!.needsUpdate = true;
    if (this.moved || mesh.count !== this.count) {
      mesh.count = this.count;
      // The worker computes its own bounds. Three computes these lazily
      // on the next camera pass in the direct WebGL renderer.
      mesh.boundingSphere = null;
      mesh.boundingBox = null;
    }
    this.moved = this.tinted = false;
    this.count = 0;
    return mesh;
  }

  dispose(retired?:MeshDisposals) {
    this.live.delete(this);
    for(const variant of this.variants)variant?.dispose(retired);
    this.sources.length = 0;
    // Only incremental archive unloads supply a disposal queue. Synchronous
    // modes, closed scenes and unsubmitted batches release normally.
    if(retired && this.streamed && this.buffers?.park(this.mesh,retired))return;
    if(retired?.defer(this.mesh,!!this.buffers))return;
    this.mesh.dispose();
    if (!this.buffers) this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

// Three's own hooks, for what a script has set in their place. Read once: a
// name found up a prototype chain costs more in ZIPP than all the fields below.
const { onBeforeRender, onAfterRender } = THREE.Object3D.prototype;
const { onBeforeCompile } = THREE.Material.prototype;

class Member {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
  private readonly source;
  constructor(readonly object: Primitive, readonly batch: Batch, private ordinal:number) {
    this.geometry = object.geometry;
    this.source = primitiveSource(object.geometry);
    this.material = object.material;
  }

  prepare(pass:object,detail?:DetailLevels,gpuLOD=false) {
    const o=this.object;
    const material=this.batch.mesh.material;
    if(o.geometry!==this.geometry || !this.source.unchanged(pass) || o.material!==this.material ||
      o.material.roughness!==material.roughness || o.material.metalness!==material.metalness)return false;
    const kind=gpuLOD && detail?.gpuKind(o);
    if(kind)return this.batch.forGPU(o,detail!,kind).prepare();
    const lod=detail?.preview(o);
    const batch=lod ? this.batch.forLevel(lod.level,o,lod.geometry) : this.batch;
    return batch.prepare();
  }

  // A script may attach a child, replace a material, deform a primitive or
  // change its draw state at any time. Draw such an object normally.
  submit(pass:object,detail?: DetailLevels,gpuLOD=false) {
    const { object: o, material: m, geometry: g, batch } = this;
    const { scale } = o, { emissive } = m, shared = batch.mesh.material;
    if (o.children.length || o.geometry !== g || o.material !== m || !o.matrixAutoUpdate ||
        !o.castShadow || !o.receiveShadow || !o.frustumCulled || o.renderOrder || o.layers.mask !== 1 ||
        scale.x <= 0 || scale.y <= 0 || scale.z <= 0 ||
        o.onBeforeRender !== onBeforeRender || o.onAfterRender !== onAfterRender ||
        !this.source.unchanged(pass) ||
        m.side !== shared.side || m.roughness !== shared.roughness ||
        m.metalness !== shared.metalness || m.transparent || m.opacity !== 1 ||
        emissive.r || emissive.g || emissive.b || m.flatShading || m.map !== shared.map ||
        m.normalMap !== shared.normalMap || m.roughnessMap !== shared.roughnessMap ||
        m.metalnessMap !== shared.metalnessMap || m.aoMap !== shared.aoMap ||
        (m.normalMap && m.normalScale.x !== shared.normalScale.x) ||
        m.alphaMap || m.emissiveMap || m.envMap ||
        m.bumpMap || m.displacementMap || m.lightMap || m.wireframe || m.vertexColors ||
        !m.depthTest || !m.depthWrite || !m.colorWrite || m.polygonOffset || !m.fog || !m.toneMapped ||
        m.onBeforeCompile !== onBeforeCompile) return false;
    if (o.visible && m.visible) {
      const kind=gpuLOD && detail?.gpuKind(o);
      if(kind) {
        batch.forGPU(o,detail!,kind).add(o,this.ordinal);
        return true;
      }
      const item=detail?.select(o,true);
      const target=item ? batch.forLevel(item.level,o,item.variants[item.level]) : batch;
      target.add(o,this.ordinal);
    }
    return true;
  }
}

/** Only the draw list is swapped. Scene queries, scripts, colliders and the
 * editor keep the original mesh identities, including between render passes. */
export class InstanceBatches {
  readonly stats: InstanceStats = { instances: 0, batches: 0 };
  private readonly members = new Map<THREE.Object3D, Member>();
  private readonly batches = new Set<Batch>();
  private readonly pending = new Set<Member>();
  private readonly buffers = typeof __SOFTN_GAME_GUEST__ !== 'undefined' && __SOFTN_GAME_GUEST__
    ? new PrimitiveBuffers(this.stats) : undefined;
  private culling=false;
  private readonly drawList: THREE.Object3D[] = [];

  constructor(project: GameProject, objects: Map<string, THREE.Object3D>) {
    this.add(project.nodes,objects);
  }

  add(nodes:GameNode[],objects:Map<string,THREE.Object3D>) {
    const groups = new Map<string, Primitive[]>();
    this.collect(nodes,objects,groups);
    for (const group of groups.values()) this.partition(group);
  }

  private collect(nodes:GameNode[],objects:Map<string,THREE.Object3D>,groups:Map<string,Primitive[]>) {
    for (const node of nodes) {
      if (node.shader || node.softBody || node.glow || node.coat || !['box','sphere','cone','cylinder'].includes(node.kind)) continue;
      const object = objects.get(node.id) as Primitive;
      const dressed = surfaced(node);
      if (this.buffers && !dressed && !unitPrimitive(node.kind, object.geometry)) continue;
      const key = node.kind + '/' + node.roughness + '/' + node.metalness + (dressed ? '/' + surfaceKey(node) : '');
      let group = groups.get(key);
      if (!group) groups.set(key, group = []);
      group.push(object);
    }
  }

  // Collect across the entire cell so small slices do not split material
  // groups. Visit partitions in the same depth-first order as add().
  registration() {
    const groups=new Map<string,Primitive[]>(),batches:Batch[]=[],pending:Member[]=[];
    let stack:Primitive[][]|undefined;
    return {
      collect:(nodes:GameNode[],objects:Map<string,THREE.Object3D>)=>this.collect(nodes,objects,groups),
      step:(deadline:number)=>{
        stack??=Array.from(groups.values()).filter(group=>group.length>=minBatch).reverse();
        const stage={stack,batches,pending};
        // A full-cell split is indivisible. Several small leaves usually
        // fit the same allowance. Bound visits even on a coarse timer.
        let visited=0;
        while(stack.length) {
          const group=stack[stack.length-1];
          if(visited && deadline!==Infinity &&
             (visited+group.length>256 || performance.now()>=deadline))return false;
          visited+=group.length;
          stack.pop();
          this.partition(group,stage);
        }
        return true;
      },
      publish:()=>{
        for(const batch of batches)batch.publish(this.culling ? THREE.FrontSide : THREE.DoubleSide);
        for(const member of pending)this.pending.add(member);
      },
    };
  }

  private partition(group: Primitive[],stage?:{stack:Primitive[][],batches:Batch[],pending:Member[]}) {
    if (group.length < minBatch) return;
    if (group.length > maxBatch) {
      const bounds = new THREE.Box3();
      for (const mesh of group) bounds.expandByPoint(mesh.position);
      const span = bounds.getSize(new THREE.Vector3());
      const axis = span.x >= span.y && span.x >= span.z ? 'x' : span.y > span.z ? 'y' : 'z';
      group.sort((a,b) => a.position[axis] - b.position[axis]);
      const mid = group.length >> 1;
      if(stage)stage.stack.push(group.slice(mid),group.slice(0,mid));
      else {
        this.partition(group.slice(0,mid));
        this.partition(group.slice(mid));
      }
      return;
    }
    // Texture coordinates belong to a size, so such a shape is not one of the pool's.
    const batch = new Batch(group[0], group.length,this.batches,group[0].material.normalMap ? undefined : this.buffers,0,
      this.culling ? THREE.FrontSide : THREE.DoubleSide,group[0].geometry,undefined,!!stage);
    stage?.batches.push(batch);
    for (let i=0;i<group.length;i++) {
      const mesh=group[i];
      const member=new Member(mesh,batch,i);
      this.members.set(mesh,member);
      // Boxes have no detail variants. A single representative suffices.
      if(batch.streamed && (mesh===group[0] || !(mesh.geometry instanceof THREE.BoxGeometry))) {
        if(stage)stage.pending.push(member);
        else this.pending.add(member);
      }
    }
  }

  // A group never spans cells. Remove a complete registration at once.
  remove(nodes:GameNode[],objects:Map<string,THREE.Object3D>,retired?:MeshDisposals) {
    for(const node of nodes) {
      const object=objects.get(node.id)!;
      const member=this.members.get(object);
      if(member && this.batches.has(member.batch))member.batch.dispose(retired);
      if(member)this.pending.delete(member);
      this.members.delete(object);
    }
  }

  get active() { return this.batches.size > 0; }
  has(object:THREE.Object3D) { return this.members.has(object); }

  setCulling(cull: boolean) {
    this.culling=cull;
    const side = cull ? THREE.FrontSide : THREE.DoubleSide;
    for (const { mesh } of this.batches) {
      if (mesh.material.side !== side) {
        mesh.material.side = side;
        mesh.material.needsUpdate = true;
      }
    }
  }

  begin(scene: THREE.Scene, detail?:DetailLevels, webgpu=false, prepareStreamed=webgpu, gpuLOD=false) {
    gpuLOD=!!(gpuLOD && webgpu && this.buffers && detail && detail.bias>0);
    this.buffers?.setBackend(webgpu);
    const children = scene.children, list = this.drawList;
    list.length = 0;
    this.stats.instances = this.stats.batches = 0;
    const pass={};
    for (const child of children) {
      if (this.members.get(child)?.submit(pass,detail,gpuLOD))continue;
      detail?.select(child,false);
      list.push(child);
    }
    // Visit each new cell member once. Different scales in the same group
    // can require different draws. Bound both the scan and new GPU identities.
    if(prepareStreamed && this.pending.size) {
      let remaining=8;
      for(const member of this.pending) {
        this.pending.delete(member);
        if(member.prepare(pass,detail,gpuLOD) || !--remaining)break;
      }
    }
    for (const batch of this.batches) {
      const mesh = batch.finish();
      if (mesh.count) {
        mesh.visible = true;
        this.stats.instances += mesh.count;
        this.stats.batches++;
      } else {
        // A player can swim out of a detail band for long enough that the
        // worker would retire its mesh. Keep already uploaded LOD batches
        // attached but invisible until their owning group or cell is disposed.
        if (typeof __SOFTN_GAME_GUEST__ === 'undefined' || !__SOFTN_GAME_GUEST__ || (!detail && !batch.streamed)) continue;
        if (!mesh.instanceColor) continue;
        mesh.visible = false;
      }
      mesh.parent = scene;
      list.push(mesh);
    }
    // Keep idle native identities out of the scene graph and raycasts. The
    // guest bridge consults this list only during its periodic object sweep.
    if(this.buffers?.idle.length)scene.userData.softnIdleBatches=this.buffers.idle;
    scene.children = list;
    return children;
  }

  end(scene: THREE.Scene, children: THREE.Object3D[]) {
    if(this.buffers?.idle.length)delete scene.userData.softnIdleBatches;
    scene.children = children;
    for (const batch of this.batches) batch.mesh.parent = null;
    this.drawList.length = 0;
  }

  dispose() {
    for (const batch of this.batches) batch.dispose();
    this.buffers?.dispose();
    this.batches.clear();
    this.members.clear();
    this.pending.clear();
  }
}
