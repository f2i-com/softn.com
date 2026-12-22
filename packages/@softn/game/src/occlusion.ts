import * as THREE from 'three';
import {preparedBounds} from './mesh-preparation';
import type { InstanceBatches } from './instancing';
import { primitiveSource } from './primitive-source';
import type { GameNode, GameProject } from './project';

export interface OcclusionStats {
  /** Opaque box silhouettes used by the last camera pass. */
  occluders: number;
  /** Objects omitted from this draw, before LOD and instancing. */
  occluded: number;
}

type Camera = THREE.OrthographicCamera | THREE.PerspectiveCamera;
type Mesh = THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
const maxWalls=12;
const maxProjections=maxWalls*3;
const identity=new THREE.Matrix4();
const columns=16,minIndexedWalls=3;
const column=(u:number)=>u>=columns ? columns-1 : u>0 ? (u|0) : 0;

// A projection in camera coordinates needs only the perspective divide.
// FOV, aspect, zoom and view offsets apply the same affine transform to
// both silhouettes and candidates, so they cancel out of containment.
const turn=(a:THREE.Vector2,b:THREE.Vector2,c:THREE.Vector2)=>
  (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const compare=(a:THREE.Vector2,b:THREE.Vector2)=>a.x-b.x || a.y-b.y;

class Silhouette {
  private readonly planes=Array.from({length:8},()=>new THREE.Plane());
  private count=0;
  private far=0;
  private depth=0;
  private uncertainty=0;
  left=0;
  right=0;
  bottom=0;
  top=0;

  // The image of a convex box wholly in front of the near plane is the
  // convex hull of its projected corners. Build the lower and upper chains
  // in scratch storage and lift the edges to inward camera-space planes.
  build(points:THREE.Vector2[],hull:THREE.Vector2[],far:number,parallel:boolean,error:number) {
    points.sort(compare);
    this.left=points[0].x;
    this.right=points[7].x;
    this.bottom=this.top=points[0].y;
    let n=0;
    for(let i=0;i<8;i++) {
      const p=points[i];
      if(p.y<this.bottom)this.bottom=p.y;
      if(p.y>this.top)this.top=p.y;
      while(n>=2 && turn(hull[n-2],hull[n-1],p)<=0) n--;
      hull[n++]=p;
    }
    const lower=n;
    for(let i=6;i>=0;i--) {
      const p=points[i];
      while(n>lower && turn(hull[n-2],hull[n-1],p)<=0) n--;
      hull[n++]=p;
    }
    if(--n<3 || n>8) return false;
    this.count=n;
    this.far=far;
    this.depth=parallel ? far : -1/far;
    this.uncertainty=error;
    for(let i=0;i<n;i++) {
      const a=hull[i], b=hull[(i+1)%n];
      const x=a.y-b.y, y=b.x-a.x, k=x*a.x+y*a.y;
      if(!(x*x+y*y>1e-16)) return false;
      // In perspective x*u + y*v > k becomes x*X + y*Y + k*Z > 0.
      this.planes[i].setComponents(x,y,parallel ? 0 : k,parallel ? -k : 0).normalize();
    }
    return true;
  }

  // One header and up to eight inward planes in camera space. Keep the
  // layout in sync with the Wall uniform in webgpu-visibility.ts.
  write(out:Float32Array,offset:number) {
    out[offset++]=this.count;
    out[offset++]=this.far;
    out[offset++]=this.depth;
    out[offset++]=this.uncertainty;
    for(let i=0;i<this.count;i++) {
      const {normal,constant}=this.planes[i];
      out[offset++]=normal.x;
      out[offset++]=normal.y;
      out[offset++]=normal.z;
      out[offset++]=constant;
    }
  }

  hides(center:THREE.Vector3,radius:number,near:number,depth:number) {
    // Require strict separation in view space AND over a full 16-bit
    // depth-buffer interval. A far-away coplanar tie can depend on order.
    if(!(near>this.far && depth>this.depth)) return false;
    const margin=radius+this.uncertainty*Math.max(1,-center.z+radius);
    for(let i=0;i<this.count;i++) if(!(this.planes[i].distanceToPoint(center)>margin)) return false;
    return true;
  }
}

// A directional light's shadow volume is an orthographic box. Build the
// same right/up/forward axes as the light camera, without changing its
// matrices or touching a shadow target. Unknown lights keep all casters.
export class ShadowVolume {
  private readonly view=new THREE.Matrix4();
  private readonly local=new THREE.Vector3();
  private camera!:THREE.OrthographicCamera;
  configure(light:THREE.DirectionalLight,scene:THREE.Scene) {
    const target=light.target, cam=light.shadow.camera;
    if(light.parent!==scene || (target.parent && target.parent!==scene) ||
       !light.matrixAutoUpdate || !target.matrixAutoUpdate || !light.matrixWorldAutoUpdate ||
       !target.matrixWorldAutoUpdate || cam.zoom!==1 || cam.view?.enabled ||
       cam.up.x!==0 || cam.up.y!==1 || cam.up.z!==0 ||
       light.position.distanceToSquared(target.position)<1e-8) return false;
    this.camera=cam;
    this.view.identity().lookAt(light.position,target.position,cam.up).setPosition(light.position).invert();
    return true;
  }

  touches(world:THREE.Vector3,radius:number) {
    const {x,y,z}=this.local.copy(world).applyMatrix4(this.view);
    const c=this.camera, r=radius+.01;
    return !(x+r<c.left || x-r>c.right || y+r<c.bottom || y-r>c.top || -z+r<c.near || -z-r>c.far);
  }
}

const boundsCache=new WeakMap<THREE.BufferAttribute,{array:THREE.BufferAttribute['array'];box:THREE.Box3}>();

class Member {
  readonly geometry:THREE.BufferGeometry;
  readonly position:THREE.BufferAttribute;
  readonly index:THREE.BufferAttribute|null;
  private readonly vertices;
  private readonly indices;
  readonly center=new THREE.Vector3();
  readonly half=new THREE.Vector3();
  readonly world=new THREE.Vector3();
  readonly view=new THREE.Vector3();
  private readonly offset?:THREE.Vector3;
  private readonly scale=new THREE.Vector3();
  // Keys in a projection cache must not keep streamed geometry alive.
  readonly key={};
  proofVersion=0;
  hidden=false;
  radius=0;
  distance=0;
  area=0;
  score=0;

  constructor(readonly object:Mesh,readonly box:boolean,readonly streamed:boolean,readonly grouped:boolean) {
    const g=this.geometry=object.geometry;
    this.position=g.attributes.position as THREE.BufferAttribute;
    this.index=g.index;
    this.vertices=this.position.array;
    this.indices=this.index?.array;
    // Compute once from the actual vertices. Offset editable meshes and
    // non-uniform scales cannot safely use the object's origin as center.
    let bounds=boundsCache.get(this.position);
    if(!bounds || bounds.array!==this.vertices) {
      bounds={array:this.vertices,box:preparedBounds(g) ?? new THREE.Box3().setFromBufferAttribute(this.position)};
      boundsCache.set(this.position,bounds);
    }
    bounds.box.getCenter(this.center);
    if(this.center.lengthSq()!==0)this.offset=new THREE.Vector3();
    bounds.box.getSize(this.half).multiplyScalar(.5);
  }

  // Most objects are neither useful screens nor actually hidden. Defer
  // inspecting all mutable geometry and material flags until one of those
  // decisions. Both an occluder and a dropped object must pass this test.
  opaque() {
    const {object:o,geometry:g}=this, m=o.material;
    if(o.children.length ||
       !o.matrixAutoUpdate || !o.matrixWorldAutoUpdate || !o.frustumCulled ||
       o.onBeforeRender!==THREE.Object3D.prototype.onBeforeRender ||
       o.onAfterRender!==THREE.Object3D.prototype.onAfterRender ||
       o.customDepthMaterial || o.customDistanceMaterial ||
       o.geometry!==g || g.attributes.position!==this.position || g.index!==this.index ||
       this.position.array!==this.vertices || this.index?.array!==this.indices ||
       this.position.version!==0 || (g.index && g.index.version!==0) ||
       g.drawRange.start!==0 || g.drawRange.count!==Infinity || g.morphAttributes.position ||
       !(m instanceof THREE.MeshStandardMaterial) || m instanceof THREE.MeshPhysicalMaterial ||
       !m.visible || m.transparent || m.opacity!==1 || m.wireframe || m.alphaTest || m.alphaHash ||
       m.alphaToCoverage || m.alphaMap || m.displacementMap || m.polygonOffset || m.stencilWrite ||
       m.clippingPlanes?.length || !m.depthTest || !m.depthWrite || !m.colorWrite ||
       m.depthFunc!==THREE.LessEqualDepth || m.blending!==THREE.NormalBlending ||
       m.onBeforeCompile!==THREE.Material.prototype.onBeforeCompile ||
       m.onBeforeRender!==THREE.Material.prototype.onBeforeRender) return false;
    return true;
  }

  prepare(camera:Camera) {
    const o=this.object,s=o.scale,q=o.quaternion;
    if(!o.visible || !o.layers.test(camera.layers))return false;
    if(!(s.x>0 && s.y>0 && s.z>0 && Math.abs(q.lengthSq()-1)<1e-6)) return false;
    // The proof depends on a world-space sphere. Only refresh its centre
    // and error term when a script or animation moves it.
    const p=this.offset ? this.offset.copy(this.center).multiply(s).applyQuaternion(q).add(o.position) : o.position;
    if(!this.world.equals(p)) {
      this.world.copy(p);
      this.distance=p.length();
      this.proofVersion=0;
    }
    if(this.scale.x!==s.x || this.scale.y!==s.y || this.scale.z!==s.z) {
      this.scale.copy(s);
      const x=this.half.x*s.x,y=this.half.y*s.y,z=this.half.z*s.z;
      this.radius=Math.sqrt(x*x+y*y+z*z);
      this.area=s.x*s.y+s.y*s.z+s.z*s.x;
      this.proofVersion=0;
    }
    return this.radius>0;
  }
}

function reflects(mat:THREE.Material) {
  const m=mat as THREE.ShaderMaterial;
  return m.visible && m.isShaderMaterial && (m.defines?.SOFTN_WATER===1 || m.defines?.SOFTN_MIRROR_AXIS);
}

/** Conservative pre-batch culling of complete, opaque primitives and meshes.
 * The only change to the scene is a temporary draw list. Simulation, picking,
 * visibility, material identity and instance membership remain untouched. */
export class OcclusionCuller {
  readonly stats:OcclusionStats={occluders:0,occluded:0};
  private readonly members=new Map<THREE.Object3D,Member>();
  private readonly registered=new Map<string,THREE.Object3D>();
  private boxes=0;
  private streamed=0;
  private readonly list:THREE.Object3D[]=[];
  private readonly walls=Array.from({length:maxWalls},()=>new Silhouette());
  private readonly buckets=Array.from({length:columns},()=>[] as Silhouette[]);
  private readonly eligible:Member[]=[];
  private readonly ranked:Member[]=[];
  private readonly culled=new Set<THREE.Object3D>();
  private readonly shadows:ShadowVolume[]=[];
  private shadowCount=0;
  private keepCasters=false;
  private readonly modelView=new THREE.Matrix4();
  private readonly corners=Array.from({length:8},()=>new THREE.Vector2());
  private readonly hull:THREE.Vector2[]=[];
  private readonly previousView=new THREE.Matrix4();
  private readonly previousProjection=new THREE.Matrix4();
  private previousNear=0;
  private previousFar=0;
  private previousEye=0;
  private readonly poses:{key:object; p:THREE.Vector3; q:THREE.Quaternion; s:THREE.Vector3}[]=[];
  private attempts=0;
  private wallCount=0;
  private version=0;

  private packet?:Float32Array;
  private packetVersion=0;

  constructor(project:GameProject,objects:Map<string,THREE.Object3D>,private batches?:InstanceBatches) {
    this.add(project.nodes,objects);
  }

  add(nodes:GameNode[],objects:Map<string,THREE.Object3D>,streamed=false) {
    this.remove(nodes);
    this.collect(nodes,objects,streamed);
  }

  // Computing bounds and validating potential occluders can be expensive.
  // A staged cell must not affect wall counts or ownership by node ID.
  registration() {
    const pending=new Map<string,Member>();
    return {
      collect:(nodes:GameNode[],objects:Map<string,THREE.Object3D>)=>this.collect(nodes,objects,true,pending),
      publish:()=>{
        for(const [id,member] of pending)this.register(id,member);
      },
    };
  }

  private register(id:string,member:Member) {
    if(member.box)this.boxes++;
    if(member.streamed)this.streamed++;
    this.members.set(member.object,member);
    this.registered.set(id,member.object);
  }

  private collect(nodes:GameNode[],objects:Map<string,THREE.Object3D>,streamed:boolean,pending?:Map<string,Member>) {
    for(const node of nodes) {
      if(node.shader || node.softBody || !['box','sphere','cylinder','cone','mesh'].includes(node.kind)) continue;
      const o=objects.get(node.id);
      if(!(o instanceof THREE.Mesh) || o instanceof THREE.SkinnedMesh || o instanceof THREE.InstancedMesh ||
         !(o.geometry.attributes.position instanceof THREE.BufferAttribute)) continue;
      const box=node.kind==='box' && o.geometry instanceof THREE.BoxGeometry &&
        o.geometry.index?.count===36 && o.geometry.attributes.position.count===24 &&
        primitiveSource(o.geometry).unchanged();
      const member=new Member(o,box,streamed,!!this.batches?.has(o));
      if(pending)pending.set(node.id,member);
      else this.register(node.id,member);
    }
  }

  remove(nodes:GameNode[]) {
    for(const {id} of nodes) {
      const object=this.registered.get(id);
      if(object) {
        const member=this.members.get(object);
        if(member?.box)this.boxes--;
        if(member?.streamed)this.streamed--;
        this.members.delete(object);
      }
      this.registered.delete(id);
    }
  }

  private safe(scene:THREE.Scene,camera:Camera,shadows:boolean) {
    this.keepCasters=false;
    this.shadowCount=0;
    let reflection=false;
    const mirrors=scene.userData.softnReflectionPlanes!==0;
    if(!shadows && !mirrors) return true;
    const inspect=(o:THREE.Object3D)=>{
      if(!camera.layers.test(o.layers)) return;
      if(mirrors) {
        const material=(o as THREE.Mesh).material;
        if(material && (Array.isArray(material) ? material.some(reflects) : reflects(material))) reflection=true;
      }
      if(shadows && o.castShadow && (o as THREE.Light).isLight) {
        if(!(o instanceof THREE.DirectionalLight)) this.keepCasters=true;
        else {
          const volume=this.shadows[this.shadowCount++] ??= new ShadowVolume();
          if(!volume.configure(o,scene)) this.keepCasters=true;
        }
      }
    };
    // Most streamed objects are leaves. Only recurse through real branches,
    // and skip the layer test for leaves without a mirror or a shadow light.
    for(const child of scene.children) {
      if(!child.visible)continue;
      if(child.children.length)child.traverseVisible(inspect);
      else if(shadows && child.castShadow && (child as THREE.Light).isLight)inspect(child);
      else if(mirrors) {
        const material=(child as THREE.Mesh).material;
        if(material && ((material as THREE.ShaderMaterial).isShaderMaterial || Array.isArray(material)))inspect(child);
      }
      if(reflection)return false;
    }
    return !reflection;
  }

  private canDrop(member:Member) {
    if(!member.object.castShadow) return true;
    if(this.keepCasters) return false;
    for(let i=0;i<this.shadowCount;i++) if(this.shadows[i].touches(member.world,member.radius)) return false;
    return true;
  }

  private project(member:Member,camera:Camera,parallel:boolean,eye:number) {
    const o=member.object, {center:c,half:h}=member;
    const m=this.modelView.compose(o.position,o.quaternion,o.scale).premultiply(camera.matrixWorldInverse).elements;
    const proj=camera.projectionMatrix.elements;
    // A small screen-space error in a nearby wall can be magnified at
    // the candidate's depth. Bound Float32 transform error on both sides.
    const error=.000005*(1+o.position.length()+member.radius+eye);
    const start=camera.near+.001+error,end=camera.far-.001-error;
    const fx=proj[0],fy=proj[5],ox=parallel ? proj[12] : -proj[8],oy=parallel ? proj[13] : -proj[9];
    let far=0,near=Infinity,x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for(let i=0;i<8;i++) {
      const x=c.x+(i&1 ? h.x : -h.x), y=c.y+(i&2 ? h.y : -h.y), z=c.z+(i&4 ? h.z : -h.z);
      const d=-(m[2]*x+m[6]*y+m[10]*z+m[14]);
      if(!(d>start && d<end)) return false;
      if(d<near)near=d;
      if(d>far)far=d;
      const w=parallel ? 1 : d;
      const u=(m[0]*x+m[4]*y+m[8]*z+m[12])/w;
      const v=(m[1]*x+m[5]*y+m[9]*z+m[13])/w;
      this.corners[i].set(u,v);
      const px=fx*u+ox,py=fy*v+oy;
      if(px<x0)x0=px;
      if(px>x1)x1=px;
      if(py<y0)y0=py;
      if(py>y1)y1=py;
    }
    // Skip tiny and offscreen silhouettes. Small walls can only miss a
    // culling opportunity, never make a visible object disappear.
    if(Math.min(1,x1)-Math.max(-1,x0)<.05 || Math.min(1,y1)-Math.max(-1,y0)<.05) return false;
    return this.walls[this.stats.occluders].build(this.corners,this.hull,far+error,parallel,parallel ? error : error/(near-error));
  }

  // Reuse silhouettes only if ALL attempted walls, including any rejected
  // before the budget ran out, remain eligible in exactly the same order
  // with identical transforms. Material checks and ranking run every frame.
  private sameWalls(camera:Camera,eye:number) {
    if(!this.version || this.ranked.length<this.attempts ||
       camera.near!==this.previousNear || camera.far!==this.previousFar || eye!==this.previousEye ||
       !this.previousView.equals(camera.matrixWorldInverse) ||
       !this.previousProjection.equals(camera.projectionMatrix))return false;
    let attempts=0;
    for(const m of this.ranked) {
      const o=m.object;
      if(!m.opaque() || o.material.side===THREE.BackSide)continue;
      if(attempts===this.attempts)return false;
      const pose=this.poses[attempts++];
      if(pose.key!==m.key || !pose.p.equals(o.position) || !pose.q.equals(o.quaternion) ||
         !pose.s.equals(o.scale))return false;
      if(attempts===maxProjections || (attempts===this.attempts && this.wallCount===maxWalls))break;
    }
    return attempts===this.attempts;
  }

  private projectWalls(camera:Camera,parallel:boolean,eye:number,columnScale:number,columnOffset:number) {
    if(this.sameWalls(camera,eye)) {
      this.stats.occluders=this.wallCount;
      return;
    }
    this.previousView.copy(camera.matrixWorldInverse);
    this.previousProjection.copy(camera.projectionMatrix);
    this.previousNear=camera.near;
    this.previousFar=camera.far;
    this.previousEye=eye;
    this.version++;
    this.attempts=0;
    for(const m of this.ranked) {
      // Stop validating materials as soon as the silhouette budget fills.
      if(!m.opaque() || m.object.material.side===THREE.BackSide)continue;
      const pose=this.poses[this.attempts++] ??= {
        key:m.key,p:new THREE.Vector3(),q:new THREE.Quaternion(),s:new THREE.Vector3(),
      };
      pose.key=m.key;
      pose.p.copy(m.object.position);
      pose.q.copy(m.object.quaternion);
      pose.s.copy(m.object.scale);
      if(this.project(m,camera,parallel,eye) && ++this.stats.occluders===maxWalls) break;
      if(this.attempts===maxProjections)break;
    }
    this.wallCount=this.stats.occluders;
    // A fully hidden sphere's projected centre must lie in the same
    // horizontal interval as the wall. Include both boundary columns and
    // clamp offscreen centres to the two end buckets. Never use a bucket
    // hit to omit an object without the exact silhouette proof.
    if(this.wallCount>=minIndexedWalls) {
      for(const bucket of this.buckets)bucket.length=0;
      for(let i=0;i<this.wallCount;i++) {
        const wall=this.walls[i];
        const a=column(wall.left*columnScale+columnOffset),b=column(wall.right*columnScale+columnOffset);
        const end=Math.max(a,b);
        for(let j=Math.min(a,b);j<=end;j++)this.buckets[j].push(wall);
      }
    }
  }

  private encodeWalls(parallel:boolean,separation:number) {
    if(this.packet && this.packetVersion===this.version)return this.packet;
    const size=4+36*this.wallCount;
    if(this.packet?.length!==size)this.packet=new Float32Array(size);
    this.packet[0]=this.wallCount;
    this.packet[1]=parallel ? 1 : 0;
    this.packet[2]=separation;
    for(let i=0;i<this.wallCount;i++)this.walls[i].write(this.packet,4+i*36);
    this.packetVersion=this.version;
    return this.packet;
  }

  begin(scene:THREE.Scene,camera:THREE.Camera,shadows=true,gpu=false) {
    const children=scene.children;
    this.stats.occluders=this.stats.occluded=0;
    if((!this.streamed && (!this.boxes || this.members.size<2)) || scene.overrideMaterial || !scene.visible || scene.parent ||
       !(camera instanceof THREE.PerspectiveCamera || camera instanceof THREE.OrthographicCamera) ||
       (camera.parent && camera.parent!==scene) || !camera.matrixAutoUpdate || !camera.matrixWorldAutoUpdate ||
       camera.scale.x!==1 || camera.scale.y!==1 || camera.scale.z!==1 ||
       Math.abs(camera.quaternion.lengthSq()-1)>1e-6) return children;
    scene.updateWorldMatrix(false,false);
    if(!scene.matrixWorld.equals(identity) || !this.safe(scene,camera,shadows)) return children;
    camera.updateWorldMatrix(true,false);
    const parallel=camera instanceof THREE.OrthographicCamera;
    const proj=camera.projectionMatrix.elements;
    // Oblique clipping, reversed depth or custom projection matrices
    // require a different visibility proof.
    if(proj[2] || proj[6] || !(proj[10]<0) || proj[11]!== (parallel ? 0 : -1) ||
       proj[15]!== (parallel ? 1 : 0) || camera.near<0) return children;
    const separation=4/(65535*Math.abs(parallel ? proj[10] : proj[14]));
    const eye=camera.position.length();
    const sx=Math.abs(proj[0])+1,sy=Math.abs(proj[5])+1;
    const padX=sx+Math.abs(proj[8]),padY=sy+Math.abs(proj[9]);
    const canClip=!proj[1] && !proj[3] && !proj[4] && !proj[7];
    const {ranked,eligible,culled}=this;
    // Read the affine view and projection coefficients once. Camera
    // matrices can be supplied by scripts, so retain the general path too.
    const e=camera.matrixWorldInverse.elements;
    const affine=e[3]===0 && e[7]===0 && e[11]===0 && e[15]===1;
    const xx=e[0],xy=e[4],xz=e[8],xt=e[12];
    const yx=e[1],yy=e[5],yz=e[9],yt=e[13];
    const zx=e[2],zy=e[6],zz=e[10],zt=e[14];
    const fx=proj[0],fy=proj[5],ox=parallel ? proj[12] : -proj[8],oy=parallel ? proj[13] : -proj[9];
    eligible.length=ranked.length=0;
    for(const child of children) {
      const m=this.members.get(child);
      // Keep the coarse streamed-cell rejection before LOD and uploads.
      // Resident non-box groups need no CPU projection in the GPU pass.
      // A member that leaves its batch still draws normally through Three.
      if(!m || (gpu && m.grouped && !m.streamed && !m.box) ||
         child.parent!==scene || !m.prepare(camera)) continue;
      const {x,y,z}=m.world,r=m.radius;
      const inv=affine ? 1 : 1/(e[3]*x+e[7]*y+e[11]*z+e[15]);
      const d=-(zx*x+zy*y+zz*z+zt)*inv;
      if(d+r<=camera.near || d-r>=camera.far) continue;
      const vx=(xx*x+xy*y+xz*z+xt)*inv,vy=(yx*x+yy*y+yz*z+yt)*inv;
      if(!Number.isFinite(r+(vx*vx+vy*vy+d*d))) continue;
      const w=parallel ? 1 : d;
      const px=Math.abs(vx*fx+ox*w),py=Math.abs(vy*fy+oy*w);
      if(px>w+r*sx || py>w+r*sy) {
        // A streaming ring extends well past the viewport. Omit fully
        // offscreen scenery before LOD and instancing, but keep a margin
        // for approaching objects and any potential shadow or mirror draws.
        if(m.streamed && canClip && d>camera.near+r) {
          const padded=r+.01+.00001*(m.distance+eye+r);
          if((px>1.1*w+padded*padX || py>1.1*w+padded*padY) &&
             m.opaque() && this.canDrop(m)) culled.add(child);
        }
        continue;
      }
      m.view.set(vx,vy,-d);
      if(m.box && d>camera.near) {
        // Favor large nearby screens, while limiting the costly exact
        // silhouette tests even in a level made entirely from boxes.
        m.score=m.area/(parallel ? 1 : d*d);
        ranked.push(m);
      }
      if(!gpu || !m.grouped)eligible.push(m);
    }
    const offscreen=culled.size;
    // Keep equal scores in scene order.
    ranked.sort(byScore);
    const columnScale=fx*(columns/2),columnOffset=(1+ox)*(columns/2);
    this.projectWalls(camera,parallel,eye,columnScale,columnOffset);
    if(gpu && this.wallCount)scene.userData.softnOccluders=this.encodeWalls(parallel,separation);
    const indexed=this.stats.occluders>=minIndexedWalls;
    if(this.stats.occluders) for(const m of eligible) {
      // Only sphere containment is cached. A changed material, new child,
      // custom callback or moving shadow camera still vetoes the omission.
      if(m.proofVersion===this.version) {
        if(m.hidden && m.opaque() && this.canDrop(m)) culled.add(m.object);
        continue;
      }
      m.proofVersion=this.version;
      m.hidden=false;
      // Inflate each bounding sphere for Float32 bridge/GPU transforms and
      // subpixel rasterization. Keep near-clip cases out of the count.
      const p=m.view, d=-p.z;
      const r=m.radius+.002+.00001*(m.distance+eye+m.radius)+.001*d;
      const near=d-r;
      if(!(near>camera.near && d+r<camera.far)) continue;
      const depth=(parallel ? near : -1/near)-separation;
      // A projected centre outside either hull interval cannot be hidden.
      const u=parallel ? p.x : p.x/d, v=parallel ? p.y : p.y/d;
      const walls=indexed ? this.buckets[column(u*columnScale+columnOffset)] : this.walls;
      const count=indexed ? walls.length : this.stats.occluders;
      for(let i=0;i<count;i++) {
        const wall=walls[i];
        if(!(u>wall.left && u<wall.right && v>wall.bottom && v<wall.top) || !wall.hides(p,r,near,depth))continue;
        m.hidden=true;
        if(m.opaque() && this.canDrop(m)) culled.add(m.object);
        break;
      }
    }
    if(culled.size) {
      this.stats.occluded=culled.size-offscreen;
      for(const o of children) if(!culled.has(o)) this.list.push(o);
      scene.children=this.list;
      culled.clear();
    }
    return children;
  }

  end(scene:THREE.Scene,children:THREE.Object3D[]) {
    scene.children=children;
    if(this.packet)delete scene.userData.softnOccluders;
    this.culled.clear();
    this.list.length=this.ranked.length=this.eligible.length=0;
  }
}

const byScore=(a:Member,b:Member)=>b.score-a.score;
