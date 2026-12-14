import { Vector3 } from 'three';
import type { Body } from './physics-body';
import type { SpatialStats, SpatialTree } from './physics-spatial';
import type { Collider } from './physics-collider';
import type { Vec3 } from './project';
import { separatedBoxes } from './physics-sweep';

export interface FluidSettings {
  /** Mass displaced by one cubic world unit. Default 1. */
  density?:number;
  /** Linear and rotational drag per second at full immersion. */
  drag?:number;
  angularDrag?:number;
  /** World-space flow, in addition to the motion of the volume itself. */
  current?:Vec3;
}

export interface FluidState {
  fluid:string;
  /** Fraction of the body's total collider volume in the fluid. */
  fraction:number;
  volume:number;
  /** Center of buoyancy in world coordinates. */
  center:Vec3;
}

interface Region { volume:number; center:Vector3 }
interface Cut { axis:Vector3; limit:number }

// Intersect a box with one plane exactly. Each local coordinate contributes
// a uniform interval to the distance along the normal. Integrate the simplex
// below the cut, subtracting its translates beyond each upper bound. The
// first moments give the center of buoyancy even when the box is listing.
function boxSlice(part:Collider,cut:Cut):Region {
  const offset=new Vector3(), intervals:number[]=[], axes:Vector3[]=[];
  const width=part.span(cut.axis);
  let denominator=1;
  for(let i=0;i<3;i++) {
    const half=part.half.getComponent(i), n=part.axes[i].dot(cut.axis);
    const d=2*half*Math.abs(n);
    if(d<1e-5*width) continue;
    intervals.push(d);
    axes.push(part.axes[i].clone().multiplyScalar(n<0 ? -half : half));
    denominator*=d*intervals.length;
  }
  // Integrating the smaller side avoids cancellation near full immersion.
  const k=intervals.length, moments=intervals.map(()=>0);
  const depth=width-Math.abs(cut.limit);
  let sum=0;
  for(let mask=0;mask<(1<<k);mask++) {
    let h=depth, sign=1;
    for(let i=0;i<k;i++) if(mask & (1<<i)) { h-=intervals[i];sign=-sign; }
    if(h<=0) continue;
    const weight=sign*h**k/denominator;
    sum+=weight;
    for(let i=0;i<k;i++) {
      moments[i]+=weight*((mask & (1<<i) ? 1 : 0)+h/(intervals[i]*(k+1)));
    }
  }
  const fraction=Math.min(1,Math.max(0,cut.limit>0 ? 1-sum : sum));
  for(let i=0;i<k;i++) offset.addScaledVector(axes[i],
    Math.max(-1,Math.min(1,(2*moments[i]-sum)/Math.max(fraction,1e-14))));
  return {volume:fraction*part.volume,center:offset.add(part.center)};
}

// A box crossing the edge of a pool can straddle several clipping planes.
// Keep the clipped faces, close each cut with a new face, and sum unsigned
// tetrahedra from a common interior point to get volume and first moment.
function clippedBox(part:Collider,cuts:Cut[]):Region {
  const points=Array.from({length:8},(_,mask)=>{
    const p=new Vector3();
    for(let i=0;i<3;i++) p.addScaledVector(part.axes[i],part.half.getComponent(i)*(mask & (1<<i) ? 1 : -1));
    return p;
  });
  let faces=[[0,1,3,2],[4,5,7,6],[0,1,5,4],[2,3,7,6],[0,2,6,4],[1,3,7,5]].map(f=>f.map(i=>points[i]));
  for(const {axis,limit} of cuts) {
    const cap:Vector3[]=[], next:Vector3[][]=[];
    for(const face of faces) {
      const polygon:Vector3[]=[];
      let a=face[face.length-1], da=a.dot(axis)-limit;
      for(const b of face) {
        const db=b.dot(axis)-limit;
        if((da>0)!==(db>0)) {
          const p=a.clone().lerp(b,da/(da-db));
          polygon.push(p);
          if(!cap.some(q=>q.distanceToSquared(p)<1e-18)) cap.push(p);
        }
        if(db<=0) polygon.push(b);
        a=b;da=db;
      }
      if(polygon.length>=3) next.push(polygon);
    }
    if(cap.length>=3) {
      const c=cap.reduce((sum,p)=>sum.add(p),new Vector3()).divideScalar(cap.length);
      const x=cap[0].clone().sub(c).normalize(),y=axis.clone().cross(x);
      const angle=(p:Vector3)=>Math.atan2(p.dot(y)-c.dot(y),p.dot(x)-c.dot(x));
      next.push(cap.sort((a,b)=>angle(a)-angle(b)));
    }
    faces=next;
  }
  const origin=new Vector3(),center=new Vector3();
  let count=0,volume=0;
  for(const face of faces) for(const p of face) {origin.add(p);count++;}
  if(!count) return {volume,center};
  origin.divideScalar(count);
  for(const face of faces) for(let i=2;i<face.length;i++) {
    const a=face[0],b=face[i-1],c=face[i];
    const v=Math.abs(a.clone().sub(origin).dot(b.clone().sub(origin).cross(c.clone().sub(origin))))/6;
    center.addScaledVector(a.clone().add(b).add(c).add(origin),v*.25);
    volume+=v;
  }
  if(volume) center.divideScalar(volume);
  return {volume,center:center.add(part.center)};
}

// Integrate columns clipped against every active wall. Used for capsules
// and spheres at the edge of a finite pool. Use equal-area rings. Normalize
// against their sampled length to conserve full displacement.
function columns(part:Collider,cuts:Cut[]):Region {
  const up=part.axes[1], u=part.axes[2], v=part.axes[0];
  const slopes=cuts.map(c=>up.dot(c.axis));
  const center=new Vector3(), point=new Vector3();
  let length=0, total=0;
  function column(x:number,y:number,h:number) {
    total+=2*h;
    point.copy(u).multiplyScalar(x).addScaledVector(v,y);
    let lo=-h,hi=h;
    for(let i=0;i<cuts.length;i++) {
      const d=cuts[i].limit-point.dot(cuts[i].axis), slope=slopes[i];
      if(slope>1e-9) hi=Math.min(hi,d/slope);
      else if(slope< -1e-9) lo=Math.max(lo,d/slope);
      else if(d<0) return;
      if(lo>=hi) return;
    }
    center.addScaledVector(point.addScaledVector(up,(hi+lo)*.5),hi-lo);
    length+=hi-lo;
  }
  for(let ring=0;ring<4;ring++) {
    const q=(ring+.5)/4,r=part.radius*Math.sqrt(q);
    const half=part.capsule+part.radius*Math.sqrt(1-q);
    for(let j=0;j<8;j++) {
      const angle=(j+ring*.5)*Math.PI/4;
      column(r*Math.cos(angle),r*Math.sin(angle),half);
    }
  }
  if(length) center.divideScalar(length);
  return {volume:part.volume*length/total,center:center.add(part.center)};
}

export function displaced(part:Collider,tank:Collider):Region|undefined {
  const relative=part.center.clone().sub(tank.center), cuts:Cut[]=[];
  for(let i=0;i<3;i++) {
    const axis=tank.axes[i], half=tank.half.getComponent(i), span=part.span(axis), d=relative.dot(axis);
    if(Math.abs(d)>=half+span) return;
    if(half-d<span) cuts.push({axis,limit:half-d});
    if(half+d<span) cuts.push({axis:axis.clone().negate(),limit:half+d});
  }
  if(!cuts.length) return {volume:part.volume,center:part.center.clone()};
  if(!part.radius && cuts.length>1) return clippedBox(part,cuts);
  if(cuts.length>1 || part.capsule) return columns(part,cuts);
  const cut=cuts[0];
  if(!part.radius) return boxSlice(part,cut);
  // Analytic volume and first moment of a spherical cap.
  const r=part.radius, h=cut.limit+r;
  const distance=3*(2*r-h)**2/(4*(3*r-h));
  return {volume:Math.PI*h*h*(r-h/3),center:part.center.clone().addScaledVector(cut.axis,-distance)};
}

export class FluidWorld {
  private readonly flows=new Map<string,Vector3>();
  private readonly wet=new Map<string,FluidState>();
  constructor(private readonly tanks:Body[]) {}
  dispose() {
    this.tanks.length=0;
    this.reset();
  }
  reset() {
    this.wet.clear();
    this.flows.clear();
    for(const tank of this.tanks) this.flows.set(tank.node.id,new Vector3(...tank.node.body!.fluid!.current ?? [0,0,0] as const));
  }
  setCurrent(id:string,value:Vec3) {
    const current=this.flows.get(id);
    if(!current) return false;
    current.fromArray(value);
    return true;
  }
  state(id:string):FluidState|undefined {
    const state=this.wet.get(id);
    return state && {...state,center:[...state.center]};
  }
  step(bodies:Body[],gravity:number,dt:number,wake:(body:Body)=>void,stats:SpatialStats,tree?:SpatialTree) {
    if(!this.tanks.length) return;
    this.wet.clear();
    // A short list wins for one pool. Tile fields can use the same index
    // as collisions, including moving volumes before velocity integration.
    const index=this.tanks.length>8 ? tree : undefined;
    if(index) for(const tank of this.tanks) if(tank.moving && tank.object.visible) index.refit(tank);
    for(const body of bodies) {
      if(!body.inverseMass || body.sensor) continue;
      let volume=0, total=0;
      const center=new Vector3();
      const pools:{tank:Body;volume:number;moment:Vector3}[]=[];
      const p=body.center, e=body.extent;
      const candidates=index?.region(p.x-e.x,p.x+e.x,p.y-e.y,p.y+e.y,p.z-e.z,p.z+e.z) ?? this.tanks;
      stats.queryChecks+=candidates.length;
      for(const tank of candidates) {
        if(!tank.node.body?.fluid || !tank.object.visible || !body.canContact(tank)) continue;
        const a=tank.center,b=body.center,h=tank.extent,k=body.extent;
        if(Math.abs(a.x-b.x)>h.x+k.x || Math.abs(a.y-b.y)>h.y+k.y || Math.abs(a.z-b.z)>h.z+k.z) continue;
        const moment=new Vector3();
        let immersed=0, capacity=0;
        for(const part of body.parts) {
          const region=displaced(part,tank.parts[0]);
          if(region) { immersed+=region.volume;moment.addScaledVector(region.center,region.volume); }
          capacity+=part.volume;
        }
        if(immersed>0) { pools.push({tank,volume:immersed,moment});total=capacity; }
      }
      if(!pools.length) continue;
      // Adjacent water tiles share displacement at seams. For overlapping
      // tanks prefer the largest contribution, avoiding doubled lift.
      pools.sort((a,b)=>b.volume-a.volume);
      const selected=pools[0].tank;
      const used:Collider[]=[];
      let displacedMass=0;
      for(const pool of pools) {
        const box=pool.tank.parts[0];
        if(used.some(a=>{
          const offset=box.center.clone().sub(a.center);
          return !separatedBoxes(a,box,n=>Math.abs(offset.dot(n))>=a.span(n)+box.span(n)-1e-8);
        })) continue;
        used.push(box);
        center.add(pool.moment);
        volume+=pool.volume;
        displacedMass+=pool.volume*(pool.tank.node.body!.fluid!.density ?? 1);
      }
      center.divideScalar(volume);
      const settings=selected.node.body!.fluid!,fraction=Math.min(1,volume/total);
      const id=selected.node.id;
      this.wet.set(body.node.id,{fluid:id,volume,fraction,center:center.toArray()});
      wake(body);
      const arm=center.clone().sub(body.center);
      const lift=Math.min(displacedMass*gravity,200/body.inverseMass);
      if(lift) body.impulse(new Vector3(0,lift*dt,0),arm);
      // Match the fluid velocity at the immersed center. Use the point's
      // effective mass so off-centre drag cannot reverse it in one step.
      const relative=selected.spin.clone().cross(center.sub(selected.center)).add(selected.velocity)
        .add(this.flows.get(id)!).sub(body.velocity).sub(body.spin.clone().cross(arm));
      const speed=relative.length();
      if(speed>1e-8) {
        const axis=relative.divideScalar(speed);
        const torque=arm.clone().cross(axis);
        const inverse=body.linearMass(axis)+torque.dot(body.inertia(torque));
        const gain=1-Math.exp(-(settings.drag ?? 3)*fraction*dt);
        body.impulse(axis.multiplyScalar(speed*gain/Math.max(inverse,.1*body.inverseMass)),arm);
      }
      if(body.inverseInertia.x) body.spin.lerp(selected.spin,1-Math.exp(-(settings.angularDrag ?? 3)*fraction*dt))
        .multiply(body.angularFactor);
    }
  }
}
