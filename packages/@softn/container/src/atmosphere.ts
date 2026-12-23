import type { Camera, Scene } from 'three';
import type { GameLens } from './lens';

type Three=typeof import('three');

// Retain the uniform objects across frames. The scene is entirely renderer-side,
// including the lights mirrored from the guest by the native Three bridge.
export function atmosphereUniforms(T:Three) {
  const vectors=()=>({value:Array.from({length:3},()=>new T.Vector4())});
  const uniforms={
    toClip:{value:new T.Matrix4()},toWorld:{value:new T.Matrix4()},
    sheen:{value:new T.Vector4()},reach:{value:.8},haze:{value:new T.Vector4()},
    mistTint:{value:new T.Color()}, sourceCount:{value:0},
    emitter:vectors(),radiance:vectors(),cone:vectors(),
  };
  const target=new T.Vector3(),origin=new T.Vector3();
  function update(lens:GameLens,scene:Scene,camera:Camera) {
    const u=uniforms;
    u.toClip.value.copy(camera.projectionMatrix);
    u.toWorld.value.copy(camera.matrixWorld);
    u.reach.value=lens.occlusionRadius ?? .8;
    u.sheen.value.set(lens.reflections ?? 0,lens.reflectionDistance ?? 14,
      lens.reflectionHeight ?? 0,lens.reflectionHeight===undefined ? 0 : 1);
    u.haze.value.set(lens.mist ?? 0,lens.mistHeight ?? 0,lens.mistFalloff ?? .4,lens.mistDistance ?? 45);
    u.mistTint.value.set(lens.mistColor ?? '#b0c5fa');
    u.sourceCount.value=0;
    if (!lens.mist || lens.scattering===0) return;
    scene.traverseVisible(light=>{
      if (u.sourceCount.value>=3 || !(light instanceof T.PointLight || light instanceof T.SpotLight) || light.intensity<=0) return;
      const index=u.sourceCount.value++;
      const energy=Math.min(500,light.intensity)*(lens.scattering ?? 1)*.18;
      origin.setFromMatrixPosition(light.matrixWorld);
      const c=light.color;
      u.emitter.value[index].set(origin.x,origin.y,origin.z,light.distance || 1000);
      u.radiance.value[index].set(c.r*energy,c.g*energy,c.b*energy,1);
      const direction=u.cone.value[index];
      if (light instanceof T.SpotLight) {
        target.setFromMatrixPosition(light.target.matrixWorld).sub(origin).normalize();
        direction.set(target.x,target.y,target.z,Math.cos(light.angle));
        u.radiance.value[index].w=Math.cos(light.angle*(1-light.penumbra));
      } else direction.set(0,0,0,-2);
    });
  }
  return {uniforms,update};
}

// Below a few pixels, the minimum sampling footprint and rounded depth
// differences can darken a flat surface. Both shading languages accept the
// same expression. Evaluate it before clamping either pass's sample radius.
export const occlusionFade='smoothstep(3.,6.,projectedRadius)';

export const atmosphereShader=`
uniform mat4 toClip,toWorld;
uniform vec4 sheen,haze,emitter[3],radiance[3],cone[3];
uniform vec3 mistTint;
uniform int sourceCount;
uniform float reach;

vec3 surfaceNormal(vec2 uv,vec3 p) {
  vec2 px=1./vec2(textureSize(depths,0));
  vec3 l=p-positionAt(uv-vec2(px.x,0.)),r=positionAt(uv+vec2(px.x,0.))-p;
  vec3 b=p-positionAt(uv-vec2(0.,px.y)),t=positionAt(uv+vec2(0.,px.y))-p;
  vec3 n=cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t);
  return n/max(1e-12,length(n));
}

float visibility(vec2 uv,vec3 p,vec3 n) {
  vec2 px=1./vec2(textureSize(depths,0));
  float projected=.5*toClip[1][1]/max(.001,toClip[3][3]+p.z*toClip[2][3]);
  float projectedRadius=reach*projected/px.y;
  float fade=${occlusionFade};
  if(fade<=0.)return 1.;
  float radius=clamp(projectedRadius,3.,90.);
  vec2 dir=vec2(.7071,.7071);
  float sum=0.,weight=0.;
  int samples=fastEffects ? 10 : 20;
  for (int i=0;i<samples;++i) {
    dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
    float t=(float(i)+.5)/float(samples);
    vec2 tap=uv+dir*px*(1.+radius*t*t);
    if(any(greaterThan(abs(tap-.5),vec2(.5))))continue;
    vec3 v=positionAt(tap)-p;
    float dist=max(.0001,length(v));
    float facing=max(0.,dot(n,v)/dist-.06);
    sum+=facing*(1.-smoothstep(.08,1.,dist/reach));
    weight+=1.;
  }
  return mix(1.,clamp(1.-sum*occlusion*3.4/max(1.,weight),.25,1.),fade);
}

vec2 projectPoint(vec3 p) {
  vec4 q=toClip*vec4(p,1.);
  return .5+.5*q.xy/max(.00001,q.w);
}
// March towards the reflected view ray. Accept a front-to-back depth
// crossing only within a small thickness and refine it against scene depth.
vec3 reflectScene(vec3 base,vec3 p,vec3 n) {
  if(sheen.w>0. && (abs((toWorld*vec4(p,1.)).y-sheen.z)>.055 || (mat3(toWorld)*n).y<.9))return base;
  vec3 incident=toClip[3][3]>.5 ? vec3(0.,0.,-1.) : normalize(p);
  vec3 ray=reflect(incident,n);
  if(dot(n,ray)<.025)return base;
  vec3 origin=p+n*max(.012,-p.z*.001);
  float last=0.;
  int steps=fastEffects ? 16 : 32;
  for(int i=1;i<=steps;i++){
    float t=float(i)/float(steps);
    float travel=sheen.y*t*(.2+.8*t);
    vec3 q=origin+ray*travel;
    if(q.z>=-.01)break;
    vec2 tap=projectPoint(q);
    if(any(greaterThanEqual(abs(tap-.5),vec2(.5))))break;
    float diff=positionAt(tap).z-q.z;
    if(diff>=0.) {
      float lo=last,hi=travel;
      for(int j=0;j<5;j++){
        float mid=(lo+hi)*.5;
        vec3 s=origin+ray*mid;
        if(positionAt(projectPoint(s)).z>=s.z)hi=mid;
        else lo=mid;
      }
      q=origin+ray*hi;
      tap=projectPoint(q);
      float gap=positionAt(tap).z-q.z;
      if(gap>max(.06,-p.z*.014)||hi<.045)break;
      vec2 fade=smoothstep(vec2(0.),vec2(.075),.5-abs(tap-.5));
      float strength=sheen.x*fade.x*fade.y*(1.-smoothstep(.65,1.,t));
      strength*=.55+.45*pow(clamp(1.+dot(n,incident),0.,1.),4.);
      return mix(base,textureLod(image,tap,0.).rgb,strength);
    }
    last=travel;
  }
  return base;
}

vec3 scatterMist(vec2 uv,vec3 endPoint,vec3 rgb) {
  vec4 start=unproject*vec4(uv*2.-1.,-1.,1.);
  vec3 origin=start.xyz/start.w;
  vec3 delta=endPoint-origin;
  float len=max(.00001,length(delta));
  int steps=fastEffects ? 8 : 16;
  float stepSize=min(haze.w,len)/float(steps);
  vec3 stride=mat3(toWorld)*delta*(stepSize/len);
  vec3 q=(toWorld*vec4(origin,1.)).xyz+.5*stride;
  float transmittance=1.;
  vec3 scatter=vec3(0.);
  for(int i=0;i<steps;i++){
    float density=haze.x*exp(-max(0.,q.y-haze.y)*haze.z);
    float alpha=1.-exp(-density*stepSize);
    vec3 light=mistTint;
    for(int j=0;j<3;j++){
      if(j>=sourceCount)break;
      vec3 d=q-emitter[j].xyz;
      float r=length(d);
      float a=1.-smoothstep(.55,1.,r/max(.001,emitter[j].w));
      if(cone[j].w>=-1.)a*=smoothstep(cone[j].w,max(cone[j].w+.0001,radiance[j].w),
        dot(d/max(.001,r),cone[j].xyz));
      light+=radiance[j].rgb*(a/(1.+r*r));
    }
    scatter+=light*(alpha*transmittance);
    transmittance*=1.-alpha;
    q+=stride;
  }
  return scatter+rgb*transmittance;
}
`;
