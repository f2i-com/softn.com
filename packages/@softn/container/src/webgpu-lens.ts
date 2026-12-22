import type { Camera, Scene } from 'three';
import { atmosphereUniforms } from './atmosphere';
import type { GameLens } from './lens';

/** A single uniform upload for the composite. The WebGPU kit also supplies the
 * light constructors in the host, so the same light selection as WebGL applies. */
export function postSettings(kit:typeof import('three/webgpu')) {
  const atmosphere=atmosphereUniforms(kit as unknown as typeof import('three'));
  // Settings consists only of 16-byte rows, including each column of the matrices.
  const values=new Float32Array(4*(8+12+9));
  function update(scene:Scene,camera:Camera,w:number,h:number,samples=0) {
    const lens:GameLens=scene.userData.softnLens??{};
    const inv=camera.projectionMatrixInverse.elements;
    const far=(camera as import('three').PerspectiveCamera).far;
    atmosphere.update(lens,scene,camera);
    const u=atmosphere.uniforms;
    values.set([2**(lens.exposure??0),lens.saturation??1,lens.contrast??1,lens.warmth??0,
      scene.userData.softnBloom??0,scene.userData.softnOcclusion??0,lens.vignette??0,
      (lens.filmic?1:0)+(samples ? 0 : lens.edges ? 4 : lens.antialias ? 2 : 0),
      inv[10],inv[14],inv[11],inv[15],w,h,lens.occlusionRadius??.7,far,
      lens.focusDistance??10,lens.focusRange??.5,(lens.aperture??0)*h/1080,scene.userData.softnFast===true?1:0]);
    u.sheen.value.toArray(values,20);
    u.haze.value.toArray(values,24);
    u.mistTint.value.toArray(values,28);
    values[31]=u.sourceCount.value;
    values.set(inv,32);
    values.set(u.toClip.value.elements,48);
    values.set(u.toWorld.value.elements,64);
    for(let i=0;i<u.sourceCount.value;i++){
      u.emitter.value[i].toArray(values,80+4*i);
      u.radiance.value[i].toArray(values,92+4*i);
      u.cone.value[i].toArray(values,104+4*i);
    }
  }
  return {values,update};
}

export const lensWGSL=`
struct Settings {
  grade:vec4f, effects:vec4f, depth:vec4f, dims:vec4f,
  focus:vec4f, sheen:vec4f, haze:vec4f, mist:vec4f,
  toView:mat4x4f, toClip:mat4x4f, toWorld:mat4x4f,
  emitter:array<vec4f,3>, radiance:array<vec4f,3>, cone:array<vec4f,3>,
}
@group(0) @binding(2) var depthMap:texture_depth_2d;
@group(0) @binding(7) var<uniform> settings:Settings;

fn rawDepth(p:vec2i)->f32 {
  return textureLoad(depthMap,clamp(p,vec2i(0),vec2i(textureDimensions(depthMap))-1),0);
}
fn distanceAt(p:vec2i)->f32 {
  let d=rawDepth(p);
  let z=settings.depth;
  return -(z.x*d+z.y)/max(.0000001,z.z*d+z.w);
}
fn depthAt(uv:vec2f)->f32 {
  return distanceAt(vec2i(uv*settings.dims.xy));
}
// WebGPU samples from the top left and uses a [0,1] clip depth interval.
fn unproject(uv:vec2f,d:f32)->vec3f {
  let p=settings.toView*vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),d,1.);
  return p.xyz/max(.0000001,p.w);
}
fn positionAt(uv:vec2f)->vec3f {
  return unproject(uv,rawDepth(vec2i(uv*settings.dims.xy)));
}
fn projectPoint(p:vec3f)->vec2f {
  let q=settings.toClip*vec4f(p,1.);
  return .5+vec2f(.5,-.5)*q.xy/max(.00001,q.w);
}

fn blurRadius(z:f32)->f32 {
  let focus=settings.focus;
  let separation=max(0.,abs(z-focus.x)-focus.y);
  return focus.z*clamp(2.*separation/max(.001,z),0.,1.);
}
fn lensSample(uv:vec2f,base:vec3f)->vec3f {
  let z=depthAt(uv);
  let radius=blurRadius(z);
  if(radius<.6){return base;}
  var sum=base;
  var weight=1.;
  var dir=vec2f(1.,0.);
  let samples=select(20,10,settings.focus.w>0.);
  for(var i=0;i<samples;i++){
    dir=mat2x2f(-.737369,.67549,-.67549,-.737369)*dir;
    let r=radius*sqrt((f32(i)+.5)/f32(samples));
    let tap=uv+dir*r/settings.dims.xy;
    let tz=depthAt(tap);
    // Keep sharp foreground silhouettes out of the background blur.
    let accept=select(1.,smoothstep(r-.65,r+.35,blurRadius(tz)),tz<z);
    sum+=sampleColour(tap).rgb*accept;
    weight+=accept;
  }
  return sum/weight;
}

fn surfaceNormal(uv:vec2f,p:vec3f)->vec3f {
  let px=1./settings.dims.xy;
  let l=p-positionAt(uv-vec2f(px.x,0.));
  let r=positionAt(uv+vec2f(px.x,0.))-p;
  let b=p-positionAt(uv+vec2f(0.,px.y));
  let t=positionAt(uv-vec2f(0.,px.y))-p;
  let n=cross(select(r,l,abs(l.z)<abs(r.z)),select(t,b,abs(b.z)<abs(t.z)));
  return n/max(1e-12,length(n));
}
fn reflectScene(uv:vec2f,base:vec3f)->vec3f {
  let d=rawDepth(vec2i(uv*settings.dims.xy));
  if(d>=.999999){return base;}
  let p=unproject(uv,d);
  let sheen=settings.sheen;
  if(sheen.w>0. && abs((settings.toWorld*vec4f(p,1.)).y-sheen.z)>.055){return base;}
  let n=surfaceNormal(uv,p);
  if(sheen.w>0. && (settings.toWorld*vec4f(n,0.)).y<.9){return base;}
  let incident=select(normalize(p),vec3f(0.,0.,-1.),settings.toClip[3][3]>.5);
  let ray=reflect(incident,n);
  if(dot(n,ray)<.025){return base;}
  let origin=p+n*max(.012,-p.z*.001);
  var last=0.;
  let steps=select(32,16,settings.focus.w>0.);
  for(var i=1;i<=steps;i++){
    let t=f32(i)/f32(steps);
    let travel=sheen.y*t*(.2+.8*t);
    var q=origin+ray*travel;
    if(q.z>=-.01){break;}
    var tap=projectPoint(q);
    if(any(abs(tap-.5)>=vec2f(.5))){break;}
    if(-depthAt(tap)>=q.z){
      // Refine the first depth crossing and reject large discontinuities.
      var lo=last;
      var hi=travel;
      for(var j=0;j<5;j++){
        let mid=(lo+hi)*.5;
        let s=origin+ray*mid;
        if(-depthAt(projectPoint(s))>=s.z){hi=mid;}else{lo=mid;}
      }
      q=origin+ray*hi;
      tap=projectPoint(q);
      let gap=-depthAt(tap)-q.z;
      if(gap>max(.06,-p.z*.014) || hi<.045){break;}
      let fade=smoothstep(vec2f(0.),vec2f(.075),.5-abs(tap-.5));
      let strength=sheen.x*fade.x*fade.y*(1.-smoothstep(.65,1.,t));
      let fresnel=.55+.45*pow(clamp(1.+dot(n,incident),0.,1.),4.);
      return mix(base,sampleColour(tap).rgb,strength*fresnel);
    }
    last=travel;
  }
  return base;
}

// Integrate a constant-density layer below the horizon and the exponential
// density above it. Without local lights this replaces the entire ray march.
fn meanDensity(a:f32,b:f32)->f32 {
  let lo=min(a,b);
  let hi=max(a,b);
  if(hi<=0.){return 1.;}
  if(hi-lo<.001){return exp(-max(0.,(hi+lo)*.5));}
  return (max(0.,-lo)+exp(-max(0.,lo))-exp(-hi))/(hi-lo);
}
fn scatterMist(uv:vec2f,rgb:vec3f)->vec3f {
  let haze=settings.haze;
  let origin=unproject(uv,0.);
  let delta=positionAt(uv)-origin;
  let len=max(.00001,length(delta));
  let steps=select(16,8,settings.focus.w>0.);
  let reach=min(haze.w,len);
  let start=(settings.toWorld*vec4f(origin,1.)).xyz;
  let span=(settings.toWorld*vec4f(delta,0.)).xyz*(reach/len);
  if(settings.mist.w==0.){
    let a=(start.y-haze.y)*haze.z;
    let density=haze.x*meanDensity(a,a+span.y*haze.z);
    return mix(settings.mist.rgb,rgb,exp(-density*reach));
  }
  let stepSize=reach/f32(steps);
  let stride=span/f32(steps);
  var q=start+.5*stride;
  var transmittance=1.;
  var scatter=vec3f(0.);
  for(var i=0;i<steps;i++){
    let density=haze.x*exp(-max(0.,q.y-haze.y)*haze.z);
    let alpha=1.-exp(-density*stepSize);
    var light=settings.mist.rgb;
    for(var j=0;j<i32(settings.mist.w);j++){
      let emitter=settings.emitter[j];
      let cone=settings.cone[j];
      let radiance=settings.radiance[j];
      let d=q-emitter.xyz;
      let r=length(d);
      var a=1.-smoothstep(.55,1.,r/max(.001,emitter.w));
      if(cone.w>=-1.){
        a*=smoothstep(cone.w,max(cone.w+.0001,radiance.w),dot(d/max(.001,r),cone.xyz));
      }
      light+=radiance.rgb*(a/(1.+r*r));
    }
    scatter+=light*(alpha*transmittance);
    transmittance*=1.-alpha;
    q+=stride;
  }
  return scatter+rgb*transmittance;
}
`;
