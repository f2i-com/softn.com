// The varnished wood with its lamps, the balls that mirror it, and the lit picture behind the table.
const vertex = `#include <common>
#include <shadowmap_pars_vertex>
varying vec3 vWorld, vUp;
varying vec2 vSpot;
void main() {
  vSpot=uv;
  vUp=normalize(mat3(modelMatrix)*normal);
  vec3 transformedNormal=normalMatrix*normal;
  vec4 worldPosition=modelMatrix*vec4(position,1.);
  vWorld=worldPosition.xyz;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*viewMatrix*worldPosition;
}`
const light = `#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
uniform sampler2D softnSky;
uniform float softnSkyStrength, softnSkyAngle;
uniform sampler2D imageMap, imageMap1, imageMap2;
varying vec3 vWorld, vUp;
varying vec2 vSpot;
vec3 heaven(vec3 r,float rough) {
  vec2 at=vec2((atan(r.z,r.x)+softnSkyAngle)*RECIPROCAL_PI2+.5,asin(clamp(r.y,-1.,1.))*RECIPROCAL_PI+.5);
  return softnSkyStrength*textureLod(softnSky,at,rough*7.).rgb;
}
// All light that falls on a place, by a surface that faces n.
vec3 falling(vec3 n) {
  vec3 sum=heaven(n,1.)*.9;
  #if NUM_DIR_LIGHTS > 0
    float lit=1.;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      if(receiveShadow)lit=getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,directionalLightShadows[0].shadowIntensity,
        directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);
    #endif
    sum+=directionalLights[0].color*lit*max(0.,dot(n,inverseTransformDirection(directionalLights[0].direction,viewMatrix)))*RECIPROCAL_PI;
  #endif
  #if NUM_POINT_LIGHTS > 0
    vec3 here=(viewMatrix*vec4(vWorld,1.)).xyz, up=(viewMatrix*vec4(n,0.)).xyz;
    for(int i=0;i<NUM_POINT_LIGHTS;i++) {
      vec3 to=pointLights[i].position-here;
      float far=length(to), edge=pointLights[i].distance>0. ? pow(clamp(1.-pow(far/pointLights[i].distance,4.),0.,1.),2.) : 1.;
      sum+=pointLights[i].color*max(0.,dot(up,to/far))*edge/max(.05,far*far)*RECIPROCAL_PI;
    }
  #endif
  return sum;
}
// Two long lamps under the ceiling of the hall.
vec3 tubes(vec3 from,vec3 r,float soft) {
  if(r.y<.02)return vec3(0.);
  vec3 p=from+r*(11./r.y);
  vec2 a=vec2(abs(abs(p.x)-3.4)-.55,abs(p.z+1.)-6.);
  return vec3(1.,.95,.87)*(1.-smoothstep(-soft,soft,max(a.x,a.y)));
}
`
export const wood = {
  vertex,
  fragment: light + `uniform vec4 spot;
uniform float gloss;
void main() {
  vec2 at=(vWorld.xz-spot.xy)/spot.zw;
  vec3 art=texture2D(imageMap,at).rgb, V=normalize(cameraPosition-vWorld), n=vec3(0.,1.,0.);
  // Which lamp is nearest, and how far it is to the edge of its window.
  int lamp=int(texelFetch(imageMap1,ivec2(clamp(at,0.,.9999)*256.),0).r*255.)/4;
  float edge=(texture2D(imageMap1,at).g-.5)*.8, inside=1.-smoothstep(-.006,.006,edge);
  vec3 lit=texelFetch(imageMap2,ivec2(lamp,0),0).rgb;
  lit*=lit;
  vec3 seen=art*falling(n);
  // A window glows, and the varnish around it a little.
  seen=mix(seen,seen*.75+lit*(.45+art)*2.9,inside);
  seen+=lit*(art*.9+.06)*exp(-max(0.,edge)*9.)*.85*(1.-inside);
  // Varnish: it mirrors more the flatter one looks at it.
  vec3 r=reflect(-V,n);
  float mirror=.035+.965*pow(1.-clamp(dot(n,V),0.,1.),5.);
  seen+=(heaven(r,.12)+tubes(vWorld,r,1.8)*1.1)*mirror*gloss;
  gl_FragColor=vec4(seen,1.);
  #include <colorspace_fragment>
}`,
}
export const ball = {
  vertex,
  fragment: light + `
void main() {
  vec3 n=normalize(vUp), V=normalize(cameraPosition-vWorld), r=reflect(-V,n), seen;
  float rim=pow(1.-clamp(dot(n,V),0.,1.),5.);
  if(r.y<0.) {
    // Steel shows the table around it. What is far away on it lies in the dark of the rails.
    vec3 p=vWorld+r*(vWorld.y/max(.02,-r.y));
    vec2 at=vec2((p.x+2.5)/5.,(p.z+5.3)/10.6);
    float on=step(0.,at.x)*step(at.x,1.)*step(0.,at.y)*step(at.y,1.);
    float near=exp(-length(p-vWorld)*.32);
    // Under the ball is its own shadow.
    float dark=smoothstep(.02,.30,length(p.xz-vWorld.xz));
    seen=mix(vec3(.03,.034,.05),textureLod(imageMap,at,1.).rgb*(falling(vec3(0.,1.,0.))*1.5+.12)*dark,on*near);
  } else {
    // Above it hang the lamps of the hall, bright enough that nobody loses it.
    vec3 p=vWorld+r*(9./max(.05,r.y));
    float lamp=1.-smoothstep(-.8,.8,max(abs(p.x+.3)-3.2,abs(p.z-2.)-6.5));
    seen=heaven(r,.05)*1.4+vec3(.10,.11,.14)+vec3(1.,.97,.92)*lamp*1.9;
  }
  // The rails stand around it at the height of its middle.
  float rise=(r.y-.03)/.07, wall=exp(-rise*rise);
  seen=mix(seen,vec3(.20,.21,.24)*(.4+.6*abs(r.x)),wall*.8);
  seen*=mix(vec3(.93,.95,1.),vec3(1.),rim);
  #if NUM_POINT_LIGHTS > 0
    vec3 here=(viewMatrix*vec4(vWorld,1.)).xyz, way=(viewMatrix*vec4(r,0.)).xyz;
    for(int i=0;i<NUM_POINT_LIGHTS;i++) {
      vec3 to=pointLights[i].position-here;
      seen+=pointLights[i].color*pow(max(0.,dot(way,normalize(to))),90.)/max(.3,dot(to,to))*.8;
    }
  #endif
  gl_FragColor=vec4(seen,1.);
  #include <colorspace_fragment>
}`,
}
/** Dark tiles, with the light of the machines on them. */
export const hall = {
  vertex,
  fragment: light + `
void main() {
  vec3 V=normalize(cameraPosition-vWorld), n=vec3(0.,1.,0.), r=reflect(-V,n);
  vec2 at=vWorld.xz/3.4, cell=floor(at), in_=abs(fract(at)-.5);
  float odd=mod(cell.x+cell.y,2.), grey=fract(sin(dot(cell,vec2(12.7,41.3)))*917.);
  vec3 tile=mix(vec3(.020,.026,.055),vec3(.075,.080,.115),odd)*(.85+.3*grey);
  float joint=smoothstep(.488,.494,max(in_.x,in_.y));
  // Each machine throws the light of its picture and its table on the floor.
  vec3 glow=vec3(0.);
  for(int i=-1;i<2;i++) {
    vec2 p=vWorld.xz-vec2(float(i)*9.4,0.);
    vec3 tone=i==0 ? vec3(1.,.42,.22) : i<0 ? vec3(.24,.55,1.) : vec3(.25,1.,.72);
    glow+=tone*exp(-dot(p*vec2(.20,.12),p*vec2(.20,.12)))*.5+tone*exp(-length(p-vec2(0.,8.))*.42)*.9;
  }
  vec3 seen=tile*(falling(n)*.5+glow*1.6)*(1.-.7*joint);
  float mirror=.05+.95*pow(1.-clamp(dot(n,V),0.,1.),5.);
  seen+=(tubes(vWorld,r,1.4)*.5+glow*.10+heaven(r,.4)*.5)*mirror*(1.-.6*joint);
  gl_FragColor=vec4(seen,1.);
  #include <colorspace_fragment>
}`,
}
/** The picture on the box: glass with lamps behind it. */
export const glass = {
  vertex,
  fragment: light + `uniform float power, flash;
void main() {
  vec3 art=texture2D(imageMap,vec2(vSpot.x,1.-vSpot.y)).rgb, V=normalize(cameraPosition-vWorld);
  float lamps=.80+.20*cos((vSpot.x-.5)*9.)*cos((vSpot.y-.5)*7.);
  gl_FragColor=vec4(art*power*lamps*(1.+flash)+tubes(vWorld,reflect(-V,normalize(vUp)),.8)*.12,1.);
  #include <colorspace_fragment>
}`,
}
