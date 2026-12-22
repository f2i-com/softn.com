import * as THREE from 'three';
import type { GameNode } from './project';
import { objectBounds } from './bounds';

/** Cells along each side of the coarse picture of a shape. */
const cells=12;
/** How many of the lines to the player something has to cross. */
const enough=2;
/** Objects to look at in one frame, and triangles to take in. The next frame goes on where this one ended. */
const perFrame=48,triangles=16;
/** Triangles to take in for the first picture, while the game is still loading. */
const atFirst=600;
const away=.14, back=.25, linger=.2, round=.12;
/** What the player looks for gets no smaller than this. */
const smallest=1/3;

const eye=new THREE.Vector3(),end=new THREE.Vector3(),toEnd=new THREE.Vector3();
const right=new THREE.Vector3(),from=new THREE.Vector3(),to=new THREE.Vector3(),v=new THREE.Vector3();
const corners=new Float64Array(9);
const inCells=new THREE.Matrix4(),local=new THREE.Matrix4(),box=new THREE.Box3();

/** Where a shape has something, so that a gate can be looked through. The game's
 * engine is slow at going over thousands of triangles, so they are taken in bit by bit. */
class Shape {
  private readonly toCells=new THREE.Matrix4();
  private filled?:Uint8Array;
  private next=0;
  /** From the origin of the shape to its farthest corner. */
  readonly radius:number;
  /** What it took to find the bounds, in triangles. */
  readonly cost:number;
  /** Without meshes the whole box counts. */
  constructor(readonly bounds:THREE.Box3,private readonly meshes:{mesh:THREE.Mesh;matrix?:THREE.Matrix4}[]=[]) {
    const {min,max}=bounds,axes=['x','y','z'] as const;
    this.cost=meshes.reduce((sum,{mesh})=>sum+mesh.geometry.attributes.position.count/300,4);
    this.radius=Math.hypot(...axes.map(axis=>Math.max(Math.abs(min[axis]),Math.abs(max[axis]))));
    // A hair inside the cells, so that no point of the shape needs to be held back.
    const [x,y,z]=axes.map(axis=>(cells-.02)/(max[axis]-min[axis] || 1e-3));
    this.toCells.set(x,0,0,.01-min.x*x, 0,y,0,.01-min.y*y, 0,0,z,.01-min.z*z, 0,0,0,1);
    if(meshes.length)this.filled=new Uint8Array(cells**3);
  }

  get known() { return !this.meshes.length; }
  /** Take in some more triangles. Answers how many of them are left of the allowance. */
  learn(allowance:number) {
    while(this.meshes.length && allowance>0) {
      const {mesh:{geometry:{index,attributes}},matrix}=this.meshes[0];
      const position=attributes.position as THREE.BufferAttribute,count=(index?.count ?? position.count)/3;
      if(matrix)local.copy(this.toCells).multiply(matrix);
      else local.copy(this.toCells);
      const {array}=position,order=index?.array,m=local.elements,at=corners;
      // Many triangles share their cells, so a part of them fills nearly all.
      const skip=Math.max(1,Math.floor(count/400));
      for(;this.next<count && allowance>0;this.next+=skip,allowance--) {
        for(let k=0;k<3;k++) {
          const i=3*(order ? order[3*this.next+k] : 3*this.next+k),x=array[i],y=array[i+1],z=array[i+2];
          for(let n=0;n<3;n++)at[3*k+n]=m[n]*x+m[4+n]*y+m[8+n]*z+m[12+n];
        }
        this.mark();
      }
      if(this.next<count)break;
      this.meshes.shift();
      this.next=0;
    }
    return allowance;
  }
  private mark() {
    const at=corners,ax=at[0],ay=at[1],az=at[2];
    const bx=at[3]-ax,by=at[4]-ay,bz=at[5]-az,cx=at[6]-ax,cy=at[7]-ay,cz=at[8]-az;
    // One sample for each cell the triangle can reach.
    const n=Math.min(cells,Math.ceil(Math.max(Math.abs(bx),Math.abs(by),Math.abs(bz),Math.abs(cx),Math.abs(cy),Math.abs(cz),
      Math.abs(bx-cx),Math.abs(by-cy),Math.abs(bz-cz))) || 1);
    const filled=this.filled!;
    for(let i=0;i<=n;i++) {
      const s=i/n,x=ax+bx*s,y=ay+by*s,z=az+bz*s;
      for(let j=n-i;j>=0;j--) {
        const t=j/n;
        filled[(x+cx*t|0)+cells*((y+cy*t|0)+cells*(z+cz*t|0))]=1;
      }
    }
  }

  /** How many lines from the eye to the points it stops, up to `enough`. */
  stops(matrix:THREE.Matrix4,points:THREE.Vector3[]) {
    inCells.copy(matrix).invert().premultiply(this.toCells);
    from.copy(eye).applyMatrix4(inCells);
    let found=0;
    for(let i=0;i<points.length && found<enough && found+points.length-i>=enough;i++)
      if(this.crossed(from,to.copy(points[i]).applyMatrix4(inCells)))found++;
    return found>=enough;
  }
  private crossed({x,y,z}:THREE.Vector3,{x:tx,y:ty,z:tz}:THREE.Vector3) {
    const dx=tx-x,dy=ty-y,dz=tz-z;
    let near=0,far=1;
    for(let i=0;i<3;i++) {
      const start=i===0 ? x : i===1 ? y : z,way=i===0 ? dx : i===1 ? dy : dz;
      if(Math.abs(way)<1e-9) {
        if(start<0 || start>cells)return false;
        continue;
      }
      const one=-start/way,two=(cells-start)/way;
      near=Math.max(near,Math.min(one,two)+1e-6);
      far=Math.min(far,Math.max(one,two)-1e-6);
    }
    if(near>far)return false;
    const {filled}=this;
    if(!filled)return true;
    const n=Math.ceil(1.5*(far-near)*Math.max(Math.abs(dx),Math.abs(dy),Math.abs(dz))) || 1,step=(far-near)/n;
    for(let i=0,t=near;i<=n;i++,t+=step)
      if(filled[(x+dx*t|0)+cells*((y+dy*t|0)+cells*(z+dz*t|0))])return true;
    return false;
  }
  /** Something to stand on at this point of the world, or a little below it. */
  under(matrix:THREE.Matrix4,at:THREE.Vector3) {
    const {x,y,z}=from.copy(at).applyMatrix4(inCells.copy(matrix).invert().premultiply(this.toCells));
    if(x<0 || x>cells || z<0 || z>cells || y<-1 || y>cells+1)return false;
    const {filled}=this;
    if(!filled)return true;
    for(let down=0;down<=2;down++)if(filled[(x|0)+cells*(Math.max(0,Math.min(cells-1,y-down|0))+cells*(z|0))])return true;
    return false;
  }
}

const byGeometry=new WeakMap<THREE.BufferGeometry,Shape>(),byKind=new Map<string,Shape>();
/** With a kind, every object of that kind has the same shape. */
function ofGeometry(mesh:THREE.Mesh,kind?:string) {
  const {geometry}=mesh,position=geometry.attributes.position as THREE.BufferAttribute;
  const key=kind && kind+'/'+position.count;
  let shape=key ? byKind.get(key) : byGeometry.get(geometry);
  if(!shape) {
    shape=new Shape(new THREE.Box3().setFromBufferAttribute(position),[{mesh}]);
    if(key)byKind.set(key,shape);
    else byGeometry.set(geometry,shape);
  }
  return shape;
}
/** Nothing for what is ground, or can be seen through. */
function shapeOf(node:GameNode,object:THREE.Object3D) {
  if(node.role==='player' || node.terrain || node.kind==='island')return;
  if(node.model)return new Shape(objectBounds(node,object));
  const meshes:THREE.Mesh[]=[];
  object.traverse(part=>{
    const {material}=part as THREE.Mesh;
    if(part instanceof THREE.Mesh && part.geometry.attributes.position &&
      ![material].flat().some(m=>m.transparent || (m as THREE.MeshPhysicalMaterial).transmission>0))meshes.push(part);
  });
  if(!meshes.length)return;
  if(node.kind==='box' && !node.mesh)return new Shape(objectBounds(node,object));
  if(meshes[0]===object && meshes.length===1)return ofGeometry(meshes[0],node.mesh || node.softBody || node.shader ? undefined : node.kind);
  object.updateWorldMatrix(true,true);
  const root=object.matrixWorld.clone().invert(),bounds=new THREE.Box3();
  return new Shape(bounds,meshes.map(mesh=>{
    const matrix=root.clone().multiply(mesh.matrixWorld);
    bounds.union(box.setFromBufferAttribute(mesh.geometry.attributes.position as THREE.BufferAttribute).applyMatrix4(matrix));
    return {mesh,matrix};
  }));
}

/** One thing in the way. `size` goes from 1 to `least` and back. */
interface Hidden { size:number; seen:number; least:number }
/** The trees of one landscape tile, and the side of that tile. */
export interface Grove { mesh:THREE.InstancedMesh; size:number }

/** Leaves out of the picture what would hide the player from a camera that follows.
 * It acts for the length of a draw alone, so rules, scripts and physics see the scene
 * as it is. It changes no material, so nothing has to be compiled while playing. */
export class Sightline {
  private readonly shapes=new WeakMap<THREE.Object3D,Shape|false>();
  private readonly hidden=new Map<THREE.Object3D,Hidden>();
  private readonly trees=new Map<THREE.InstancedMesh,{version:number;away:Map<number,Hidden & {matrix:Float32Array}>}>();
  private readonly points=Array.from({length:5},()=>new THREE.Vector3());
  private readonly restore:{object:THREE.Object3D;scale:THREE.Vector3;visible:boolean}[]=[];
  private queue?:Iterator<[string,THREE.Object3D]>;
  private time=0;
  private length=0;
  private turn=0;
  /** Triangles this frame may still take in. */
  private allowance=atFirst;
  private readonly body:THREE.Box3;
  /** Objects and trees left out of the last picture. For tests and measurements. */
  readonly stats={hidden:0,tested:0};

  constructor(node:GameNode,player:THREE.Object3D,private readonly objects:Map<string,THREE.Object3D>,
    private readonly nodeOf:(id:string)=>GameNode|undefined) {
    this.body=objectBounds(node,player);
  }

  /** Before a draw. Answers how close to the eye things may be cut off. */
  begin(camera:THREE.Camera,player:THREE.Object3D,time:number,groves:Iterable<Grove>) {
    const seconds=Math.max(0,Math.min(.1,time-this.time));
    this.time=time;
    this.aim(camera,player);
    this.stats.tested=0;
    if(this.allowance<triangles)this.allowance=triangles;
    for(const object of this.hidden.keys())if(!object.parent)this.hidden.delete(object);
    this.look(player,seconds);
    for(const [object,state] of this.hidden) {
      if(this.due(state) && this.covers(object))state.seen=time;
      if(!this.ease(state,seconds)) {
        this.hidden.delete(object);
        continue;
      }
      this.restore.push({object,scale:object.scale.clone(),visible:object.visible});
      if(state.size<=0)object.visible=false;
      else object.scale.multiplyScalar(state.size);
    }
    this.stats.hidden=this.hidden.size;
    let tile=this.turn=(this.turn+1)%3;
    for(const grove of groves)this.thin(grove,seconds,++tile%3===0);
    this.allowance=0;
    // A unit in front of the usual camera, and less when a wall has pushed it close.
    return Math.min(1,.15*this.length);
  }

  /** `begin` for a still picture. What is in the way is gone at once, not bit by bit. */
  still(camera:THREE.Camera,player:THREE.Object3D,groves:readonly Grove[]) {
    let near=0;
    // Every object and tile has its turn, and what is found last still has time to shrink.
    for(let i=Math.ceil(this.objects.size/perFrame)+6;i>0;i--) {
      this.end();
      this.allowance=Infinity;
      near=this.begin(camera,player,this.time+.1,groves);
    }
    // A tile may not have been drawn yet, so all of its trees are to be uploaded.
    for(const mesh of this.trees.keys())mesh.instanceMatrix.clearUpdateRanges();
    return near;
  }

  end() {
    for(const {object,scale,visible} of this.restore) {
      object.scale.copy(scale);
      object.visible=visible;
    }
    this.restore.length=0;
  }

  /** Five points of the player, a little in front of it: the middle, and each side high
   * and low. No two are above each other, so a thin post does not count as cover. */
  private aim(camera:THREE.Camera,player:THREE.Object3D) {
    const {min,max}=this.body,{scale:s,position:at}=player;
    const low=min.y*s.y,high=(max.y-min.y)*s.y,half=Math.min(2,Math.max(max.x-min.x,max.z-min.z)/2*Math.max(s.x,s.z));
    eye.copy(camera.position);
    right.set(1,0,0).applyQuaternion(camera.quaternion);
    end.set(at.x,at.y+low+high*.55,at.z);
    this.length=eye.distanceTo(end);
    [[0,.55],[-.4,.85],[.4,.85],[.7,.3],[-.7,.3]].forEach(([side,up],i)=>{
      const point=this.points[i].set(at.x,at.y+low+high*up,at.z).addScaledVector(right,side*half);
      const far=point.distanceTo(eye);
      // Not what the player leans on, holds or picks up.
      point.lerp(eye,Math.min(1,(half+.25)/Math.max(.01,far)));
    });
    end.copy(this.points[0]);
    toEnd.subVectors(end,eye);
  }

  /** How far a ball stays from the line between the eye and the player. */
  private clear(x:number,y:number,z:number,radius:number) {
    const l=toEnd.lengthSq(),u=x-eye.x,v=y-eye.y,w=z-eye.z;
    const t=l>0 ? Math.max(0,Math.min(1,(u*toEnd.x+v*toEnd.y+w*toEnd.z)/l)) : 0;
    return (u-t*toEnd.x)**2+(v-t*toEnd.y)**2+(w-t*toEnd.z)**2>radius*radius;
  }

  private look(player:THREE.Object3D,seconds:number) {
    // Each has its turn once in a blink. Asking more often would cost more than it shows.
    for(let i=Math.min(perFrame,Math.ceil(this.objects.size*(seconds || .02)/round));i>0;i--) {
      let next=this.queue?.next();
      if(!next || next.done)next=(this.queue=this.objects.entries()).next();
      if(next.done)return;
      const [id,object]=next.value;
      if(!object.visible || object===player || this.hidden.has(object))continue;
      const {position:{x,y,z},scale}=object;
      const size=Math.max(Math.abs(scale.x),Math.abs(scale.y),Math.abs(scale.z));
      let shape=this.shapes.get(object);
      if(shape===undefined) {
        const node=this.nodeOf(id);
        // Built-in shapes are smaller than this, and most never come near the line.
        if(!node || this.allowance<=0 || !node.mesh && !node.model && this.clear(x,y,z,size*20))continue;
        this.shapes.set(object,shape=shapeOf(node,object) ?? false);
        this.allowance-=shape ? shape.cost : 4;
      }
      if(!shape)continue;
      // Get to know it before it is in the way.
      if(!shape.known && !this.clear(x,y,z,shape.radius*size+8))this.allowance=shape.learn(this.allowance);
      if(this.clear(x,y,z,shape.radius*size+.5) || !this.covers(object))continue;
      v.copy(player.position).y+=this.body.min.y*player.scale.y;
      if(shape.under(object.matrixWorld,v))continue;
      const node=this.nodeOf(id);
      this.hidden.set(object,{size:1,seen:this.time,least:node?.role==='pickup' || node?.interaction ? smallest : 0});
    }
  }

  private covers(object:THREE.Object3D) {
    const shape=this.shapes.get(object);
    if(!shape)return false;
    this.stats.tested++;
    object.updateWorldMatrix(true,false);
    return shape.stops(object.matrixWorld,this.points);
  }

  /** It stays away for a moment, so there is no need to ask in every frame. */
  private due(state:Hidden) { return this.time-state.seen>=linger/2 || this.time<state.seen; }

  /** Quickly away, and gently back a moment after the way is free. */
  private ease(state:Hidden,seconds:number) {
    const covers=this.time-state.seen<linger && this.time>=state.seen;
    state.size=covers ? Math.max(state.least,state.size-seconds/away) : Math.min(1,state.size+seconds/back);
    return covers || state.size<1;
  }

  /** The trees of a landscape are instances. One that is in the way shrinks into the ground. */
  private thin({mesh,size:side}:Grove,seconds:number,search:boolean) {
    const state=this.trees.get(mesh);
    const {instanceMatrix:attribute}=mesh,array=attribute.array as Float32Array;
    if(!state || state.version!==attribute.version) {
      // The tile was filled anew. Let that upload go through before changing parts of it.
      this.trees.set(mesh,{version:attribute.version,away:new Map()});
      return;
    }
    const {x,y,z}=mesh.position,{away}=state;
    if(Math.abs(x-eye.x-toEnd.x/2)>(side+Math.abs(toEnd.x))/2+2.6 || Math.abs(z-eye.z-toEnd.z/2)>(side+Math.abs(toEnd.z))/2+2.6)search=false;
    if(!away.size && !search)return;
    const shape=ofGeometry(mesh);
    if(!shape.known)this.allowance=shape.learn(this.allowance);
    const covers=(matrix:Float32Array,k:number)=>{
      local.fromArray(matrix,k);
      local.elements[12]+=x;local.elements[13]+=y;local.elements[14]+=z;
      this.stats.tested++;
      return shape.stops(local,this.points);
    };
    let changed=false;
    for(const [i,tree] of away) {
      if(this.due(tree) && covers(tree.matrix,0))tree.seen=this.time;
      const before=tree.size;
      if(!this.ease(tree,seconds))away.delete(i);
      if(tree.size===before)continue;
      // Never quite nothing, or the normals would have no direction.
      const scale=Math.max(.001,tree.size),k=16*i;
      for(let n=0;n<12;n++)array[k+n]=tree.matrix[n]*scale;
      attribute.addUpdateRange(k,16);
      changed=true;
    }
    if(search) {
      // Trees stand upright, so their distance on the ground settles nearly all of them.
      const long=Math.hypot(toEnd.x,toEnd.z) || 1,u=toEnd.x/long,v=toEnd.z/long;
      const ox=eye.x-x,oz=eye.z-z,reach=shape.radius*1.5+.5;
      for(let i=0,k=0;i<mesh.count;i++,k+=16) {
        const dx=array[k+12]-ox,dz=array[k+14]-oz,off=dx*v-dz*u;
        if(off>reach || off<-reach)continue;
        const along=dx*u+dz*v;
        if(along<-reach || along>long+reach || away.has(i))continue;
        if(!this.clear(x+array[k+12],y+array[k+13],z+array[k+14],shape.radius*array[k+5]+.5) && covers(array,k))
          away.set(i,{size:1,seen:this.time,least:0,matrix:array.slice(k,k+16)});
      }
    }
    this.stats.hidden+=away.size;
    if(changed) {
      attribute.needsUpdate=true;
      state.version=attribute.version;
    }
  }

  /** Give everything back, for a restart or another camera. */
  reset() {
    this.hidden.clear();
    this.time=0;
    this.allowance=atFirst;
    for(const [mesh,{version,away}] of this.trees)if(mesh.instanceMatrix.version===version && away.size) {
      const array=mesh.instanceMatrix.array as Float32Array;
      for(const [i,{matrix}] of away)array.set(matrix,16*i);
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.needsUpdate=true;
    }
    this.trees.clear();
  }
}
