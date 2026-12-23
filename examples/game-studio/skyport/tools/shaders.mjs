// Rock, the sea of clouds and the clouds over it. The script gives rock and clouds their places as instances.
import { surfaceLight, surfaceVertexPars } from '../../arcade/src/surface.js'

/** Noise from the picture `imageMap`: clouds in red, cushions in green, grains in blue, dots in alpha. */
const three = `
uniform sampler2D imageMap;
vec4 around(vec3 p,vec3 w) { return texture2D(imageMap,p.zy)*w.x+texture2D(imageMap,p.xz)*w.y+texture2D(imageMap,p.xy)*w.z; }
`
/** Stone in layers, with grass and moss where it is flat, and snow or rain if there is any. */
export const stone = {
  uniforms: { snow: 0, wet: 0, moss: [0.12, 0.16, 0.05], tint: [1, 1, 1], floor: -20, haze: [0.8, 0.85, 0.9], foam: [0.6, 0.65, 0.7] },
  vertex: `${surfaceVertexPars}
varying vec3 vShape; varying vec3 vStone;
void main() {
  mat4 put=modelMatrix;
  #ifdef USE_INSTANCING
    put=modelMatrix*instanceMatrix;
  #endif
  vec4 worldPosition=put*vec4(position,1.);
  vShape=normalize(mat3(put)*(normal/vec3(dot(put[0].xyz,put[0].xyz),dot(put[1].xyz,put[1].xyz),dot(put[2].xyz,put[2].xyz))));
  vec3 transformedNormal=normalize((viewMatrix*vec4(vShape,0.)).xyz);
  vWorld=worldPosition.xyz; vStone=worldPosition.xyz+put[3].xyz*.37;
  vec4 mvPosition=viewMatrix*worldPosition;
  vSeen=mvPosition.xyz;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*mvPosition;
}`,
  fragment: `${surfaceLight}
uniform vec3 moss, tint, haze, foam; uniform float snow, wet, floor;
varying vec3 vShape; varying vec3 vStone;
${three}
float high(vec3 p,vec3 w) {
  vec4 a=around(p*.093,w), b=around(p*.31+.3,w);
  // Layers bend a little, and cracks go through them.
  float layer=texture2D(imageMap,vec2(p.y*.21+a.r*.22,p.x*.012+p.z*.009)).r;
  return a.r*.5+b.r*.24+layer*.55+b.g*.12-smoothstep(.12,.0,abs(b.r-.48))*.10;
}
void main() {
  vec3 N=normalize(vShape), V=normalize(cameraPosition-vWorld), w=pow(abs(N),vec3(4.)); w/=w.x+w.y+w.z;
  float far=length(vSeen), e=.05+far*.002, h=high(vStone,w);
  vec3 grow=vec3(high(vStone+vec3(e,0.,0.),w),high(vStone+vec3(0.,e,0.),w),high(vStone+vec3(0.,0.,e),w))-h;
  grow-=N*dot(grow,N);
  vec3 n=normalize(N-grow/e*.22*exp(-far*.006));
  vec4 fine=around(vStone*.87+.17,w);
  float a=around(vStone*.05+.5,w).r;
  vec3 base=mix(vec3(.17,.155,.145),vec3(.36,.325,.29),smoothstep(.35,1.05,h+fine.r*.25));
  base=mix(base,vec3(.30,.22,.155),smoothstep(.5,.72,a)*.55);
  base*=tint*(.82+.3*fine.r);
  float open=mix(.6,1.,smoothstep(.42,.95,h)), rough=.86;
  // Grass and moss hold on where it is flat.
  float flat_=smoothstep(.62,.86,n.y+(fine.g-.5)*.32+(a-.5)*.5);
  vec3 green=moss*(.55+1.1*fine.g)*mix(vec3(1.),vec3(1.5,1.22,.7),smoothstep(.45,.7,a));
  base=mix(base,green,flat_*.92);
  n=normalize(mix(n,normalize(n+(fine.rbg-.5)*.5),flat_));
  float white=snow*smoothstep(.35,.75,n.y+(fine.r-.5)*.4);
  base=mix(base,vec3(.82,.86,.92),white); rough=mix(rough,.6,white);
  base*=mix(1.,.55,wet); rough=mix(rough,.34,wet*.8);
  open*=mix(.55,1.,smoothstep(-30.,-1.,vWorld.y-floor-22.));
  vec3 seen=lit(base,n,N,V,rough,0.,open);
  // Clouds wash around the foot.
  float mist=smoothstep(7.,-6.,vWorld.y-floor+(texture2D(imageMap,vWorld.xz*.02+vWorld.y*.03).r-.5)*9.);
  gl_FragColor=aired(mix(seen,foam,mist));
  gl_FragColor.rgb=mix(gl_FragColor.rgb,haze,.72*(1.-exp(-max(0.,far-22.)*.0042)));
  #include <colorspace_fragment>
}`,
}
/** The clouds below: heaps that slowly drift. \`way\` is the direction of the sun and \`glow\` its light. */
export const sea = {
  uniforms: { drift: 0, way: [0, 1, 0], glow: [1, 0.9, 0.8], shade: [0.5, 0.6, 0.8], haze: [0.8, 0.85, 0.9], flash: 0 },
  vertex: `
uniform sampler2D imageMap; uniform float drift;
varying vec3 vWorld; varying float vHigh;
float heap(vec2 p) {
  vec2 q=p+drift*vec2(1.,.25);
  float a=textureLod(imageMap,q*.0016,1.).r, b=textureLod(imageMap,q*.0029+.37,1.).g, c=textureLod(imageMap,q*.0083+a*.05,1.).g;
  return a*13.+b*7.*(.4+a)+c*2.6;
}
void main() {
  vec4 at=modelMatrix*vec4(position,1.);
  float far=length(at.xyz-cameraPosition), near=smoothstep(1500.,120.,far);
  vHigh=heap(at.xz);
  at.y+=(vHigh-12.)*mix(.55,1.,near);
  vWorld=at.xyz;
  gl_Position=projectionMatrix*viewMatrix*at;
}`,
  fragment: `
uniform sampler2D imageMap; uniform float drift, flash; uniform vec3 way, glow, shade, haze;
varying vec3 vWorld; varying float vHigh;
float heap(vec2 p) {
  vec2 q=p+drift*vec2(1.,.25);
  float a=texture2D(imageMap,q*.0016).r, b=texture2D(imageMap,q*.0029+.37).g, c=texture2D(imageMap,q*.0083+a*.05).g, d=texture2D(imageMap,q*.027+c*.03).g, f=texture2D(imageMap,q*.061).r;
  return a*13.+b*7.*(.4+a)+c*2.6+d*.75+f*.35;
}
void main() {
  vec3 V=normalize(cameraPosition-vWorld);
  float far=length(cameraPosition-vWorld), e=.7+far*.006, h=heap(vWorld.xz);
  vec2 g=vec2(heap(vWorld.xz+vec2(e,0.)),heap(vWorld.xz+vec2(0.,e)))-h;
  vec3 n=normalize(vec3(-g.x/e,.8,-g.y/e));
  // Light goes into a cloud and comes out again beside, so its shaded side is not dark.
  float side=dot(n,way), low=smoothstep(4.,21.,h), lee=0.;
  for(int i=1;i<4;i++) { float s=float(i)*7.; lee=max(lee,(heap(vWorld.xz+way.xz*s)-h-max(way.y,.12)*s*1.1)/(4.+s*.25)); }
  float lit=(.12+.88*smoothstep(-.25,1.,side))*mix(1.,.22,clamp(lee,0.,1.))*mix(.5,1.,low);
  float back=pow(clamp(dot(-V,way),0.,1.),5.);
  vec3 seen=shade*(.45+.4*n.y)*mix(.5,1.,low)+glow*lit*.62*(1.+.9*back*low);
  seen+=flash*vec3(.8,.9,1.4)*smoothstep(.35,.75,texture2D(imageMap,vWorld.xz*.0011+.2).r);
  float air=1.-exp(-far*far*2.1e-6-far*.0004);
  gl_FragColor=vec4(mix(seen,haze,air),1.);
  #include <colorspace_fragment>
}`,
}
/** A cloud as a picture that always faces the camera. \`at\` has its middle and its size, \`kind\` which picture, and how far the air covers it. */
export const cloud = {
  uniforms: { way: [0, 1, 0], glow: [1, 0.9, 0.8], shade: [0.5, 0.6, 0.8], haze: [0.8, 0.85, 0.9], flash: 0 },
  vertex: `
#ifdef USE_INSTANCING
attribute vec4 kind;
#else
#define kind vec4(0.,.2,1.,0.)
#endif
varying vec2 vUv2; varying vec4 vKind; varying float vFar;
void main() {
  mat4 put=modelMatrix;
  #ifdef USE_INSTANCING
    put=modelMatrix*instanceMatrix;
  #endif
  vec4 seen=viewMatrix*vec4(put[3].xyz,1.);
  seen.xy+=position.xy*vec2(length(put[0].xyz)*sign(kind.z),length(put[1].xyz));
  vUv2=vec2(position.x+.5,position.y+.5); vKind=kind; vFar=-seen.z;
  gl_Position=projectionMatrix*seen;
}`,
  fragment: `
uniform sampler2D imageMap; uniform vec3 way, glow, shade, haze; uniform float flash;
varying vec2 vUv2; varying vec4 vKind; varying float vFar;
void main() {
  float k=floor(vKind.x+.5); vec2 cell=vec2(mod(k,2.),floor(k/2.+.01));
  vec4 a=texture2D(imageMap,(cell+clamp(vUv2,.004,.996))/vec2(2.,3.));
  if(a.a<.01)discard;
  vec3 e=normalize((viewMatrix*vec4(way,0.)).xyz);
  e.x*=sign(vKind.z);
  float side=e.x>0. ? a.g : a.b, up=a.r, back=clamp(-e.z,0.,1.);
  float lit=mix(up,side,clamp(abs(e.x)*1.25,0.,.85))*.95+.08;
  // Against the sun the edges glow and the middle is grey.
  lit=mix(lit,.30*up+1.5*pow(1.-a.a,1.4),back*.72);
  vec3 seen=shade*(.42+.6*up)+glow*lit*.84+flash*vKind.w*vec3(.8,.9,1.4)*up;
  gl_FragColor=vec4(mix(seen,haze,clamp(vKind.y,0.,1.)),smoothstep(.0,.85,a.a)*abs(vKind.z));
  #include <colorspace_fragment>
}`,
}
