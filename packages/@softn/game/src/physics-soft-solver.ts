import { Box3, Matrix4, Mesh, Quaternion, Sphere, Vector3, type Object3D } from 'three';
import type { GameNode, GameProject, PolygonMesh, Vec3 } from './project';
import type { Body } from './physics-body';
import type { RestingBodies } from './physics-rest';
import type { SpatialStats, SpatialTree } from './physics-spatial';
import { clamp, type Collider } from './physics-collider';
import { closedSoftMesh, ropeSides, softParticleCount, type SoftBodySettings, type SoftBodyState } from './physics-soft';
import { sampleTerrainHeight } from './terrain';
import { landscapeField, type LandscapeField } from './terrain-field';
import { triangulate } from './modeling';

interface Particle {
  position: Vector3;
  bind: Vector3;
  previous: Vector3;
  velocity: Vector3;
  gradient: Vector3;
  anchor?: { point: Vector3; target?: Object3D };
}

interface Candidate {
  a: Particle;
  b: Particle;
  first: SoftBody;
  second: SoftBody;
  radius: number;
}

interface Link {
  a: Particle;
  b: Particle;
  rest: number;
  strength: number;
}

function* constraints(mesh: PolygonMesh, points: Particle[], settings: SoftBodySettings, packed?:number[]) {
  const links: Link[] = [];
  const seen = new Set<number>();
  const adjacent = points.map(() => [] as number[]);
  const stretch = settings.stiffness ?? .93, bend = settings.bend ?? .08;
  const connect = (i: number, j: number, strength: number, edge = false) => {
    const key = Math.min(i,j) * points.length + Math.max(i,j);
    if (seen.has(key)) return;
    seen.add(key);
    const a = points[i], b = points[j];
    if (strength) {
      const rest=a.position.distanceTo(b.position);
      links.push({a,b,rest,strength});
      // The WebGPU solver needs indices. Keep them while available so
      // switching to the device never rebuilds the whole link graph.
      if(packed && links.length<=8192)packed.push(i,j,rest,strength);
    }
    if (edge) { adjacent[i].push(j); adjacent[j].push(i); }
  };
  if (settings.mode === 'rope') {
    for (let i = 1; i < points.length; i++) {
      connect(i-1,i,stretch);
      if (i > 1) connect(i-2,i,bend);
      if(i%64===0)yield;
    }
    return links;
  }
  let count=0;
  for (const f of mesh.faces) {
    for (let i = 0; i < f.length; i++) connect(f[i], f[(i+1)%f.length], stretch, true);
    if((count+=f.length)>=128) {count=0;yield;}
  }
  // Brace quads symmetrically. For larger polygons use triangulation to
  // avoid stretching across concave cutouts or building a quadratic graph.
  for (const f of mesh.faces) {
    if (f.length === 4) {
      connect(f[0],f[2],stretch*.75);
      connect(f[1],f[3],stretch*.75);
    } else if (f.length > 4) {
      for (const [i,j,k] of triangulate(mesh.vertices,f)) {
        connect(i,j,stretch*.75); connect(j,k,stretch*.75); connect(k,i,stretch*.75);
      }
    }
    if((count+=f.length)>=256) {count=0;yield;}
  }
  // Resist folding across two edges. Limit high-valence fans at poles.
  if (bend) for(const [i,neighbors] of adjacent.entries()) {
    if(i && i%32===0)yield;
    if (neighbors.length > 16) continue;
    const directions = neighbors.map(j => points[j].position.clone().sub(points[i].position).normalize());
    for (let a = 1; a < neighbors.length; a++) for (let b = 0; b < a; b++) {
      if (directions[a].dot(directions[b]) < -.4) connect(neighbors[a],neighbors[b],bend);
    }
  }
  return links;
}

/** Outward correction for a particle sphere, including centers inside a box. */
function separation(position: Vector3, radius: number, part: Collider, normal: Vector3) {
  normal.subVectors(position,part.center);
  const ext = part.extent;
  if (Math.abs(normal.x)>ext.x+radius || Math.abs(normal.y)>ext.y+radius || Math.abs(normal.z)>ext.z+radius) return 0;
  const [x,y,z] = part.axes;
  if (part.radius) {
    radius += part.radius;
    if (part.capsule) normal.addScaledVector(y,-clamp(normal.dot(y),part.capsule));
  } else {
    const h = part.half, a = normal.dot(x), b = normal.dot(y), c = normal.dot(z);
    const dx = h.x-Math.abs(a), dy = h.y-Math.abs(b), dz = h.z-Math.abs(c);
    if (dx>=0 && dy>=0 && dz>=0) {
      const d = Math.min(dx,dy,dz);
      normal.copy(d===dx ? x : d===dy ? y : z).multiplyScalar((d===dx ? a : d===dy ? b : c) < 0 ? -1 : 1);
      return radius+d;
    }
    normal.addScaledVector(x,-clamp(a,h.x)).addScaledVector(y,-clamp(b,h.y)).addScaledVector(z,-clamp(c,h.z));
  }
  const length = normal.length();
  if (length < 1e-9) normal.copy(x);
  else normal.divideScalar(length);
  return radius-length;
}

function centroid(points: Particle[], key: 'position' | 'velocity') {
  const v = new Vector3();
  for (const p of points) v.add(p[key]);
  return v.divideScalar(points.length);
}

/** World-space position-based dynamics. Only the render buffers are changed,
 * never the project mesh or the transform used as the pin reference frame. */
export class SoftBody {
  private readonly id: string;
  private readonly inverseMass: number;
  private readonly reactions = new Map<string,{impulse:Vector3;angular:Vector3;normalImpulse:number}>();
  private readonly radius: number;
  private readonly passes: number;
  private nearby: Body[] = [];
  private readonly settings: SoftBodySettings;
  private readonly mesh: PolygonMesh;
  private readonly rest: Vector3[]=[];
  private readonly triangles: number[]=[];
  private readonly renderSlots: number[];
  private readonly local: Vector3[]=[];
  private readonly normals: Vector3[]=[];
  private readonly tubeOffsets: Vector3[]=[];
  private readonly rings: Vector3[]=[];
  private readonly points: Particle[]=[];
  private readonly terrain: GameNode[];
  private readonly landscape?:LandscapeField;
  private readonly contacts = new Set<string | null>();
  private readonly wind = new Vector3();
  private readonly bounds = new Box3();
  private readonly delta = new Vector3();
  private readonly normal = new Vector3();
  private readonly v = new Vector3();
  private readonly u = new Vector3();
  private readonly w = new Vector3();
  private readonly closed: boolean;
  private pressure = 1;
  private initialVolume = 0;
  private links: Link[] = [];
  private packedLinks?:number[];
  private constraintBind?: { pose: Matrix4; settings: SoftBodySettings };
  private gpuLayout=false;
  private dirty = false;
  private gpu?: { colliders:Body[]; tick:number; pinned:Set<number>; impulses:Map<number,Vector3> };

  constructor(private readonly project: GameProject, private readonly objects: Map<string,Object3D>,
    private readonly object: Object3D, node: GameNode) {
    this.settings = node.softBody!;
    this.id = node.id;
    this.radius = this.settings.radius ?? .035;
    this.passes = this.settings.iterations ?? 5;
    this.mesh = node.mesh!;
    const geometry = object instanceof Mesh ? object.geometry : undefined;
    const slots: number[] | undefined = geometry?.userData.softVertices;
    this.renderSlots = slots ?? this.triangles;
    this.inverseMass = softParticleCount(this.mesh,this.settings.mode) / (this.settings.mass ?? 1);
    this.closed = this.settings.mode === 'surface' && closedSoftMesh(this.mesh);
    this.terrain = project.nodes.filter(n => n.terrain);
    if(project.landscape) this.landscape=landscapeField(project.landscape);
    // The native renderer can retain a bounding sphere from a previous frame.
    this.object.frustumCulled = false;
  }

  /** Build topology once, in strips. Reset reuses the particle storage. */
  private *topology() {
    const {vertices,faces}=this.mesh;
    const stride=this.settings.mode==='rope' ? ropeSides : 1;
    for(let i=0;i<vertices.length;i+=stride) {
      const point=new Vector3(...vertices[i]);
      if(stride>1) {
        for(let j=1;j<stride;j++)point.add(new Vector3(...vertices[i+j]));
        point.divideScalar(stride);
        for(let j=0;j<stride;j++) {
          this.tubeOffsets.push(new Vector3(...vertices[i+j]).sub(point));
          this.rings.push(new Vector3());
        }
      }
      for(let j=0;j<stride;j++)this.normals.push(new Vector3());
      this.rest.push(point);
      this.local.push(new Vector3());
      this.points.push({
        position:new Vector3(),bind:new Vector3(),previous:new Vector3(),velocity:new Vector3(),gradient:new Vector3(),
      });
      if(this.points.length%32===0)yield;
    }
    const geometry=this.object instanceof Mesh ? this.object.geometry : undefined;
    if(this.renderSlots!==this.triangles && geometry?.index) {
      const indices=geometry.index.array;
      for(let i=0;i<indices.length;i++) {
        this.triangles.push(this.renderSlots[indices[i]]);
        if(i%512===511)yield;
      }
    } else {
      for(const [i,face] of faces.entries()) {
        for(const [a,b,c] of triangulate(vertices,face))this.triangles.push(a,b,c);
        if(i%32===31)yield;
      }
    }
    const s=this.settings;
    if(!s.gpu || s.mode!=='cloth' || s.twoWay || s.softCollision || s.selfCollision ||
       this.landscape || this.terrain.length || this.triangles.length>12288 ||
       this.renderSlots.length>4096 || !(this.object instanceof Mesh))return;
    // Split UV seams can revisit high-valence vertices. Bound the device
    // normal pass by the number of incident triangles, once per topology.
    const degree=new Uint16Array(this.points.length);
    for(let i=0;i<this.triangles.length;i++) {
      degree[this.triangles[i]]++;
      if(i%1024===1023)yield;
    }
    let work=0;
    for(let i=0;i<this.renderSlots.length;i++) {
      if((work+=degree[this.renderSlots[i]])>65536)return;
      if(i%1024===1023)yield;
    }
    this.gpuLayout=true;
  }

  /** Drop the host's simulation without doing a device-loss fallback upload. */
  releaseGPU() {
    this.gpu=undefined;
    delete this.object.userData.softnCloth;
  }

  *reset() {
    if(!this.points.length)yield* this.topology();
    this.releaseGPU();
    this.reactions.clear();
    this.wind.fromArray(this.settings.wind ?? [0,0,0]);
    this.pressure = this.settings.pressure ?? 1;
    this.contacts.clear();
    this.object.updateWorldMatrix(true,false);
    const pose=this.object.matrixWorld.clone();
    for(const [i,p] of this.points.entries()) {
      p.position.copy(this.rest[i]).applyMatrix4(pose);
      p.bind.copy(p.position);
      p.velocity.set(0,0,0);
      p.anchor = undefined;
      if(i%128===127)yield;
    }
    // Links point at the persistent particles. Only the bind transform and
    // material affect their rest lengths, bend adjacency and strengths.
    const previous=this.constraintBind;
    const {mode,stiffness,bend}=this.settings;
    if(!previous || !previous.pose.equals(pose) || previous.settings.mode!==mode ||
       previous.settings.stiffness!==stiffness || previous.settings.bend!==bend) {
      const settings={mode,stiffness,bend};
      this.packedLinks=this.gpuLayout ? [] : undefined;
      this.links=yield* constraints(this.mesh,this.points,settings,this.packedLinks);
      if(this.links.length>8192)this.packedLinks=undefined;
      if(this.closed)this.initialVolume=this.volume(false);
      this.constraintBind={pose,settings};
    }
    let count=0;
    for (const pin of this.settings.pins ?? []) {
      const target = pin.target ? this.objects.get(pin.target)! : this.object;
      const particle = this.points[pin.index];
      const point = pin.offset ? new Vector3(...pin.offset) : target.worldToLocal(particle.position.clone());
      particle.anchor = {target,point};
      target.localToWorld(particle.position.copy(point));
      if(++count%32===0)yield;
    }
    if(this.object instanceof Mesh)yield* this.writeMesh(this.object,true);
  }

  /** One immutable mesh description crosses the VM per restart. Subsequent
   * frames carry only controls and a cumulative 120 Hz tick counter. */
  compute(enabled:boolean,bodies:Iterable<Body>) {
    const s=this.settings;
    if(!enabled) {
      if(this.gpu) {
        this.releaseGPU();
        this.dirty=true;
        this.sync();
      }
      return false;
    }
    if(!this.packedLinks || !s.gpu || s.twoWay || s.softCollision || s.selfCollision)return false;
    const colliders:Body[]=[];
    let parts=0;
    for(const b of bodies) if(!b.sensor && (b.layerBit & (s.mask ?? 255))) {
      if((parts+=b.parts.length)>8)return false;
      colliders.push(b);
    }
    const pinned=new Set<number>();
    const points:number[]=[];
    this.points.forEach((p,i)=>{
      if(p.anchor)pinned.add(i);
      p.position.toArray(points,3*i);
    });
    this.gpu={colliders,tick:0,pinned,impulses:new Map()};
    this.object.userData.softnCloth={topology:{
      points,links:this.packedLinks,
      triangles:this.triangles,slots:this.renderSlots,
    }};
    this.publish();
    return true;
  }

  private publish() {
    const {colliders,tick,pinned,impulses}=this.gpu!;
    const solids:number[]=[], pins:number[]=[], kicks:number[]=[];
    for(const i of pinned) {
      const {target,point}=this.points[i].anchor!;
      this.v.copy(point);
      target?.localToWorld(this.v);
      pins.push(i,this.v.x,this.v.y,this.v.z);
    }
    for(const [i,v] of impulses)kicks.push(i,v.x,v.y,v.z);
    impulses.clear();
    for(const b of colliders) if(b.object.visible)for(const c of b.parts) {
      solids.push(...c.center.toArray(),c.radius,...c.half.toArray(),c.capsule);
      for(const axis of c.axes)solids.push(...axis.toArray(),b.friction);
    }
    const {physics}=this.project;
    this.object.updateWorldMatrix(true,false);
    const inverse=new Matrix4().copy(this.object.matrixWorld).invert();
    const gravity=(physics?.gravity ?? 12)*(this.settings.gravityScale ?? 1);
    this.object.userData.softnCloth.frame={tick,pins,kicks,solids,passes:this.passes,
      params:[...inverse.elements,this.wind.x,this.wind.y-gravity,this.wind.z,this.settings.damping ?? 1,
        physics?.floor===null ? -1e9 : physics?.floor ?? 0,this.radius,this.settings.friction ?? .5,0]};
    this.dirty=false;
  }

  point(i: number) { return !this.gpu && Number.isInteger(i) ? this.points[i]?.position.toArray() : undefined; }

  state(): SoftBodyState | undefined {
    if(this.gpu)return;
    return { center:centroid(this.points,'position').toArray(), velocity:centroid(this.points,'velocity').toArray(),
      particles:this.points.length, pinned:this.points.flatMap((p,i) => p.anchor ? [i] : []),
      contacts:[...this.contacts], volume:this.closed ? Math.abs(this.volume(false)) : undefined,
      reactions:Array.from(this.reactions,([body,r])=>({
        body,impulse:r.impulse.toArray(),angularImpulse:r.angular.toArray(),normalImpulse:r.normalImpulse,
      })) };
  }

  setPin(i: number, position: Vec3 | null) {
    const p = this.points[i];
    if (!p || !Number.isInteger(i)) return false;
    p.anchor = position ? {point:new Vector3(...position)} : undefined;
    if(position)this.gpu?.pinned.add(i);
    else this.gpu?.pinned.delete(i);
    p.velocity.set(0,0,0);
    return true;
  }

  setWind(value: Vec3) { this.wind.fromArray(value); return true; }

  setPressure(value: number) {
    if (!this.closed || !(value >= .1 && value <= 3)) return false;
    this.pressure = value;
    return true;
  }

  impulse(value: Vec3, index?: number) {
    const point = index === undefined ? undefined : this.points[index];
    if (index !== undefined && (!Number.isInteger(index) || !point || point.anchor)) return false;
    this.delta.fromArray(value);
    if(this.gpu) {
      if(this.gpu.pinned.size===this.points.length)return false;
      const i=index ?? -1;
      this.gpu.impulses.set(i,(this.gpu.impulses.get(i) ?? new Vector3()).add(this.delta));
      return true;
    }
    let applied = false;
    for (const p of this.points) {
      if (!p.anchor && (!point || point === p)) {
        p.velocity.add(this.delta);
        applied = true;
      }
    }
    return applied;
  }

  // Signed tetrahedra about a nearby origin for stable results far from 0.
  private volume(project: boolean) {
    const {points,triangles} = this;
    const origin = points[0].position;
    let sixV = 0;
    if (project) for (const p of points) p.gradient.set(0,0,0);
    for (let i = 0; i < triangles.length; i += 3) {
      const a = points[triangles[i]], b = points[triangles[i+1]], c = points[triangles[i+2]];
      // Evaluate the scalar triple product and its three gradients together.
      const ax=a.position.x-origin.x, ay=a.position.y-origin.y, az=a.position.z-origin.z;
      const bx=b.position.x-origin.x, by=b.position.y-origin.y, bz=b.position.z-origin.z;
      const cx=c.position.x-origin.x, cy=c.position.y-origin.y, cz=c.position.z-origin.z;
      const x=by*cz-bz*cy, y=bz*cx-bx*cz, z=bx*cy-by*cx;
      sixV += ax*x+ay*y+az*z;
      if (project) {
        const ga=a.gradient, gb=b.gradient, gc=c.gradient;
        ga.x+=x; ga.y+=y; ga.z+=z;
        gb.x+=cy*az-cz*ay; gb.y+=cz*ax-cx*az; gb.z+=cx*ay-cy*ax;
        gc.x+=ay*bz-az*by; gc.y+=az*bx-ax*bz; gc.z+=ax*by-ay*bx;
      }
    }
    if (project) {
      let norm = 0;
      for (const p of points) if (!p.anchor) norm += p.gradient.lengthSq();
      if (norm > 1e-18) {
        const factor = (6*this.initialVolume*this.pressure-sixV)*(this.settings.volume ?? .7)/norm;
        for (const p of points) if (!p.anchor) p.position.addScaledVector(p.gradient,factor);
      }
    }
    return sixV / 6;
  }

  private push(p: Particle, depth: number, dt: number, body?: Body) {
    const {normal,v,u} = this;
    p.position.addScaledVector(normal,depth);
    // Limit tangential correction by penetration so that sliding decelerates
    // at finite friction, including on moving belts and spinning platforms.
    v.subVectors(p.position,p.previous);
    if (body) {
      u.subVectors(p.position,body.center).cross(body.contactSpin).sub(body.contactVelocity);
      v.addScaledVector(u,dt);
    }
    v.addScaledVector(normal,-normal.dot(v));
    const friction = Math.sqrt((this.settings.friction ?? .5)*(body?.friction ?? .5));
    p.position.addScaledVector(v,-Math.min(1,friction*depth/(v.length() || 1)));
  }

  /** Resolve velocity separately from projection. A deeply overlapping
   * starting pose should not launch a rigid body, and solving the same point
   * again must see the velocity changes from previous passes. */
  private transfer(p: Particle, depth: number, dt: number, b: Body, rest: RestingBodies) {
    const {normal,v,u,w,delta} = this;
    const inverseMass = p.anchor ? 0 : this.inverseMass;
    const arm = u.subVectors(p.position,b.center).addScaledVector(normal,depth-this.radius);
    const velocity = v.subVectors(p.position,p.previous).divideScalar(dt);
    const relative = w.copy(arm).cross(b.contactSpin).sub(b.contactVelocity).add(velocity);
    const speed = -normal.dot(relative);
    const lever = delta.crossVectors(arm,normal);
    const spin = b.inertia(lever);
    const k = inverseMass+b.linearMass(normal)+lever.dot(spin);
    if (!p.anchor) p.position.addScaledVector(normal,depth);
    if (speed>1e-9) {
      const normalImpulse = k > 1e-10 ? speed*(speed>.75 ? 1+b.bounce : 1)/k : 0;
      const sleeping = rest.sleeping(b);
      // Let a settled blanket rest on an already sleeping stack. A new
      // impact or a load exceeding the sleep tolerances wakes the island.
      if (sleeping && speed<.25 && normalImpulse*b.inverseMass<.025 && normalImpulse*spin.length()<.04) {
        if (!p.anchor) velocity.addScaledVector(normal,speed);
      } else if (normalImpulse>0) {
        if (sleeping) rest.wake(b);
        const impulse = new Vector3().copy(normal).multiplyScalar(-normalImpulse);
        b.impulse(impulse,arm);
        velocity.addScaledVector(impulse,-inverseMass);
        const friction = Math.sqrt((this.settings.friction ?? .5)*b.friction);
        if (friction>0) {
          relative.copy(arm).cross(b.contactSpin).sub(b.contactVelocity).add(velocity);
          relative.addScaledVector(normal,-relative.dot(normal));
          const slip = relative.length();
          if (slip>1e-9) {
            const tangent = relative.divideScalar(slip);
            lever.crossVectors(arm,tangent);
            const kt = inverseMass+b.linearMass(tangent)+lever.dot(b.inertia(lever,spin));
            if (kt>1e-10) {
              tangent.multiplyScalar(Math.min(friction*normalImpulse,slip/kt));
              b.impulse(tangent,arm);
              velocity.addScaledVector(tangent,-inverseMass);
              impulse.add(tangent);
            }
          }
        }
        let reaction = this.reactions.get(b.node.id);
        if (!reaction) {
          reaction = {impulse:new Vector3(),angular:new Vector3(),normalImpulse:0};
          this.reactions.set(b.node.id,reaction);
        }
        reaction.impulse.add(impulse);
        reaction.angular.add(lever.crossVectors(arm,impulse));
        reaction.normalImpulse += normalImpulse;
      }
    }
    if (!p.anchor) p.previous.copy(p.position).addScaledVector(velocity,-dt);
    else if (k>1e-10 && !rest.sleeping(b)) {
      // A pin cannot absorb position error. Correct the rigid pose as well
      // as its speed so gravity cannot drive it through a stationary pin.
      b.correct(normal,-Math.min(depth,this.radius*.5)/k,arm);
      b.refreshShape();
      b.writePose();
    }
  }

  private collide(p: Particle, dt: number, radius: number, bodies: Body[], rest: RestingBodies) {
    const pos = p.position;
    for (const b of bodies) for (const part of b.parts) {
      if (p.anchor && (!b.inverseMass || p.anchor.target === b.object)) continue;
      const d = separation(pos,radius,part,this.normal);
      if (d > 0) {
        if (this.settings.twoWay && b.inverseMass) this.transfer(p,d,dt,b,rest);
        else this.push(p,d,dt,b);
        this.contacts.add(b.node.id);
      }
    }
    if (p.anchor) return;
    const floor = this.project.physics?.floor;
    let height = this.landscape?.height(pos.x,pos.z) ?? -Infinity, surface: string | null = null;
    for (const n of this.terrain) {
      if (!this.objects.get(n.id)?.visible) continue;
      const h = sampleTerrainHeight(n,pos.x,pos.z);
      if (h !== undefined && h > height) { height = h; surface = n.id; }
    }
    if (!surface && !this.landscape && floor !== null) height = floor ?? 0;
    if (pos.y < height+radius) {
      this.normal.set(0,1,0);
      this.push(p,height+radius-pos.y,dt);
      this.contacts.add(surface);
    }
  }

  private predict(dt: number, bodies: Body[], stats: SpatialStats, tree?: SpatialTree) {
    this.dirty = true;
    this.contacts.clear();
    this.reactions.clear();
    const {settings,points,bounds,radius} = this;
    const drag = Math.exp(-(settings.damping ?? 1)*dt);
    const gravity = (this.project.physics?.gravity ?? 12)*(settings.gravityScale ?? 1);
    bounds.makeEmpty();
    for (const p of points) {
      p.previous.copy(p.position);
      if (p.anchor) {
        const {target,point} = p.anchor;
        p.position.copy(point);
        if (target) target.localToWorld(p.position);
      } else {
        p.velocity.multiplyScalar(drag).addScaledVector(this.wind,dt);
        p.velocity.y -= gravity*dt;
        p.position.addScaledVector(p.velocity,dt);
      }
      bounds.expandByPoint(p.position);
    }
    bounds.expandByScalar(radius);
    const {min,max}=bounds;
    const candidates=tree ? tree.region(min.x,max.x,min.y,max.y,min.z,max.z,true) : bodies;
    stats.queryChecks+=candidates.length;
    this.nearby = candidates.filter(b => {
      if (b.sensor || !(b.layerBit & (settings.mask ?? 255))) return false;
      if (settings.twoWay && !(b.mask & (1 << ((settings.layer ?? 1)-1)))) return false;
      const {x,y,z} = b.center, h = b.extent;
      return x+h.x >= min.x && x-h.x <= max.x && y+h.y >= min.y && y-h.y <= max.y && z+h.z >= min.z && z-h.z <= max.z;
    });
  }

  private constrain(pass: number) {
    const {links} = this;
    // Alternate traversal direction to avoid pulling cloth toward one corner.
    const direction = pass%2 ? -1 : 1;
    for (let i = pass%2 ? links.length-1 : 0; i>=0 && i<links.length; i+=direction) {
      const {a,b,rest,strength} = links[i];
      if (a.anchor && b.anchor) continue;
      const p = a.position, q = b.position;
      const x = q.x-p.x, y = q.y-p.y, z = q.z-p.z;
      const d = Math.sqrt(x*x+y*y+z*z);
      if (d < 1e-10) continue;
      const scale = strength*(1-rest/d)*(a.anchor || b.anchor ? 1 : .5);
      if (!a.anchor) { p.x+=x*scale; p.y+=y*scale; p.z+=z*scale; }
      if (!b.anchor) { q.x-=x*scale; q.y-=y*scale; q.z-=z*scale; }
    }
    if (this.initialVolume && this.settings.volume !== 0) this.volume(true);
  }

  /** Spatial hash built once per tick. Keep a margin for subsequent link
   * corrections, and bound work for coincident or severely collapsed meshes. */
  private static candidates(active: SoftBody[]) {
    const enabled = active.filter(s=>s.settings.softCollision || s.settings.selfCollision);
    const pairs: Candidate[] = [];
    if (!enabled.length) return pairs;
    const cell = 3*Math.max(...enabled.map(s=>s.radius));
    const grid = new Map<string,{point:Particle;body:SoftBody}[]>();
    for (const first of enabled) for (const a of first.points) {
      const x = Math.floor(a.position.x/cell), y = Math.floor(a.position.y/cell), z = Math.floor(a.position.z/cell);
      let found = 0;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const bucket = grid.get([x+i,y+j,z+k].join(','));
        if (!bucket || found >= 32) continue;
        for (const {point:b,body:second} of bucket) {
          if (a.anchor && b.anchor) continue;
          const radius = first.radius+second.radius;
          if (first === second) {
            // Samples already inside each other's radius at bind time would
            // fight the rest length or separate an intentional seam.
            if (!first.settings.selfCollision || a.bind.distanceToSquared(b.bind) < radius*radius) continue;
          } else if (!first.settings.softCollision || !second.settings.softCollision) continue;
          if (a.position.distanceToSquared(b.position) > 2.25*radius*radius) continue;
          pairs.push({a,b,first,second,radius});
          if (++found >= 32) break;
        }
      }
      const key = [x,y,z].join(',');
      let bucket = grid.get(key);
      if (!bucket) { bucket = []; grid.set(key,bucket); }
      if (bucket.length < 64) bucket.push({point:a,body:first});
    }
    return pairs;
  }

  private static separate({a,b,first,second,radius}: Candidate) {
    const delta = first.delta.subVectors(b.position,a.position);
    const distance = delta.length();
    if (distance >= radius) return;
    if (distance > 1e-9) delta.divideScalar(distance);
    else {
      delta.subVectors(b.previous,a.previous).normalize();
      if (!delta.lengthSq()) delta.set(0,1,0);
    }
    const wa = a.anchor ? 0 : first.inverseMass, wb = b.anchor ? 0 : second.inverseMass;
    const push = (radius-distance)/(wa+wb);
    if (wa) a.position.addScaledVector(delta,-push*wa);
    if (wb) b.position.addScaledVector(delta,push*wb);
    first.contacts.add(second.id);
    second.contacts.add(first.id);
  }

  static step(all: Iterable<SoftBody>, dt: number, bodies: Body[], rest: RestingBodies,
    stats: SpatialStats, tree?: SpatialTree) {
    const active: SoftBody[] = [];
    tree?.rank(bodies);
    let passes = 0;
    for (const soft of all) if (soft.object.visible) {
      // The device solver keeps its 120 Hz stability even when gameplay
      // chooses a 60 Hz rigid-body clock. A frame carries at most 0.1 s.
      if(soft.gpu) { soft.gpu.tick+=Math.round(dt*120); soft.dirty=true; continue; }
      soft.predict(dt,bodies,stats,tree);
      passes = Math.max(passes,soft.passes);
      active.push(soft);
    }
    if(!active.length)return;
    const pairs = SoftBody.candidates(active);
    for (let pass = 0; pass < passes; pass++) {
      for (const soft of active) if (pass < soft.passes) soft.constrain(pass);
      for (const pair of pairs) {
        if (pass < Math.max(pair.first.passes,pair.second.passes)) SoftBody.separate(pair);
      }
      for (const soft of active) {
        if (pass >= soft.passes && !soft.settings.softCollision) continue;
        const floor = soft.project.physics?.floor;
        if (!soft.terrain.length && !soft.nearby.length && floor === null && !soft.landscape) continue;
        for (const p of soft.points) {
          if (p.anchor && (!soft.settings.twoWay || !soft.nearby.length)) continue;
          if (!soft.terrain.length && !soft.nearby.length && p.position.y >= (soft.landscape?.max ?? floor ?? 0)+soft.radius) continue;
          soft.collide(p,dt,soft.radius,soft.nearby,rest);
        }
      }
    }
    for (const soft of active) for (const p of soft.points) {
      p.velocity.subVectors(p.position,p.previous).divideScalar(dt);
      if (p.velocity.lengthSq()>10000) p.velocity.setLength(100);
    }
  }

  // Parallel transport the tube frame so each bend rotates a ring with the
  // centerline and retains the authored cross-section, including at verticals.
  private *tube(sliced:boolean) {
    const {local,tubeOffsets,rings} = this;
    const tangent = new Vector3(1,0,0), next = new Vector3();
    const turn = new Quaternion(), frame = new Quaternion();
    for (let i = 0; i < local.length; i++) {
      next.subVectors(local[Math.min(local.length-1,i+1)],local[Math.max(0,i-1)]);
      if (next.lengthSq() > 1e-12) {
        next.normalize();
        frame.premultiply(turn.setFromUnitVectors(tangent,next));
        tangent.copy(next);
      }
      for (let j = 0; j < ropeSides; j++) {
        const k = i*ropeSides+j;
        rings[k].copy(tubeOffsets[k]).applyQuaternion(frame).add(local[i]);
      }
      if(sliced && i%32===31)yield;
    }
    return rings;
  }

  /** Publish one vertex and normal update per frame, not per solver tick. */
  sync() {
    if (!this.dirty || !(this.object instanceof Mesh)) return;
    if(this.gpu){this.publish();return;}
    // An active simulation always publishes a complete pose in one frame.
    this.writeMesh(this.object,false).next();
  }

  private *writeMesh(object:Mesh,sliced:boolean) {
    this.dirty = false;
    object.updateWorldMatrix(true,false);
    const inverse = new Matrix4().copy(object.matrixWorld).invert();
    for(let i=0;i<this.local.length;i++) {
      this.local[i].copy(this.points[i].position).applyMatrix4(inverse);
      if(sliced && i%128===127)yield;
    }
    const vertices = this.settings.mode === 'rope' ? yield* this.tube(sliced) : this.local;
    const {triangles,normals,renderSlots} = this;
    const geometry = object.geometry;
    const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
    if (!position || !normal || position.count !== renderSlots.length) return;
    // Accumulate area-weighted normals at the shared editable vertices
    // before scattering to projected UV seams (or expanded SDK buffers).
    this.bounds.makeEmpty();
    for(let i=0;i<normals.length;i++) {
      normals[i].set(0,0,0);
      this.bounds.expandByPoint(vertices[i]);
      if(sliced && i%256===255)yield;
    }
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i], b = triangles[i+1], c = triangles[i+2];
      const va=vertices[a], vb=vertices[b], vc=vertices[c];
      const ux=vb.x-va.x, uy=vb.y-va.y, uz=vb.z-va.z;
      const vx=vc.x-va.x, vy=vc.y-va.y, vz=vc.z-va.z;
      const x=uy*vz-uz*vy, y=uz*vx-ux*vz, z=ux*vy-uy*vx;
      const na=normals[a], nb=normals[b], nc=normals[c];
      na.x+=x; na.y+=y; na.z+=z;
      nb.x+=x; nb.y+=y; nb.z+=z;
      nc.x+=x; nc.y+=y; nc.z+=z;
      if(sliced && i%384===381)yield;
    }
    for(let i=0;i<normals.length;i++) {
      normals[i].normalize();
      if(sliced && i%256===255)yield;
    }
    for (let i = 0; i < renderSlots.length; i++) {
      const p = vertices[renderSlots[i]], n = normals[renderSlots[i]];
      position.setXYZ(i,p.x,p.y,p.z);
      normal.setXYZ(i,n.x,n.y,n.z);
      if(sliced && i%128===127)yield;
    }
    position.needsUpdate = normal.needsUpdate = true;
    // Use the shared vertices, avoiding multiple visits to every UV seam.
    geometry.boundingSphere ??= new Sphere();
    this.bounds.getBoundingSphere(geometry.boundingSphere);
    geometry.boundingBox?.copy(this.bounds);
  }
}
