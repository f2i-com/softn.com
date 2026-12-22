import type { Camera, Material, Mesh, Scene, Vector4 } from 'three';

type Three = typeof import('three');
type GPU = typeof import('three/webgpu');

/** A sky drawn by the renderer, with the sun where the light comes from. */
export interface GameSky {
  style: 'clear' | 'clouds';
  zenith: string;
  horizon: string;
  /** How much of the sky the clouds fill, from 0 to 1. */
  cover: number;
  /** How fast they pass. One is a light breeze. */
  drift: number;
}
export const maxCloudDrift = 5;

const fields = ['style','zenith','horizon','cover','drift'];
const hex = (v:unknown) => typeof v==='string' && /^#[0-9a-f]{6}$/i.test(v);
const range = (v:unknown,max:number) => typeof v==='number' && v>=0 && v<=max;
export function validSky(value:unknown):value is GameSky {
  if (!value || typeof value!=='object' || Array.isArray(value)) return false;
  const v=value as GameSky;
  return Object.keys(v).every(key=>fields.includes(key)) && (v.style==='clear' || v.style==='clouds') &&
    hex(v.zenith) && hex(v.horizon) && range(v.cover,1) && range(v.drift,maxCloudDrift);
}

/** What one frame shows, as four rows of four:
 * direction to the sun and whether there are clouds (-1 for a sky that is not shown),
 * sunlight and cloud cover,
 * zenith and cloud travel along X, horizon and cloud travel along Z. Colours are linear. */
export type SkyLook = ArrayLike<number>;
export function validSkyLook(value:unknown):value is SkyLook {
  if (!Array.isArray(value) && !(value instanceof Float64Array) || (value as SkyLook).length!==16) return false;
  for (let i=0;i<16;i++) {
    const n=(value as SkyLook)[i];
    if (typeof n!=='number' || !(Math.abs(n)<=1e6)) return false;
  }
  return true;
}

/** The drawn sky of a scene, or nothing when it shows a picture or a colour. */
export function drawnSky(scene:Scene):SkyLook|undefined {
  const look=scene.userData.softnSky;
  return scene.userData.softnEnvironment?.sky && validSkyLook(look) && look[3]>=0 ? look : undefined;
}

// The sun of the small picture, which goes on lighting the scene.
const pictureSun=Math.atan2(-.8,.6);
/** Turn that picture so its sun and its reflections agree with the light. */
export function skyAngle(scene:Scene) {
  const env=scene.userData.softnEnvironment, look=scene.userData.softnSky;
  const turn=env.rotation*Math.PI/180;
  if (!env.sky || env.preset==='custom' || env.preset==='studio' || !validSkyLook(look)) return turn;
  return Math.hypot(look[0],look[2])<1e-4 ? turn : turn+pictureSun-Math.atan2(look[2],look[0]);
}

// Both shaders are built from these numbers. A change here changes both.
const k = {
  // Orthographic cameras have no rays that spread. Look through a 50 degree lens.
  lens:'.4663',
  // How quickly the horizon colour gives way to the zenith.
  haze:'4.2',
  // Cosines of the edge and the inside of the sun's disc.
  discEdge:'.99970', discFull:'.99982', discLight:'6.',
  // Flatten the cloud layer towards the horizon, and scale it.
  layer:'.2', cloudScale:'1.15',
  thin:'.70', full:'.2', soft:'.2',
  starCells:'95.', starShare:'.988',
  hashX:'1597334673u', hashY:'3812015801u', hashZ:'2798796415u',
  dither:'.00863',
};

const vertexShader=`varying vec3 ray;
void main() {
  // Only the first two rows of the projection. Mirrors change the third.
  vec2 p=(position.xy+vec2(projectionMatrix[2][0],projectionMatrix[2][1]))/vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  if(projectionMatrix[3][3]>.5) p=position.xy*vec2(projectionMatrix[1][1]/projectionMatrix[0][0],1.)*${k.lens};
  ray=transpose(mat3(viewMatrix))*vec3(p,-1.);
  gl_Position=vec4(position.xy,1.,1.);
}`;

const fragmentShader=`varying vec3 ray;
uniform vec4 lookSun,lookLight,lookZenith,lookHorizon;
uniform float plain;
vec2 lattice(ivec2 p) {
  uint n=(uint(p.x)*${k.hashX})^(uint(p.y)*${k.hashY});
  n=(n^(n>>15u))*${k.hashZ};
  return vec2(float(n&65535u),float(n>>16u))/32767.5-1.;
}
// Smooth noise, and its slope along s.
vec2 billow(vec2 p,vec2 s) {
  vec2 i=floor(p),f=p-i;
  ivec2 c=ivec2(i);
  vec2 u=f*f*f*(f*(f*6.-15.)+10.),du=30.*f*f*(f*(f-2.)+1.);
  vec2 ga=lattice(c),gb=lattice(c+ivec2(1,0)),gc=lattice(c+ivec2(0,1)),gd=lattice(c+ivec2(1,1));
  float a=dot(ga,f),b=dot(gb,f-vec2(1.,0.))-a,e=dot(gc,f-vec2(0.,1.))-a;
  float g=a-(b+a)-(e+a)+dot(gd,f-vec2(1.,1.));
  vec2 slope=ga+u.x*(gb-ga)+u.y*(gc-ga)+u.x*u.y*(ga-gb-gc+gd)+du*(u.yx*g+vec2(b,e));
  return vec2(a+u.x*b+u.y*e+u.x*u.y*g,dot(slope,s));
}
float star(vec3 d,float pixel) {
  vec3 q=d*${k.starCells};
  ivec3 c=ivec3(floor(q));
  uint n=(uint(c.x)*${k.hashX})^(uint(c.y)*${k.hashY})^(uint(c.z)*${k.hashZ});
  n=(n^(n>>15u))*${k.hashX};
  n=n^(n>>13u);
  float pick=float(n>>8u)/16777216.;
  if(pick<${k.starShare}) return 0.;
  vec3 at=.3+.4*vec3(float(n&7u),float((n>>3u)&7u),float((n>>6u)&3u)*2.)/7.;
  float size=max(.09,pixel*${k.starCells}*1.1);
  float glow=1.-smoothstep(0.,size,length(q-floor(q)-at));
  return glow*(.35+.65*(pick-${k.starShare})/(1.-${k.starShare}));
}
void main() {
  vec3 d=normalize(ray);
  float pixel=length(fwidth(d));
  vec3 sun=lookSun.xyz,light=lookLight.rgb,zenith=lookZenith.rgb;
  float up=max(d.y,0.),facing=dot(d,sun),toward=max(facing,0.);
  // With a low sun the horizon is brightest on its side of the sky.
  float low=1.-smoothstep(.06,.5,sun.y);
  float side=.5+.5*dot(d.xz/max(.001,length(d.xz)),sun.xz/max(.001,length(sun.xz)));
  vec3 edge=mix(lookHorizon.rgb,mix(lookHorizon.rgb,zenith,.62),low*(1.-side*side*(3.-2.*side)));
  vec3 c=mix(zenith,edge,exp(-${k.haze}*up));
  c+=light*(pow(toward,6.)*(.05+.16*low)+pow(toward,70.)*.16+pow(toward,900.)*.5);
  float dark=1.-smoothstep(.006,.03,dot(zenith,vec3(.2126,.7152,.0722)));
  if(dark>0.) c+=star(d,pixel)*dark*smoothstep(.03,.3,d.y)*vec3(.85,.92,1.);
  float disc=smoothstep(${k.discEdge},${k.discFull},facing);
  vec3 shade=mix(edge,zenith,.4)*.8,bright=light*.78+edge*.26;
  float body=0.;
  vec3 cloud=mix(shade,bright,.45);
  if(lookSun.w>0. && d.y>.004) {
    float reach=smoothstep(.004,.13,d.y);
    if(plain>0.) {
      // Performance quality keeps the light of an overcast day.
      body=smoothstep(.45,1.,lookLight.a)*.9*reach;
      cloud=mix(shade,bright,.3);
    } else {
      vec2 p=d.xz/(d.y+${k.layer})*${k.cloudScale}-vec2(lookZenith.a,lookHorizon.a),s=sun.xz;
      vec2 sum=vec2(0.);
      float weight=.62;
      for(int i=0;i<4;i++) {
        sum+=weight*billow(p,s);
        p=mat2(1.62,1.21,-1.21,1.62)*p+vec2(7.3,3.1);
        s=mat2(1.62,1.21,-1.21,1.62)*s*.6;
        weight*=.54;
      }
      float edgeAt=mix(${k.thin},${k.full},lookLight.a);
      float thick=.5+.8*sum.x-edgeAt;
      body=smoothstep(0.,${k.soft},thick)*reach;
      float lit=clamp(.62-.62*sum.y-.75*max(0.,thick-.1),0.,1.);
      cloud=mix(shade,bright,lit)+light*pow(toward,14.)*.4*(1.-.7*body);
    }
    // Far clouds take on the haze. A thin cover has thin clouds.
    cloud=mix(edge,cloud,.3+.7*smoothstep(0.,.32,d.y));
    body*=min(1.,lookLight.a*8.);
  }
  c+=disc*light*${k.discLight}*smoothstep(-.012,.004,d.y);
  c=mix(c,cloud,body);
  c=mix(c,edge*.94,1.-smoothstep(-.05,0.,d.y));
  // Break up bands in a smooth gradient with less than one step of noise.
  float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  gl_FragColor=vec4(max(vec3(0.),c+grain*sqrt(max(c,vec3(0.)))*${k.dither}),1.);
  #include <colorspace_fragment>
}`;

const vertexWGSL=`fn skyRay(position:vec3f,projection:mat4x4f,view:mat4x4f)->vec3f {
  var p=(position.xy+vec2f(projection[2][0],projection[2][1]))/vec2f(projection[0][0],projection[1][1]);
  if(projection[3][3]>.5){p=position.xy*vec2f(projection[1][1]/projection[0][0],1.)*${k.lens};}
  return transpose(mat3x3f(view[0].xyz,view[1].xyz,view[2].xyz))*vec3f(p,-1.);
}`;

const latticeWGSL=`fn skyLattice(p:vec2i)->vec2f {
  var n=(bitcast<u32>(p.x)*${k.hashX})^(bitcast<u32>(p.y)*${k.hashY});
  n=(n^(n>>15u))*${k.hashZ};
  return vec2f(f32(n&65535u),f32(n>>16u))/32767.5-1.;
}`;
const billowWGSL=`fn skyBillow(p:vec2f,s:vec2f)->vec2f {
  let i=floor(p);
  let f=p-i;
  let c=vec2i(i);
  let u=f*f*f*(f*(f*6.-15.)+10.);
  let du=30.*f*f*(f*(f-2.)+1.);
  let ga=skyLattice(c);
  let gb=skyLattice(c+vec2i(1,0));
  let gc=skyLattice(c+vec2i(0,1));
  let gd=skyLattice(c+vec2i(1,1));
  let a=dot(ga,f);
  let b=dot(gb,f-vec2f(1.,0.))-a;
  let e=dot(gc,f-vec2f(0.,1.))-a;
  let g=a-(b+a)-(e+a)+dot(gd,f-vec2f(1.,1.));
  let slope=ga+u.x*(gb-ga)+u.y*(gc-ga)+u.x*u.y*(ga-gb-gc+gd)+du*(u.yx*g+vec2f(b,e));
  return vec2f(a+u.x*b+u.y*e+u.x*u.y*g,dot(slope,s));
}`;
const starWGSL=`fn skyStar(d:vec3f,pixel:f32)->f32 {
  let q=d*${k.starCells};
  let c=vec3i(floor(q));
  var n=(bitcast<u32>(c.x)*${k.hashX})^(bitcast<u32>(c.y)*${k.hashY})^(bitcast<u32>(c.z)*${k.hashZ});
  n=(n^(n>>15u))*${k.hashX};
  n=n^(n>>13u);
  let pick=f32(n>>8u)/16777216.;
  if(pick<${k.starShare}){return 0.;}
  let at=.3+.4*vec3f(f32(n&7u),f32((n>>3u)&7u),f32((n>>6u)&3u)*2.)/7.;
  let size=max(.09,pixel*${k.starCells}*1.1);
  let glow=1.-smoothstep(0.,size,length(q-floor(q)-at));
  return glow*(.35+.65*(pick-${k.starShare})/(1.-${k.starShare}));
}`;
const fragmentWGSL=`fn skyColour(ray:vec3f,pixelAt:vec2f,lookSun:vec4f,lookLight:vec4f,lookZenith:vec4f,lookHorizon:vec4f,plain:f32)->vec4f {
  let d=normalize(ray);
  let pixel=length(fwidth(d));
  let sun=lookSun.xyz;
  let light=lookLight.rgb;
  let zenith=lookZenith.rgb;
  let up=max(d.y,0.);
  let facing=dot(d,sun);
  let toward=max(facing,0.);
  let low=1.-smoothstep(.06,.5,sun.y);
  let side=.5+.5*dot(d.xz/max(.001,length(d.xz)),sun.xz/max(.001,length(sun.xz)));
  let edge=mix(lookHorizon.rgb,mix(lookHorizon.rgb,zenith,.62),low*(1.-side*side*(3.-2.*side)));
  var c=mix(zenith,edge,exp(-${k.haze}*up));
  c+=light*(pow(toward,6.)*(.05+.16*low)+pow(toward,70.)*.16+pow(toward,900.)*.5);
  let dark=1.-smoothstep(.006,.03,dot(zenith,vec3f(.2126,.7152,.0722)));
  if(dark>0.){c+=skyStar(d,pixel)*dark*smoothstep(.03,.3,d.y)*vec3f(.85,.92,1.);}
  let disc=smoothstep(${k.discEdge},${k.discFull},facing);
  let shade=mix(edge,zenith,.4)*.8;
  let bright=light*.78+edge*.26;
  var body=0.;
  var cloud=mix(shade,bright,.45);
  if(lookSun.w>0. && d.y>.004) {
    let reach=smoothstep(.004,.13,d.y);
    if(plain>0.) {
      body=smoothstep(.45,1.,lookLight.a)*.9*reach;
      cloud=mix(shade,bright,.3);
    } else {
      var p=d.xz/(d.y+${k.layer})*${k.cloudScale}-vec2f(lookZenith.a,lookHorizon.a);
      var s=sun.xz;
      var sum=vec2f(0.);
      var weight=.62;
      for(var i=0;i<4;i++) {
        sum+=weight*skyBillow(p,s);
        p=mat2x2f(1.62,1.21,-1.21,1.62)*p+vec2f(7.3,3.1);
        s=mat2x2f(1.62,1.21,-1.21,1.62)*s*.6;
        weight*=.54;
      }
      let edgeAt=mix(${k.thin},${k.full},lookLight.a);
      let thick=.5+.8*sum.x-edgeAt;
      body=smoothstep(0.,${k.soft},thick)*reach;
      let lit=clamp(.62-.62*sum.y-.75*max(0.,thick-.1),0.,1.);
      cloud=mix(shade,bright,lit)+light*pow(toward,14.)*.4*(1.-.7*body);
    }
    // Far clouds take on the haze. A thin cover has thin clouds.
    cloud=mix(edge,cloud,.3+.7*smoothstep(0.,.32,d.y));
    body*=min(1.,lookLight.a*8.);
  }
  c+=disc*light*${k.discLight}*smoothstep(-.012,.004,d.y);
  c=mix(c,cloud,body);
  c=mix(c,edge*.94,1.-smoothstep(-.05,0.,d.y));
  let grain=fract(52.9829189*fract(dot(pixelAt,vec2f(.06711056,.00583715))))-.5;
  return vec4f(max(vec3f(0.),c+grain*sqrt(max(c,vec3f(0.)))*${k.dither}),1.);
}`;

const rows=['lookSun','lookLight','lookZenith','lookHorizon'] as const;

/** One triangle behind everything, at the far depth and after the solid
 * objects, so a covered pixel costs nothing. It joins the scene for a single
 * draw. Mirrors, glass, mist and focus then see it like any other object. */
export class SkyDome {
  private readonly mesh:Mesh;
  private readonly look:Vector4[];
  private readonly plain={value:0};
  /** Pass the node kit for WebGPU, where GLSL is not available. */
  constructor(three:Three|GPU,nodes=false) {
    const T=three as Three;
    this.look=rows.map(()=>new T.Vector4());
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
    this.mesh=new T.Mesh(geometry,nodes ? this.nodeMaterial(three as GPU) : new T.ShaderMaterial({vertexShader,fragmentShader,
      uniforms:{plain:this.plain,...Object.fromEntries(rows.map((name,i)=>[name,{value:this.look[i]}]))}}));
    const material=this.mesh.material as Material;
    material.depthWrite=false;
    material.depthFunc=T.LessEqualDepth;
    material.toneMapped=false;
    this.mesh.frustumCulled=false;
    this.mesh.renderOrder=1e6;
    this.mesh.name='SoftN sky';
    this.mesh.raycast=()=>{};
  }

  private nodeMaterial(g:GPU) {
    const material=new g.NodeMaterial();
    type Node=ReturnType<GPU['vec4']>;
    const part=(code:string)=>g.wgslFn(code), lattice=part(latticeWGSL);
    const call=(code:string,includes:unknown[]=[])=>
      (g.wgslFn as unknown as (code:string,includes:unknown[])=>(...args:unknown[])=>Node)(code,includes);
    const plain=g.uniform(0);
    plain.onRenderUpdate(()=>this.plain.value);
    material.vertexNode=g.vec4(g.positionGeometry.xy,1,1);
    material.fragmentNode=call(fragmentWGSL,[lattice,call(billowWGSL,[lattice]),part(starWGSL)])(
      g.varying(call(vertexWGSL)(g.positionGeometry,g.cameraProjectionMatrix,g.cameraViewMatrix)),
      g.screenCoordinate.xy,...this.look.map(row=>g.uniform(row)),plain);
    material.fog=false;
    return material;
  }

  /** Join the scene for one draw, if it has a drawn sky. */
  begin(scene:Scene,camera:Camera) {
    const look=drawnSky(scene);
    if (!look) return false;
    this.look.forEach((row,i)=>row.set(look[4*i],look[4*i+1],look[4*i+2],look[4*i+3]));
    this.plain.value=scene.userData.softnFast===true ? 1 : 0;
    this.mesh.layers.mask=camera.layers.mask;
    scene.add(this.mesh);
    return true;
  }
  end() {this.mesh.removeFromParent();}

  dispose() {
    this.end();
    this.mesh.geometry.dispose();
    (this.mesh.material as Material).dispose();
  }
}
