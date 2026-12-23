import type { Camera, InstancedMesh, Material, Matrix4, Mesh, MeshStandardMaterial, Object3D, Scene, SkinnedMesh, Skeleton } from 'three';

import { lensScale, type GameLens } from './lens';

type Three=typeof import('three');

/** Bytes for each pixel of the picture: colour and depth, movement and its
 * depth, two pictures of history and one to work in. The small ones for glow add four. */
const pictureBytes=12+20+16+8;
/** All of it, or a smaller picture when graphics memory is short. */
export function cinemaSize(width:number,height:number,lens:GameLens|undefined,fast:boolean,reserve?:(bytes:number)=>boolean) {
  const scale=lensScale(width,height,lens,fast);
  for(const k of [1,.75,.5]) {
    const w=Math.max(1,Math.floor(width*scale*k)),h=Math.max(1,Math.floor(height*scale*k));
    if(!reserve || reserve(w*h*(pictureBytes+4)))return {w,h};
  }
}

/** What one object was drawn with last time. */
interface Trace { matrix:Matrix4; seen:number; proxy?:Mesh; source?:Material; version?:number }
/** What the surface materials read from a proxy's userData. */
export interface SurfaceInfo {
  /** World matrix in the last picture. */
  was:Matrix4;
  rough:number;
  metal:number;
}
export interface SurfaceMaterials {
  /** A material that writes movement, normal and roughness for this object. */
  make(proxy:Mesh,source:MeshStandardMaterial|undefined):Material;
  /** Called before every draw of the surface pass. */
  update(proxy:Mesh,info:SurfaceInfo,camera:Camera):void;
  /** Keep the bones as they are now for the next picture. */
  keepBones(skeleton:Skeleton):void;
}
/** Surfaces rougher than this show no mirror image. Matches `keep` in the shader. */
export const smoothest=.7;

/** Draws what cannot be worked out from depth alone: things that move by
 * themselves, and the smooth ones that mirror the scene. A still, matt scene
 * costs nothing. The copies share geometry with the scene and never enter it. */
export class CinemaSurfaces {
  readonly scene:Scene;
  private readonly traces=new WeakMap<Object3D,Trace>();
  private readonly skeletons=new Set<Skeleton>();
  private count=0;
  private readonly seen:{trace:Trace;object:Object3D}[]=[];
  private readonly made=new Set<Mesh>();

  constructor(private readonly three:Three,private readonly materials:SurfaceMaterials) {
    this.scene=new three.Scene();
    this.scene.matrixWorldAutoUpdate=false;
  }

  /** Collect this picture's objects. Returns how many need drawing. */
  begin(scene:Scene,camera:Camera,motion:boolean,mirrors:boolean,cut:boolean) {
    this.count++;
    const list=this.scene.children;
    list.length=0;
    this.seen.length=0;
    this.skeletons.clear();
    scene.traverseVisible(object=>{
      const mesh=object as Mesh;
      if(!mesh.isMesh || !object.layers.test(camera.layers) || Array.isArray(mesh.material))return;
      const source=mesh.material as MeshStandardMaterial;
      if(!source?.visible || source.transparent || source.depthWrite===false || source.colorWrite===false)return;
      const instanced=(object as InstancedMesh).isInstancedMesh, skinned=(object as SkinnedMesh).isSkinnedMesh;
      // The levels of detail of a batch are chosen on the GPU while it is drawn.
      if(instanced && object.userData.softnLOD)return;
      let trace=this.traces.get(object);
      const known=!!trace && trace.seen===this.count-1 && !cut;
      if(!trace)this.traces.set(object,trace={matrix:object.matrixWorld.clone(),seen:0});
      trace.seen=this.count;
      this.seen.push({trace,object});
      if(!known)trace.matrix.copy(object.matrixWorld);
      else if(jumped(trace.matrix,object.matrixWorld,mesh))trace.matrix.copy(object.matrixWorld);
      const standard=source.isMeshStandardMaterial;
      const moved=motion && (skinned || !instanced && !trace.matrix.equals(object.matrixWorld));
      const mirror=mirrors && standard && (source.roughness<smoothest || !!source.roughnessMap);
      if(!moved && !mirror)return;
      if(skinned)this.skeletons.add((object as SkinnedMesh).skeleton);
      const proxy=this.proxy(trace,mesh,standard ? source : undefined);
      const info=proxy.userData as SurfaceInfo;
      info.was=trace.matrix;
      info.rough=standard ? source.roughness : 1;
      info.metal=standard ? source.metalness : 0;
      this.materials.update(proxy,info,camera);
      proxy.parent=this.scene;
      list.push(proxy);
    });
    return list.length;
  }

  private proxy(trace:Trace,mesh:Mesh,source:MeshStandardMaterial|undefined) {
    const T=this.three;
    const old=trace.proxy;
    if(!old || old.geometry!==mesh.geometry || trace.source!==mesh.material || trace.version!==(mesh.material as Material).version) {
      if(old)this.drop(old);
      const skin=mesh as SkinnedMesh, batch=mesh as InstancedMesh;
      let made:Mesh;
      if(skin.isSkinnedMesh) {
        const copy=new T.SkinnedMesh(mesh.geometry);
        copy.bindMode=skin.bindMode;
        copy.skeleton=skin.skeleton;
        made=copy;
      } else if(batch.isInstancedMesh)made=new T.InstancedMesh(mesh.geometry,undefined,0);
      else made=new T.Mesh(mesh.geometry);
      made.matrixAutoUpdate=made.matrixWorldAutoUpdate=false;
      made.frustumCulled=false;
      made.material=this.materials.make(made,source);
      made.material.side=(mesh.material as Material).side;
      trace.proxy=made;
      trace.source=mesh.material as Material;
      trace.version=(mesh.material as Material).version;
      this.made.add(made);
    }
    const proxy=trace.proxy!;
    proxy.matrixWorld.copy(mesh.matrixWorld);
    proxy.morphTargetInfluences=mesh.morphTargetInfluences;
    proxy.morphTargetDictionary=mesh.morphTargetDictionary;
    const skin=mesh as SkinnedMesh, batch=mesh as InstancedMesh;
    if(skin.isSkinnedMesh) {
      const copy=proxy as SkinnedMesh;
      copy.skeleton=skin.skeleton;
      copy.bindMatrix=skin.bindMatrix;
      copy.bindMatrixInverse=skin.bindMatrixInverse;
    } else if(batch.isInstancedMesh) {
      const copy=proxy as InstancedMesh;
      copy.instanceMatrix=batch.instanceMatrix;
      copy.count=batch.count;
    }
    return proxy;
  }

  /** Remember this picture for the next one. */
  end() {
    for(const {trace,object} of this.seen)trace.matrix.copy(object.matrixWorld);
    for(const skeleton of this.skeletons)this.materials.keepBones(skeleton);
    this.scene.children.length=0;
    // A copy of something that left the scene holds its geometry in memory.
    if(this.count%120===0) {
      const alive=new Set(this.seen.map(({trace})=>trace.proxy));
      for(const proxy of this.made)if(!alive.has(proxy))this.drop(proxy);
      for(const {trace} of this.seen)if(trace.proxy && !this.made.has(trace.proxy))trace.proxy=undefined;
    }
    this.seen.length=0;
  }

  private drop(proxy:Mesh) {
    this.made.delete(proxy);
    (proxy.material as Material).dispose();
    // Geometry, bones and instances belong to the scene.
  }
  dispose() {
    for(const proxy of this.made)(proxy.material as Material).dispose();
    this.made.clear();
    this.seen.length=0;
    this.scene.children.length=0;
  }
}

/** Something put elsewhere did not fly there. Blur it as if it had always stood here. */
function jumped(from:Matrix4,to:Matrix4,mesh:Mesh) {
  const a=from.elements,b=to.elements;
  const x=b[12]-a[12],y=b[13]-a[13],z=b[14]-a[14];
  const far=Math.hypot(x,y,z);
  if(far<3)return false;
  const radius=(mesh.geometry.boundingSphere?.radius ?? 1)*Math.hypot(b[0],b[1],b[2]);
  return far>Math.max(3,radius*2);
}

// The direction in 12 bits each way. `unpackNormal` in the shaders reads it back.
const packing=`
float softnPackNormal(vec3 n) {
  vec3 p=n/(abs(n.x)+abs(n.y)+abs(n.z));
  vec2 e=p.z>=0. ? p.xy : vec2((1.-abs(p.y))*(p.x>=0. ? 1. : -1.),(1.-abs(p.x))*(p.y>=0. ? 1. : -1.));
  vec2 q=floor((e+1.)*2047.+.5);
  return q.x*4096.+q.y;
}`;

const vertexShader=`
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
uniform mat4 steady,earlier,was;
#ifdef USE_SKINNING
uniform highp sampler2D bonesBefore;
mat4 boneBefore(float i) {
  int size=textureSize(bonesBefore,0).x;
  int j=int(i)*4;
  ivec2 at=ivec2(j%size,j/size);
  return mat4(texelFetch(bonesBefore,at,0),texelFetch(bonesBefore,at+ivec2(1,0),0),
    texelFetch(bonesBefore,at+ivec2(2,0),0),texelFetch(bonesBefore,at+ivec2(3,0),0));
}
#endif
varying vec4 here,there;
varying vec3 turned,seen;
varying vec2 chart;
void main() {
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  vec4 rest=vec4(transformed,1.);
  #include <skinning_vertex>
  #ifdef USE_SKINNING
    vec4 bound=bindMatrix*rest;
    rest=bindMatrixInverse*(boneBefore(skinIndex.x)*bound*skinWeight.x+boneBefore(skinIndex.y)*bound*skinWeight.y+
      boneBefore(skinIndex.z)*bound*skinWeight.z+boneBefore(skinIndex.w)*bound*skinWeight.w);
  #endif
  vec4 now=vec4(transformed,1.);
  vec3 facing=objectNormal;
  #ifdef USE_INSTANCING
    now=instanceMatrix*now;
    rest=instanceMatrix*rest;
    mat3 turn=mat3(instanceMatrix);
    facing=turn*(facing/vec3(dot(turn[0],turn[0]),dot(turn[1],turn[1]),dot(turn[2],turn[2])));
  #endif
  vec4 view=modelViewMatrix*now;
  gl_Position=projectionMatrix*view;
  seen=view.xyz;
  turned=normalMatrix*facing;
  here=steady*(modelMatrix*now);
  there=earlier*(was*rest);
  #ifdef CHART
    chart=(chartMatrix*vec3(uv,1.)).xy;
  #endif
}`.replace('uniform mat4 steady','#ifdef CHART\nuniform mat3 chartMatrix;\n#endif\nuniform mat4 steady');
const fragmentShader=`
uniform sampler2D depths;
uniform vec4 depthTerms;
uniform float rough,metal;
#ifdef BUMPS
uniform sampler2D bumps;
uniform vec2 bumpScale;
#endif
#ifdef GRIT
uniform sampler2D grit;
#endif
#ifdef SHEEN
uniform sampler2D sheen;
#endif
varying vec4 here,there;
varying vec3 turned,seen;
varying vec2 chart;
out vec4 result;
${packing}
float viewDepth(float d) {
  float c=d*2.-1.;
  return (depthTerms.x*c+depthTerms.y)/max(1e-7,depthTerms.z*c+depthTerms.w);
}
void main() {
  // Something else stands in front, or the scene drew this shape elsewhere.
  float drawn=viewDepth(texelFetch(depths,ivec2(gl_FragCoord.xy),0).r);
  if(abs(drawn-seen.z)>.02-.01*seen.z)discard;
  vec3 n=normalize(turned)*(gl_FrontFacing ? 1. : -1.);
  #ifdef BUMPS
    vec3 a=dFdx(seen),b=dFdy(seen);
    vec2 s=dFdx(chart),t=dFdy(chart);
    vec3 u=cross(b,n),v=cross(n,a);
    vec3 along=u*s.x+v*t.x,across=u*s.y+v*t.y;
    float most=max(dot(along,along),dot(across,across));
    vec3 bump=texture(bumps,chart).xyz*2.-1.;
    bump.xy*=bumpScale;
    if(most>0.)n=normalize(mat3(along*inversesqrt(most),across*inversesqrt(most),n)*bump);
  #endif
  float r=rough,m=metal;
  #ifdef GRIT
    r*=texture(grit,chart).g;
  #endif
  #ifdef SHEEN
    m*=texture(sheen,chart).b;
  #endif
  vec2 flow=.5*(here.xy/here.w-there.xy/max(.00001,there.w));
  result=vec4(flow,softnPackNormal(n),(clamp(r,0.,1.)+.01)*(m>.5 ? -1. : 1.));
}`;

/** The surface materials of the WebGL 2 renderer. */
export function glSurfaces(T:Three,shared:{steady:{value:Matrix4};earlier:{value:Matrix4};
  depths:{value:unknown};depthTerms:{value:unknown}}):SurfaceMaterials {
  const bones=new WeakMap<Skeleton,import('three').DataTexture>();
  const before=(skeleton:Skeleton)=>{
    if(!skeleton.boneTexture)skeleton.computeBoneTexture();
    const now=skeleton.boneTexture!;
    let kept=bones.get(skeleton);
    if(!kept || kept.image.width!==now.image.width) {
      kept?.dispose();
      const {width,height}=now.image;
      kept=new T.DataTexture(new Float32Array(now.image.data as unknown as Float32Array),width,height,T.RGBAFormat,T.FloatType);
      kept.needsUpdate=true;
      bones.set(skeleton,kept);
    }
    return kept;
  };
  return {
    make(_proxy,source) {
      const bumps=source?.normalMap,grit=source?.roughnessMap,sheen=source?.metalnessMap;
      const chart=bumps ?? grit ?? sheen;
      if(chart)chart.updateMatrix();
      return new T.ShaderMaterial({
        glslVersion:T.GLSL3,vertexShader,fragmentShader,blending:T.NoBlending,
        defines:{...(chart && {CHART:1}),...(bumps && {BUMPS:1}),...(grit && {GRIT:1}),...(sheen && {SHEEN:1})},
        uniforms:{...shared,was:{value:null},rough:{value:1},metal:{value:0},bonesBefore:{value:null},
          chartMatrix:{value:chart?.matrix},bumps:{value:bumps},grit:{value:grit},sheen:{value:sheen},
          bumpScale:{value:source?.normalScale}},
      });
    },
    update(proxy,info) {
      const u=(proxy.material as import('three').ShaderMaterial).uniforms;
      u.was.value=info.was;
      u.rough.value=info.rough;
      u.metal.value=info.metal;
      if((proxy as SkinnedMesh).isSkinnedMesh)u.bonesBefore.value=before((proxy as SkinnedMesh).skeleton);
      (proxy.material as import('three').ShaderMaterial).uniformsNeedUpdate=true;
    },
    keepBones(skeleton) {
      const kept=before(skeleton);
      (kept.image.data as unknown as Float32Array).set(skeleton.boneMatrices);
      kept.needsUpdate=true;
    },
  };
}

/** The same surface pass for WebGPU. `depth` is what the scene drew here. */
export const wgslSurface=`
fn softnSurface(here:vec4f,there:vec4f,seen:vec3f,turned:vec3f,chart:vec2f,depth:f32,terms:vec4f,
  bump:vec4f,bumpScale:vec2f,rough:f32,metal:f32,front:bool)->vec4f {
  let a=dpdx(seen);
  let b=dpdy(seen);
  let s=dpdx(chart);
  let t=dpdy(chart);
  let drawn=(terms.x*depth+terms.y)/max(1e-7,terms.z*depth+terms.w);
  if(abs(drawn-seen.z)>.02-.01*seen.z){discard;}
  var n=normalize(turned)*select(-1.,1.,front);
  // Rows run downwards here, so the second axis is turned round.
  let u=cross(n,b);
  let v=cross(a,n);
  let along=u*s.x+v*t.x;
  let across=u*s.y+v*t.y;
  let most=max(dot(along,along),dot(across,across));
  let relief=vec3f((bump.xy*2.-1.)*bumpScale,bump.z*2.-1.);
  if(most>0.){n=normalize((along*relief.x+across*relief.y)*inverseSqrt(most)+n*relief.z);}
  let p=n/(abs(n.x)+abs(n.y)+abs(n.z));
  let folded=(1.-abs(p.yx))*select(vec2f(-1.),vec2f(1.),p.xy>=vec2f(0.));
  let q=floor((select(folded,p.xy,p.z>=0.)+1.)*2047.+.5);
  let flow=.5*(here.xy/here.w-there.xy/max(.00001,there.w))*vec2f(1.,-1.);
  return vec4f(flow,q.x*4096.+q.y,(clamp(rough,0.,1.)+.01)*select(1.,-1.,metal>.5));
}`;
