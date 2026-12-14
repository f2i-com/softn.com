import type { Camera, Material, Matrix4, Mesh, Plane, Scene, ShaderMaterial, WebGLRenderer, WebGLRenderTarget } from 'three';

type Three = typeof import('three');
export interface ReflectionSlot { target: WebGLRenderTarget; matrix: Matrix4; camera?: Camera }
type Slot = ReflectionSlot;
interface Group { plane: Plane; score: number; slot?: Slot }
export type WaterSurfaces = Map<Mesh, ShaderMaterial[]>;
export const defaultReflectionPlanes = 4;
export const maxReflectionPlanes = 8;

/** Both renderers use the same grouping, priorities and memory limits. */
export function reflectionPlanes(T:Three,source:Camera,water:WaterSurfaces,budget:number) {
  source.updateWorldMatrix(true,false);
  const vp=new T.Matrix4().multiplyMatrices(source.projectionMatrix,source.matrixWorldInverse);
  const frustum=new T.Frustum().setFromProjectionMatrix(vp,source.coordinateSystem);
  const eye=new T.Vector3().setFromMatrixPosition(source.matrixWorld);
  const groups:Group[]=[];
  const surfaces=new Map<Mesh,Group>();
  const ortho=(source as import('three').OrthographicCamera).isOrthographicCamera;
  const sphere=new T.Sphere();

  for (const [mesh,materials] of water) {
    mesh.updateWorldMatrix(true,false);
    const geometry=mesh.geometry;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingSphere || !geometry.boundingBox || geometry.boundingBox.isEmpty()) continue;
    sphere.copy(geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
    if (mesh.frustumCulled && !frustum.intersectsSphere(sphere)) continue;
    // Signed one-based local axis. Water defaults to the +Y face.
    const face=materials[0]?.defines?.SOFTN_MIRROR_AXIS ?? 2;
    if(!Number.isInteger(face) || !face || Math.abs(face)>3)continue;
    const axis=Math.abs(face)-1,sign=Math.sign(face);
    const normal=new T.Vector3().setComponent(axis,sign);
    const corner=sign>0 ? geometry.boundingBox.max : geometry.boundingBox.min;
    const plane=new T.Plane().setFromNormalAndCoplanarPoint(normal,corner).applyMatrix4(mesh.matrixWorld);
    if (!(plane.distanceToPoint(eye)>.01)) continue;
    let group=groups.find(g=>g.plane.normal.distanceToSquared(plane.normal)<1e-10 &&
      Math.abs(g.plane.constant-plane.constant)<.0001);
    if (!group) {
      group={plane,score:0};
      groups.push(group);
    }
    // Estimate screen area. Multiple tiles collectively count towards the
    // priority of a plane. A stable sort breaks ties in traversal order.
    group.score+=sphere.radius**2/(ortho ? 1 : Math.max(.0001,eye.distanceToSquared(sphere.center)));
    surfaces.set(mesh,group);
  }

  groups.sort((a,b)=>b.score-a.score);
  const limit=Number.isInteger(budget) ? Math.max(0,Math.min(maxReflectionPlanes,budget)) : defaultReflectionPlanes;
  return {groups,surfaces,limit};
}

export function reflectionSize(width:number,height:number,count:number,reserve?:(bytes:number)=>boolean) {
  if(count<=0 || width<=0 || height<=0)return {w:0,h:0,count:0};
  // One aggregate reservation. Cap the pool at two megapixels and 768px
  // per view. Try half resolution before dropping smaller surfaces.
  const k=Math.min(.6,768/Math.max(width,height),Math.sqrt(2097152/(width*height*count)));
  let w=Math.max(1,Math.floor(width*k)), h=Math.max(1,Math.floor(height*k));
  if (reserve && !reserve(count*w*h*12)) {
    w=Math.max(1,w>>1);
    h=Math.max(1,h>>1);
    while (count && !reserve(count*w*h*12)) count--;
  }
  return {w,h,count};
}

export function reflectedCamera(T:Three,source:Camera,plane:Plane,slot:Slot) {
  const webgpu=source.coordinateSystem===T.WebGPUCoordinateSystem;
  const matrix=slot.matrix;
  // Keep renderer-side camera uniforms and bindings stable across frames.
  const camera=slot.camera?.constructor===source.constructor
    ? slot.camera.copy(source,false) : (slot.camera=source.clone(false));
  camera.coordinateSystem=source.coordinateSystem;
  camera.matrixAutoUpdate=true;
  camera.matrixWorldAutoUpdate=true;
  camera.position.setFromMatrixPosition(source.matrixWorld);
  camera.position.addScaledVector(plane.normal,-2*plane.distanceToPoint(camera.position));
  const look=source.getWorldDirection(new T.Vector3()).reflect(plane.normal);
  camera.up.set(0,1,0).transformDirection(source.matrixWorld).reflect(plane.normal);
  camera.lookAt(look.add(camera.position));
  camera.updateMatrixWorld();
  // Map world coordinates to projected UVs before replacing the near
  // plane. The oblique plane rejects geometry below the waterline.
  matrix.set(.5,0,0,.5, 0,webgpu?-.5:.5,0,.5, 0,0,webgpu?1:.5,webgpu?0:.5, 0,0,0,1)
    .multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
  const view=plane.clone().applyMatrix4(camera.matrixWorldInverse);
  const clip=new T.Vector4(view.normal.x,view.normal.y,view.normal.z,view.constant-.004);
  const corner=new T.Vector4(Math.sign(clip.x)||1,Math.sign(clip.y)||1,1,1)
    .applyMatrix4(camera.projectionMatrixInverse);
  const dot=clip.dot(corner);
  if (dot>1e-6) {
    // WebGPU clips near at z=0. WebGL clips at z=-w.
    const offset=webgpu?0:1;
    clip.multiplyScalar((1+offset)/dot);
    const m=camera.projectionMatrix.elements;
    m[2]=clip.x-offset*m[3]; m[6]=clip.y-offset*m[7]; m[10]=clip.z-offset*m[11]; m[14]=clip.w-offset*m[15];
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
  return camera;
}

/** A fixed pool of clipped cameras' render targets, shared by coplanar
 * tiles. Compute planes in world space each frame so transforms can animate. */
export class PlanarReflection {
  private readonly slots: Slot[] = [];
  private readonly empty;
  private readonly hooks = new Map<Mesh, Mesh['onBeforeRender']>();
  constructor(private readonly three: Three, private readonly reserve?: (bytes:number)=>boolean) {
    this.empty = new three.Matrix4();
  }

  render(renderer: WebGLRenderer, scene: Scene, source:Camera, water:WaterSurfaces, excluded:Set<Material>) {
    const T=this.three;
    const {groups,surfaces,limit}=reflectionPlanes(T,source,water,scene.userData.softnReflectionPlanes);
    const size=renderer.getDrawingBufferSize(new T.Vector2());
    const count=this.resize(size.x,size.y,Math.min(limit,groups.length));
    if (count) {
      const previous=renderer.getRenderTarget(), clear=renderer.autoClear;
      try {
        // Never draw a mirror into itself, or recurse between water levels.
        for(const mat of excluded) mat.visible=false;
        renderer.autoClear=true;
        for (let i=0;i<count;i++) {
          const group=groups[i],slot=this.slots[i];
          group.slot=slot;
          const camera=reflectedCamera(T,source,group.plane,slot);
          renderer.setRenderTarget(slot.target);
          renderer.render(scene,camera);
        }
      } finally {
        for(const mat of excluded) mat.visible=true;
        renderer.setRenderTarget(previous);
        renderer.autoClear=clear;
      }
    }

    // The SDK normally allocates one material per mesh. If callers share a
    // material across planes, select the right uniforms immediately before
    // each draw, then restore their callback in SceneColorPass.finally.
    const bindings=new Map<ShaderMaterial,Slot|undefined>();
    const shared=new Set<ShaderMaterial>();
    for(const [mesh,mats] of water) {
      const slot=surfaces.get(mesh)?.slot;
      for(const mat of mats) {
        if (bindings.has(mat) && bindings.get(mat)!==slot) shared.add(mat);
        bindings.set(mat,slot);
      }
    }
    for (const [mat,slot] of bindings) this.bind(mat,slot);
    if (shared.size) for (const [mesh,mats] of water) if (mats.some(m=>shared.has(m))) {
      const previous=mesh.onBeforeRender;
      this.hooks.set(mesh,previous);
      const slot=surfaces.get(mesh)?.slot;
      mesh.onBeforeRender=(...args)=>{
        previous.apply(mesh,args);
        const material=args[4] as ShaderMaterial;
        if (shared.has(material)) this.bind(material,slot);
      };
    }
  }

  private bind(mat:ShaderMaterial,slot?:Slot) {
    const u=mat.uniforms;
    (u.softnMirror ??= {value:null}).value=slot?.target.texture ?? null;
    (u.softnMirrorReady ??= {value:0}).value=slot ? 1 : 0;
    (u.softnMirrorVP ??= {value:null}).value=slot?.matrix ?? this.empty;
    mat.uniformsNeedUpdate=true;
  }

  private resize(width:number,height:number,count:number) {
    if (!count || !(width>0 && height>0)) { this.dispose(); return 0; }
    const T=this.three;
    const {w,h,count:granted}=reflectionSize(width,height,count,this.reserve);
    count=granted;
    if(!count){this.dispose();return 0;}
    while(this.slots.length>count) this.slots.pop()!.target.dispose();
    for (let i=0;i<count;i++) {
      if (this.slots[i]) this.slots[i].target.setSize(w,h);
      else this.slots.push({
        target:new T.WebGLRenderTarget(w,h,{minFilter:T.LinearMipmapLinearFilter,generateMipmaps:true}),
        matrix:new T.Matrix4(),
      });
    }
    return count;
  }

  restore() {
    for (const [mesh,previous] of this.hooks) mesh.onBeforeRender=previous;
    this.hooks.clear();
  }

  dispose() {
    this.restore();
    for(const slot of this.slots) slot.target.dispose();
    this.slots.length=0;
    this.reserve?.(0);
  }
}
