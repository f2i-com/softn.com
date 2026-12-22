import type { Quaternion, Vector3 } from 'three';
import type { Body } from './physics-body';
import type { Turn } from './turn';

export const spatialTreeThreshold = 64;

export interface SpatialStats {
  mode: 'tree' | 'sweep';
  /** Registered rigid bodies, including hidden bodies retained for later use. */
  bodies: number;
  /** Internal nodes plus leaves, zero in sweep mode. */
  nodes: number;
  /** Broad candidates visited during the latest fixed tick's discrete passes. */
  pairChecks: number;
  /** Discrete candidates sent to exact shape tests. */
  pairs: number;
  /** Continuous collision candidates considered before exact casts. */
  sweepChecks: number;
  /** Candidates from rays, overlaps, wheels, buoyancy and soft body bounds. */
  queryChecks: number;
  /** Leaf boxes refitted since the start of the latest fixed tick. */
  refits: number;
  /** Full rebuilds since reset, including initial construction. */
  rebuilds: number;
}

export function spatialCounters(mode: SpatialStats['mode'], bodies: number): SpatialStats {
  return {mode,bodies,nodes:0,pairChecks:0,pairs:0,sweepChecks:0,queryChecks:0,refits:0,rebuilds:0};
}

type Axis = 'x'|'y'|'z';
const compareRank = (a: Body,b: Body) => a.spatialRank-b.spatialRank;
const compareOrder = (a: Body,b: Body) => a.spatialOrder-b.spatialOrder;
const compareX = (a:Body,b:Body) => (a.center.x-a.extent.x)-(b.center.x-b.extent.x);

// Extra room keeps small translations and changes in orientation inside
// the same leaf. Precise tests always use current, unpadded collider bounds.
function padding(half: number, moving: boolean) {
  return moving ? Math.max(.03,Math.min(1,half*.3)) : .005;
}

export class SpatialNode {
  parent?: SpatialNode;
  left?: SpatialNode;
  right?: SpatialNode;
  x0=0; x1=0; y0=0; y1=0; z0=0; z1=0;
  private readonly position?: Vector3;
  private readonly rotation?: Quaternion;
  private readonly offsetCenter?: Vector3;
  constructor(readonly body?: Body) {
    if (body && !body.moving) {
      this.position=body.object.position.clone();
      this.rotation=body.object.quaternion.clone();
      if (body.offset.lengthSq()) this.offsetCenter=body.center.clone();
    }
  }

  staticChanged(b:Body) {
    const obj=b.object, p=obj.position, s=this.position!, c=b.center, o=this.offsetCenter ?? s;
    const q=obj.quaternion as Turn, r=this.rotation as Turn, w=b.rotation as Turn;
    // Joint and point-velocity queries can also read an intermediate pose
    // while game code temporarily moves the Three.js object.
    // Written out: every still body asks this on every tick, and a call costs ZIPP more than the sums.
    if (s.x===p.x && s.y===p.y && s.z===p.z && o.x===c.x && o.y===c.y && o.z===c.z &&
        r._x===q._x && r._y===q._y && r._z===q._z && r._w===q._w &&
        w._x===q._x && w._y===q._y && w._z===q._z && w._w===q._w) return false;
    this.position!.copy(obj.position);
    this.rotation!.copy(obj.quaternion);
    b.readPose();
    this.offsetCenter?.copy(b.center);
    return true;
  }

  /** A conservative volume for the pose, or the entire path since the
   * previous pose. Arc length bounds off-center parts during rotation. */
  fit(swept: boolean, force=false) {
    const b = this.body!, p = b.center, e = b.extent;
    const prev = swept ? b.previous : p, arc = swept ? b.sweepArc : 0;
    const x0=Math.min(p.x,prev.x)-e.x-arc, x1=Math.max(p.x,prev.x)+e.x+arc;
    const y0=Math.min(p.y,prev.y)-e.y-arc, y1=Math.max(p.y,prev.y)+e.y+arc;
    const z0=Math.min(p.z,prev.z)-e.z-arc, z1=Math.max(p.z,prev.z)+e.z+arc;
    if (!force && x0>=this.x0 && x1<=this.x1 && y0>=this.y0 && y1<=this.y1 && z0>=this.z0 && z1<=this.z1) return false;
    const v = b.velocity, moving = b.moving;
    const dx=padding(e.x,moving), dy=padding(e.y,moving), dz=padding(e.z,moving);
    // Bias toward the next few ticks of travel, bounded so a burst of
    // speed cannot leave an enormous proxy behind once the body stops.
    this.x0=x0-dx+Math.max(-2,Math.min(0,v.x*.04));
    this.x1=x1+dx+Math.min(2,Math.max(0,v.x*.04));
    this.y0=y0-dy+Math.max(-2,Math.min(0,v.y*.04));
    this.y1=y1+dy+Math.min(2,Math.max(0,v.y*.04));
    this.z0=z0-dz+Math.max(-2,Math.min(0,v.z*.04));
    this.z1=z1+dz+Math.min(2,Math.max(0,v.z*.04));
    return true;
  }

  combine() {
    const a=this.left!, b=this.right!;
    const x0=Math.min(a.x0,b.x0), y0=Math.min(a.y0,b.y0), z0=Math.min(a.z0,b.z0);
    const x1=Math.max(a.x1,b.x1), y1=Math.max(a.y1,b.y1), z1=Math.max(a.z1,b.z1);
    if (x0===this.x0 && x1===this.x1 && y0===this.y0 && y1===this.y1 && z0===this.z0 && z1===this.z1) return false;
    this.x0=x0; this.x1=x1; this.y0=y0; this.y1=y1; this.z0=z0; this.z1=z1;
    return true;
  }
}

// Split centers along their longest dimension. A large floor or wall
// expands its ancestors, but it never occupies thousands of grid cells.
function* build(leaves: SpatialNode[], parent?: SpatialNode): Generator<void, SpatialNode | undefined> {
  if (!leaves.length) return;
  if (leaves.length===1) {
    leaves[0].parent=parent;
    return leaves[0];
  }
  let x0=Infinity, y0=Infinity, z0=Infinity, x1=-Infinity, y1=-Infinity, z1=-Infinity;
  for (const leaf of leaves) {
    const {x,y,z} = leaf.body!.center;
    x0=Math.min(x0,x); x1=Math.max(x1,x);
    y0=Math.min(y0,y); y1=Math.max(y1,y);
    z0=Math.min(z0,z); z1=Math.max(z1,z);
  }
  const longest = Math.max(x1-x0,y1-y0,z1-z0);
  const axis: Axis = longest===x1-x0 ? 'x' : longest===y1-y0 ? 'y' : 'z';
  leaves.sort((a,b)=>a.body!.center[axis]-b.body!.center[axis] || compareOrder(a.body!,b.body!));
  const middle = leaves.length>>1, root = new SpatialNode();
  root.parent=parent;
  // Yield between partitions during initial indexing. The two subtrees
  // are private until the parent bounds have been combined.
  if(leaves.length>=16)yield;
  root.left=yield* build(leaves.slice(0,middle),root);
  root.right=yield* build(leaves.slice(middle),root);
  root.combine();
  return root;
}

function rayIntersects(n:SpatialNode,o:Vector3,d:Vector3,limit:number) {
  let start=0, end=limit;
  if (d.x===0) {
    if (o.x<n.x0 || o.x>n.x1) return false;
  } else {
    const t=(n.x0-o.x)/d.x, u=(n.x1-o.x)/d.x;
    start=Math.max(start,Math.min(t,u)); end=Math.min(end,Math.max(t,u));
    if (start>end) return false;
  }
  if (d.y===0) {
    if (o.y<n.y0 || o.y>n.y1) return false;
  } else {
    const t=(n.y0-o.y)/d.y, u=(n.y1-o.y)/d.y;
    start=Math.max(start,Math.min(t,u)); end=Math.min(end,Math.max(t,u));
    if (start>end) return false;
  }
  if (d.z===0) return o.z>=n.z0 && o.z<=n.z1;
  const t=(n.z0-o.z)/d.z, u=(n.z1-o.z)/d.z;
  return Math.max(start,Math.min(t,u))<=Math.min(end,Math.max(t,u));
}

/** Separate balanced hierarchies for moving and static bounds. Traversals
 * share one work stack and one transient candidate list. Memory remains
 * linear even when every volume intersects every other volume. */
export class SpatialTree {
  private fixed?: SpatialNode;
  private moving?: SpatialNode;
  private readonly work:SpatialNode[]=[];
  private readonly hits:Body[]=[];
  private readonly movingOrder:Body[]=[];
  private readonly participants:Body[]=[];
  private readonly selected=new Set<Body>();
  readonly sparse:boolean;
  private fixedChanged=true;
  private changes=0;
  private ticks=0;

  static *prepare(bodies:Iterable<Body>,stats:SpatialStats,allowSparse=true) {
    const leaves:SpatialNode[]=[], fixedOrder:Body[]=[];
    for(const b of bodies) {
      b.spatialOrder=b.spatialRank=leaves.length;
      if(!b.moving)fixedOrder.push(b);
      leaves.push(b.spatialLeaf=new SpatialNode(b));
      if(leaves.length%32===0)yield;
    }
    const tree=new SpatialTree(leaves,stats,allowSparse,fixedOrder);
    yield* tree.rebuild();
    return tree;
  }

  private constructor(private readonly leaves:SpatialNode[],private readonly stats: SpatialStats,
    allowSparse:boolean,private readonly fixedOrder:Body[]) {
    // Sparse passes avoid walking a whole level per character. With many
    // movers a linear merge is cheaper than querying each one separately.
    this.sparse=allowSparse && this.fixedOrder.length>=32 &&
      (this.leaves.length-this.fixedOrder.length)*4<=this.leaves.length;
  }

  private *rebuild() {
    const fixed:SpatialNode[]=[], moving:SpatialNode[]=[];
    for (const leaf of this.leaves) {
      leaf.fit(false,true);
      (leaf.body!.moving ? moving : fixed).push(leaf);
      if((fixed.length+moving.length)%32===0)yield;
    }
    this.fixed=yield* build(fixed);
    this.moving=yield* build(moving);
    this.stats.nodes=this.leaves.length*2-Number(!!this.fixed)-Number(!!this.moving);
    this.stats.rebuilds++;
    this.ticks=this.changes=0;
  }

  beginTick() {
    // Rebalance after sustained movement or teleports, never per solver
    // pass. Between rebuilds the ancestors remain conservative via refits.
    if (++this.ticks>=120 && this.changes>=Math.max(8,this.leaves.length)) {
      // An active solver always sees a complete index for this tick.
      const work=this.rebuild();
      while(!work.next().done) { /* synchronous refit */ }
    }
  }

  refit(b: Body, swept=false) {
    const leaf = b.spatialLeaf!;
    if (!leaf.fit(swept)) return false;
    this.changes++;
    this.stats.refits++;
    let n=leaf.parent;
    while (n && n.combine()) n=n.parent;
    return true;
  }

  syncStatic(b:Body) {
    if (!b.spatialLeaf!.staticChanged(b)) return;
    this.fixedChanged=true;
    this.refit(b);
  }

  /** Public queries can follow direct Three.js transform edits between
   * ticks. Check visible poses before pruning, including previously hidden
   * or stationary objects. Vehicle casts use the already-synced tick poses. */
  syncObjects() {
    for (const leaf of this.leaves) {
      const b=leaf.body!, obj=b.object;
      if (!obj.visible) continue;
      if (!b.moving) { this.syncStatic(b); continue; }
      if (!b.rotation.equals(obj.quaternion) || b.offset.lengthSq() || !b.center.equals(obj.position)) b.readPose();
      this.refit(b);
    }
  }

  rank(bodies: Body[]) {
    for (let i=0;i<bodies.length;i++) {
      const b=bodies[i];
      b.spatialRank=i;
      if (b.moving) this.refit(b);
    }
  }

  /** Only a mover, or a static ordered BEFORE a mover it might touch,
   * can start a contact. Give fixed scenery durable ranks with enough
   * space between them to insert every mover. This also keeps the exact
   * sweep tie-break when two left edges become equal between passes. */
  private sparseOrder(movers:Body[],first:boolean,skin:number) {
    const {fixedOrder,participants,selected}=this;
    const stride=this.leaves.length+1;
    if (this.fixedChanged) {
      fixedOrder.sort((a,b)=>compareX(a,b) || compareOrder(a,b));
      for (let i=0;i<fixedOrder.length;i++) fixedOrder[i].spatialRank=(i+1)*stride;
      this.fixedChanged=false;
    }
    movers.sort(compareX);
    participants.length=0;
    selected.clear();
    for (let i=0;i<movers.length;i++) {
      const a=movers[i];
      this.refit(a);
      let lo=0,hi=fixedOrder.length;
      while (lo<hi) {
        const mid=(lo+hi)>>1,b=fixedOrder[mid];
        if ((compareX(a,b) || (first ? compareOrder(a,b) : compareRank(a,b)))<0) hi=mid;
        else lo=mid+1;
      }
      a.spatialRank=lo*stride+i+1;
      participants.push(a);
      const n=a.spatialLeaf!;
      const fixed=this.bounds(n.x0-skin,n.x1+skin,n.y0-skin,n.y1+skin,n.z0-skin,n.z1+skin,true,-1,undefined,true);
      for (const b of fixed) if (b.spatialRank<a.spatialRank && !selected.has(b)) {
        selected.add(b);
        participants.push(b);
      }
    }
    if (selected.size) participants.sort(compareRank);
    return participants;
  }

  /** If a correction sends a later mover out of its padded bounds, a
   * previously distant static could now precede it. Resume this pass in
   * the original rank order, without repeating any already-solved pairs. */
  fullOrder(bodies:Body[]) { return bodies.sort(compareRank); }

  /** Preserve the original stable sweep order for solver and event parity.
   * Static scenery can reuse its sorted sequence until a pose edit. */
  order(bodies: Body[],movers:Body[],first:boolean,skin:number) {
    if (this.sparse) return this.sparseOrder(movers,first,skin);
    const {fixedOrder,movingOrder}=this;
    if (fixedOrder.length*2 < this.leaves.length || fixedOrder.length>bodies.length*2) {
      bodies.sort(compareX);
      this.rank(bodies);
      return bodies;
    }
    if (this.fixedChanged) {
      fixedOrder.sort((a,b)=>compareX(a,b) || compareOrder(a,b));
      this.fixedChanged=false;
    }
    movingOrder.length=0;
    for (const b of bodies) if (b.moving) {
      movingOrder.push(b);
      this.refit(b);
    }
    movingOrder.sort(compareX);
    let i=0, j=0;
    for (let k=0;k<bodies.length;k++) {
      while (j<fixedOrder.length && !fixedOrder[j].object.visible) j++;
      const a=movingOrder[i], b=fixedOrder[j];
      const takeMover = !b || (a && (compareX(a,b) || (first ? compareOrder(a,b) : compareRank(a,b)))<0);
      const next=takeMover ? movingOrder[i++] : fixedOrder[j++];
      bodies[k]=next;
      next.spatialRank=k;
    }
    return bodies;
  }

  private bounds(x0:number,x1:number,y0:number,y1:number,z0:number,z1:number,
    includeFixed:boolean,after:number,skip?:Body,fixedOnly=false) {
    const {work,hits} = this;
    hits.length=0;
    if (includeFixed && this.fixed) work.push(this.fixed);
    if (!fixedOnly && this.moving) work.push(this.moving);
    while (work.length) {
      const n=work.pop()!;
      if (n.x1<x0 || n.x0>x1 || n.y1<y0 || n.y0>y1 || n.z1<z0 || n.z0>z1) continue;
      if (n.body) {
        const b=n.body;
        if (b!==skip && b.spatialRank>after && b.object.visible) hits.push(b);
      } else work.push(n.left!,n.right!);
    }
    return hits;
  }

  /** Include every possible neighbor while the body stays in its current
   * fat leaf. A position correction that escapes it triggers a fresh query. */
  contacts(b:Body,after:number,skin:number) {
    const n=b.spatialLeaf!;
    const hits=this.bounds(n.x0-skin,n.x1+skin,n.y0-skin,n.y1+skin,n.z0-skin,n.z1+skin,b.moving,after);
    if (hits.length>1) hits.sort(compareRank);
    return hits;
  }

  sweep(b:Body) {
    const n=b.spatialLeaf!;
    const hits=this.bounds(n.x0,n.x1,n.y0,n.y1,n.z0,n.z1,true,-1,b);
    if (hits.length>1) hits.sort(compareOrder);
    return hits;
  }

  region(x0:number,x1:number,y0:number,y1:number,z0:number,z1:number,byRank=false) {
    const hits=this.bounds(x0,x1,y0,y1,z0,z1,true,-1);
    if (hits.length>1) hits.sort(byRank ? compareRank : compareOrder);
    return hits;
  }

  ray(origin:Vector3,direction:Vector3,limit:number) {
    const {work,hits} = this;
    hits.length=0;
    if (this.fixed) work.push(this.fixed);
    if (this.moving) work.push(this.moving);
    while (work.length) {
      const n=work.pop()!;
      if (!rayIntersects(n,origin,direction,limit)) continue;
      if (n.body) {
        if (n.body.object.visible) hits.push(n.body);
      } else work.push(n.left!,n.right!);
    }
    if (hits.length>1) hits.sort(compareOrder);
    return hits;
  }
}
