// How the ground, the water, the marbles and the wood look. The pictures come from art.mjs.
import { surfaceLight, surfaceVertex, surfaceVertexPars } from '../../arcade/src/surface.js'

const heights = `
uniform highp sampler2D imageMap;
float dot16(ivec2 i) { vec4 t=texelFetch(imageMap,clamp(i,ivec2(0),ivec2(287,191)),0); return (t.r*65280.+t.g*255.)/65535.*4.-1.2; }
/** The ground at a place on the tray. The height is kept in two bytes, which nobody but us can mix. */
float high(vec2 p) {
  vec2 at=(p+vec2(9.,6.))*16.-.5, f=fract(at); ivec2 i=ivec2(floor(at));
  return mix(mix(dot16(i),dot16(i+ivec2(1,0)),f.x),mix(dot16(i+ivec2(0,1)),dot16(i+ivec2(1,1)),f.x),f.y);
}
vec2 onMap(vec2 p) { return (p+vec2(9.,6.))/vec2(18.,12.); }
vec2 hash2(vec2 c) { vec3 q=fract(vec3(c.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
`
const plain = `${surfaceVertexPars}
varying vec3 vOwn, vUp;
void main() {
  vec3 place=position;
  vOwn=position; vUp=normalize(mat3(modelMatrix)*normal);
  ${surfaceVertex}
}`
export const ground = {
  uniforms: { kind: 0, mossLow: '#2b4512', mossHigh: '#8fae3c', still: 0, sunward: [0.4, 0.8, 0.4], sunTint: '#ffffff', ball0: [0, -9, 0, 0], ball1: [0, -9, 0, 0], ball2: [0, -9, 0, 0], tint0: '#ffffff', tint1: '#ffffff', tint2: '#ffffff', warm: 0 },
  vertex: `${heights}${surfaceVertexPars}
void main() {
  vec2 at=(modelMatrix*vec4(position,1.)).xz;
  vec3 place=vec3(position.x,high(at)-modelMatrix[3].y,position.z);
  ${surfaceVertex}
}`,
  fragment: `${surfaceLight}${heights}
uniform sampler2D imageMap1, imageMap2;
uniform float time, kind, still, warm;
uniform vec3 mossLow, mossHigh, sunward, sunTint, tint0, tint1, tint2;
uniform vec4 ball0, ball1, ball2;
/** Flat stones that fit together: how far it is to the joint, which way, and which stone. */
float stones(vec2 p,out vec2 way,out vec2 who) {
  vec2 c=floor(p), f=p-c, best=vec2(0.); float near=9., edge=9.;
  for(int j=-1;j<2;j++)for(int i=-1;i<2;i++) { vec2 g=vec2(i,j), r=g+.16+.68*hash2(c+g)-f; float d=dot(r,r); if(d<near){near=d;best=r;who=c+g;} }
  for(int j=-1;j<2;j++)for(int i=-1;i<2;i++) { vec2 g=vec2(i,j), r=g+.16+.68*hash2(c+g)-f, w=r-best; if(dot(w,w)>1e-4){ float d=dot(.5*(best+r),normalize(w)); if(d<edge){edge=d;way=normalize(w);} } }
  return edge;
}
float cushion(vec2 p) { return texture2D(imageMap2,p*.19).g*.62+texture2D(imageMap2,p*.71+.31).g*.24+texture2D(imageMap2,p*2.3).r*.14; }
float pebbles(vec2 p) { return max(texture2D(imageMap2,p*.17).b,texture2D(imageMap2,p*.17+.37).b*.86)*.8+texture2D(imageMap2,p*.9).r*.2; }
float rakes(vec2 p) {
  float d=texture2D(imageMap1,onMap(p)).b*2., ring=smoothstep(1.02,.94,d);
  return .5+.5*mix(cos((p.y+.03*sin(p.x*.8))*38.),cos(d*38.),ring);
}
vec3 bump(vec3 N,vec2 way,float k) { return normalize(N-vec3(way.x,0.,way.y)*k); }
/** A glass marble gathers the light behind it in one bright spot. */
vec3 gathered(vec4 ball,vec3 tint,vec3 p) {
  vec3 w=ball.xyz-p; float s=dot(w,sunward);
  if(s<0. || ball.w<.5)return vec3(0.);
  float d=length(w-sunward*s)/.3;
  return tint*(exp(-d*d*11.)*2.6+exp(-pow((d-.62)/.16,2.))*.5+.16)*smoothstep(1.02,.86,d)*smoothstep(1.6,.4,s);
}
void main() {
  vec2 p=vWorld.xz, m=onMap(p); vec4 A=texture2D(imageMap,m), B=texture2D(imageMap1,m);
  vec2 slope=B.rg*2.-1.004; vec3 N=normalize(vec3(slope.x,sqrt(max(.02,1.-dot(slope,slope))),slope.y)), V=normalize(cameraPosition-vWorld), n=N;
  float far=length(vSeen), fine=smoothstep(46.,20.,far), cloud=texture2D(imageMap2,p*.043).r, dust=texture2D(imageMap2,p*1.9).r, y=vWorld.y;
  float path=A.b*2.-1.+(texture2D(imageMap2,p*.22).r-.5)*.16, open=A.a, rough=.9, fuzz=0.;
  vec3 base; vec2 e=vec2(.022,0.);
  // What grows or lies between the paths.
  if(kind<.5) {
    float h=cushion(p); vec2 g=vec2(cushion(p+e)-h,cushion(p+e.yx)-h)/e.x;
    n=bump(N,g,.075);
    float tip=smoothstep(.25,.95,h+(cloud-.5)*.5+(dust-.5)*.22);
    base=mix(mossLow,mossHigh,tip*tip*.92+.04)*(.72+.5*texture2D(imageMap2,p*3.7).r);
    base=mix(base,mossHigh*vec3(1.15,1.02,.7),smoothstep(.55,.85,texture2D(imageMap2,p*.057+.4).r)*.45);
    open*=.35+.65*smoothstep(.12,.7,h); fuzz=1.;
  } else if(kind<1.5) {
    float h=pebbles(p); vec2 g=vec2(pebbles(p+e*.5)-h,pebbles(p+e.yx*.5)-h)/(e.x*.5);
    n=bump(N,g,.035); base=mix(vec3(.10,.10,.095),vec3(.36,.345,.31),h)*(.62+.76*texture2D(imageMap2,p*.83+.2).r)*(.75+.5*cloud); open*=.45+.55*h; rough=.82;
    // Along the fences it is damp, and moss has begun to grow.
    float damp=smoothstep(.62,.16,B.b*2.+(cloud-.5)*.9+(dust-.5)*.25);
    if(damp>0.) { float c=cushion(p); vec2 k=vec2(cushion(p+e)-c,cushion(p+e.yx)-c)/e.x; n=normalize(mix(n,bump(N,k,.06),damp)); base=mix(base,mix(mossLow,mossHigh,smoothstep(.3,1.,c))*(.7+.5*texture2D(imageMap2,p*3.7).r),damp); fuzz=damp; }
  } else if(kind<2.5) {
    float h=rakes(p); vec2 g=vec2(rakes(p+e)-h,rakes(p+e.yx)-h)/e.x;
    n=bump(N,g+(vec2(texture2D(imageMap2,p*3.1).a,texture2D(imageMap2,p*3.1+.5).a)-.5)*5.*fine,.019);
    base=vec3(.60,.52,.40)*(.84+.22*h)*(.86+.28*texture2D(imageMap2,p*2.7).a)*(.92+.16*cloud); open*=.62+.38*h; rough=.92;
  } else {
    float h=texture2D(imageMap2,p*.13).r*.7+texture2D(imageMap2,p*.6).r*.3; vec2 g=vec2(texture2D(imageMap2,(p+e)*.13).r-texture2D(imageMap2,p*.13).r,texture2D(imageMap2,(p+e.yx)*.13).r-texture2D(imageMap2,p*.13).r)/e.x;
    n=bump(N,g,.12); base=mix(vec3(.70,.76,.88),vec3(.90,.93,.97),h); rough=.62; open=.35+.65*open;
    base+=step(.985,texture2D(imageMap2,p*2.1).a)*fine*.8;
  }
  // Steep places are earth and roots.
  float steep=smoothstep(.80,.62,N.y);
  if(kind<2.5||y<-.1) { vec3 earth=mix(vec3(.10,.070,.045),vec3(.27,.20,.13),texture2D(imageMap2,vec2(p.x+p.y,y*2.4)*.45).r); base=mix(base,earth,steep*(kind<.5?.72:1.)); fuzz*=1.-steep; }
  // Paths are flat stones, and moss or snow lies in their joints.
  float on=smoothstep(.05,-.03,path);
  if(on>0.) {
    vec2 way, who; vec2 bent=(vec2(texture2D(imageMap2,p*.11).r,texture2D(imageMap2,p*.11+.5).r)-.5)*.42; float edge=stones(p*1.18+bent,way,who); vec2 id=hash2(who+3.);
    float worn=texture2D(imageMap2,p*.31+id).r, whole=smoothstep(.014,.04,edge-.022*texture2D(imageMap2,p*.6).r);
    vec3 stone=mix(mix(vec3(.20,.21,.22),vec3(.41,.365,.30),id.x),vec3(.26,.30,.32),step(.72,id.y))*(.60+.40*id.y+.45*worn)*(.80+.34*texture2D(imageMap2,p*1.7).a);
    stone=mix(stone,mossHigh*.55,smoothstep(.60,.86,texture2D(imageMap2,p*.09+.7).r+worn*.22)*.55*step(kind,2.5));
    vec3 joint=kind>2.5 ? vec3(.72,.78,.88) : mix(vec3(.10,.085,.06),mossLow*1.25,.65*smoothstep(.35,.7,cloud+dust*.4));
    vec3 s=bump(N,way,-.75*smoothstep(.12,.03,edge)); s=bump(s,(vec2(worn,texture2D(imageMap2,p*.31+id+.02).r)-worn)*3.,.4);
    float lying=kind>2.5 ? smoothstep(.62,.78,texture2D(imageMap2,p*.15+.2).r) : 0.;
    base=mix(base,mix(mix(joint,stone,whole),vec3(.86,.90,.96),lying),on); n=normalize(mix(n,s,on*(1.-lying))); rough=mix(rough,mix(.95,.58,whole),on); fuzz*=1.-on*whole; open=mix(open,A.a*mix(.45,1.,whole),on);
  }
  // Under water lie dark pebbles, and what is deeper is seen through more of it.
  float deep=-.24-y;
  if(deep>-.07 && still<.5) { float wet=smoothstep(-.07,.0,deep); base*=1.-.42*wet; rough=mix(rough,.34,wet*(1.-fuzz*.6)); }
  if(deep>0.) {
    float h=pebbles(p*.8); base=mix(base*.8,mix(vec3(.10,.095,.075),vec3(.36,.33,.26),h),smoothstep(.02,.2,deep)); n=normalize(mix(n,N,.6)); fuzz=0.;
    vec2 q=p*.16; float t=time*.03, c=min(texture2D(imageMap2,q+vec2(t,t*.6)).g,texture2D(imageMap2,q*1.17-vec2(t*.8,-t)+.4).g);
    base*=(1.+2.4*pow(1.-c,5.)*(1.-still)*smoothstep(.8,.1,deep))*exp(-deep*vec3(2.3,1.15,1.05));
  }
  vec3 seen=lit(base,n,N,V,rough,0.,open);
  // Moss is a fur: its tips catch the light from every side.
  if(fuzz>0.) { float rim=pow(1.-max(0.,dot(N,V)),2.); seen+=fuzz*open*(mossHigh*(.10+.55*rim)*heaven(vec3(0.,1.,0.),.8)*.5+mossHigh*sunTint*.05*pow(max(0.,dot(normalize(V+sunward*.6),n)),2.)); }
  vec3 more=gathered(ball0,tint0,vWorld)+gathered(ball1,tint1,vWorld)+gathered(ball2,tint2,vWorld);
  seen+=(base+.03)*more*sunTint*max(.1,dot(n,sunward));
  gl_FragColor=aired(seen);
  #include <colorspace_fragment>
}`,
}
export const water = {
  uniforms: { frozen: 0, murk: '#16302a', ring: [0, 0, -9, 0], ring1: [0, 0, -9, 0], thin0: [0, 0, 0, 0], thin1: [0, 0, 0, 0], thin2: [0, 0, 0, 0], thin3: [0, 0, 0, 0] },
  vertex: plain,
  fragment: `${surfaceLight}${heights}
uniform sampler2D imageMap2;
uniform float time, frozen;
uniform vec3 murk;
uniform vec4 ring, ring1, thin0, thin1, thin2, thin3;
vec2 waves(vec2 p) {
  vec2 a=p*.09+vec2(time*.012,time*.007), b=p*.14-vec2(time*.009,-time*.013); float e=.004;
  return vec2(texture2D(imageMap2,a+vec2(e,0.)).r-texture2D(imageMap2,a-vec2(e,0.)).r,texture2D(imageMap2,a+vec2(0.,e)).r-texture2D(imageMap2,a-vec2(0.,e)).r)
    +vec2(texture2D(imageMap2,b+vec2(e,0.)).r-texture2D(imageMap2,b-vec2(e,0.)).r,texture2D(imageMap2,b+vec2(0.,e)).r-texture2D(imageMap2,b-vec2(0.,e)).r);
}
vec2 circle(vec4 r,vec2 p) {
  float t=time-r.z; if(t<0.||t>4.)return vec2(0.);
  vec2 w=p-r.xy; float d=length(w)+1e-3, front=d-t*1.5;
  return w/d*sin(front*11.)*exp(-front*front*2.4)*r.w*exp(-t*1.1)*.5;
}
/** Cracks run out from where a marble has been too long. Below 1 the ice still holds, above 1 there is a hole. */
vec3 worn(vec4 t,vec2 p) {
  if(t.z<=0.)return vec3(0.);
  vec2 w=p-t.xy; float d=length(w)/t.z, a=atan(w.y,w.x); if(d>1.5)return vec3(0.);
  float jag=.10*texture2D(imageMap2,vec2(a*.35,t.x*.1)).r, line=abs(fract(a*1.114+.16*texture2D(imageMap2,w*.3).r*4.)-.5), turn=abs(fract(d*3.3+a*.32)-.5);
  float crack=max(smoothstep(.05,.0,line*d),smoothstep(.06,.0,turn)*step(.2,d))*smoothstep(t.w*1.25,t.w*.7,d)*step(.02,t.w);
  return vec3(smoothstep(1.02,.9,d+jag),crack*step(d,1.02),t.w>1.5 ? smoothstep(.98,.94,d+jag*1.6) : 0.);
}
void main() {
  vec2 p=vWorld.xz; float ground=high(p), deep=vWorld.y-ground; if(deep<=0.)discard;
  vec3 V=normalize(cameraPosition-vWorld), up=vec3(0.,1.,0.), n; vec4 seen;
  if(frozen<.5) {
    vec2 g=waves(p)*.55+circle(ring,p)+circle(ring1,p); n=normalize(vec3(-g.x,1.,-g.y));
    float F=.02+.98*pow(1.-max(0.,dot(n,V)),5.), body=1.-exp(-deep*1.5), shore=smoothstep(.075,.0,deep);
    vec3 light=lit(vec3(0.),n,up,V,.05,0.,1.), glow=murk*(heaven(up,.8)+ambientLightColor*.3)*1.1;
    float a=clamp(F+body*.62+shore*.22,0.,1.);
    seen=vec4((light+glow*body*.62+heaven(up,.7)*shore*.10)/max(.03,a),a);
  } else {
    vec3 k=max(max(worn(thin0,p),worn(thin1,p)),max(worn(thin2,p),worn(thin3,p)));
    float cloud=texture2D(imageMap2,p*.05).r, frost=smoothstep(.42,.86,cloud+texture2D(imageMap2,p*.4).r*.24), vein=smoothstep(.93,1.,1.-abs(texture2D(imageMap2,p*.035+.3).r-.5)*3.2);
    vec2 g=vec2(texture2D(imageMap2,p*.21).r,texture2D(imageMap2,p*.21+.5).r)-.5; n=normalize(vec3(g.x*.10,1.,g.y*.10));
    float shore=smoothstep(.5,.05,deep), snow=clamp(frost*.55+shore,0.,1.)*(1.-k.x*.85);
    vec3 base=mix(vec3(.20,.34,.41),vec3(.80,.86,.94),clamp(snow+vein*.35+k.y*.9,0.,1.)); base=mix(base,vec3(.075,.17,.23),k.x*(1.-k.y)*.8);
    vec3 light=lit(base,n,up,V,mix(.10,.6,snow),0.,1.);
    if(k.z>.5) { light=lit(vec3(0.),up,up,V,.05,0.,1.)+murk*.2; }
    seen=vec4(light,mix(.86,1.,snow)*(k.z>.5 ? .55 : 1.)*(1.-.22*k.x));
  }
  gl_FragColor=vec4(aired(seen.rgb).rgb,seen.a);
  #include <colorspace_fragment>
}`,
}
export const glass = {
  uniforms: { inner: '#1f6fd0', outer: '#f3f6fa', under: '#4d5b22', beside: '#8d877a', style: 0 },
  vertex: `${surfaceVertexPars}
varying vec3 vOwn, vUp, vMiddle; varying mat3 vTurn;
void main() {
  vec3 place=position; vMiddle=modelMatrix[3].xyz;
  mat3 m=mat3(modelMatrix); vTurn=transpose(mat3(normalize(m[0]),normalize(m[1]),normalize(m[2])));
  vUp=normalize(m*normal);
  ${surfaceVertex}
}`,
  fragment: `${surfaceLight}
uniform sampler2D imageMap;
uniform vec3 inner, outer, under, beside; uniform float style;
varying vec3 vUp, vMiddle; varying mat3 vTurn;
const float R=.3;
/** Ribbons of coloured glass that are wound around an axis. */
vec4 ribbon(vec3 q) {
  float r=length(q.xz), a=atan(q.x,q.z)+q.y*(style<1.5 ? 2.6 : 4.4), ends=smoothstep(.86,.62,abs(q.y));
  if(style<.5) { float w=smoothstep(.90,.985,abs(cos(a*1.5)))*smoothstep(.62,.54,r)*ends; return vec4(mix(outer,inner,smoothstep(.60,.44,r)),w*6.); }
  if(style<1.5) { float w=smoothstep(.45,.8,cos(a*3.))*smoothstep(.03,.0,abs(r-.62)-.03)*ends, core=smoothstep(.16,.1,r)*ends; return vec4(mix(inner,outer,core),max(w,core)*3.8); }
  if(style<2.5) { float w=(smoothstep(.8,.96,cos(a*2.))+smoothstep(.9,.98,cos(a*2.+3.14)))*smoothstep(.70,.62,r)*ends; return vec4(mix(inner,outer,step(0.,-cos(a*2.))),w*3.2); }
  float s=texture2D(imageMap,q.xz*.22+q.y*.13).r*.6+texture2D(imageMap,q.zy*.4+.3).r*.4; return vec4(mix(inner,outer,smoothstep(.56,.72,s)),smoothstep(.42,.6,s)*1.7);
}
void main() {
  vec3 n=normalize(vUp), V=normalize(cameraPosition-vWorld), I=-V, t=refract(I,n,1./1.47); float across=max(0.,-dot(t,n))*2.;
  vec3 way=vTurn*t, q=vTurn*n, lampOn=vec3(0.); vec4 got=vec4(0.); float dl=across/14.;
  vec3 sky=heaven(vec3(0.,1.,0.),.8), skylight=sky+ambientLightColor*.3;
  #if NUM_DIR_LIGHTS > 0
    vec3 L=normalize((vec4(directionalLights[0].direction,0.)*viewMatrix).xyz); lampOn=directionalLights[0].color*RECIPROCAL_PI;
  #else
    vec3 L=vec3(0.,1.,0.);
  #endif
  for(int i=0;i<14;i++) {
    vec3 s=q+way*dl*(float(i)+.5); vec4 c=ribbon(s); float a=1.-exp(-c.a*dl*5.);
    vec3 shine=c.rgb*(skylight*.85+lampOn*(.55+.45*dot(normalize(s+1e-4),vTurn*L)));
    got+=(1.-got.a)*vec4(shine*a,a);
  }
  // What stands behind the marble is seen in it upside down.
  vec3 leave=n+t*across, o=refract(t,-leave,1.47), behind;
  if(dot(o,o)<.1)o=reflect(t,-leave);
  vec3 floor_=mix(beside,under,smoothstep(.0,.55,length(o.xz)*-o.y+.1));
  behind=o.y>.0 ? heaven(o,.25)*.9 : floor_*(skylight*.75+lampOn*max(0.,L.y)*.75)*mix(.55,1.05,smoothstep(.0,-.8,o.y));
  behind*=exp(-across*(1.-mix(outer,inner,.35))*.22);
  // The light that the marble has gathered fills its lower side.
  behind+=lampOn*mix(outer,inner,.4)*pow(max(0.,dot(leave,-L)),6.)*1.6;
  vec3 seen=mix(behind,got.rgb/max(.001,got.a),got.a*.94);
  float F=.04+.96*pow(1.-max(0.,dot(n,V)),5.);
  vec3 r=reflect(I,n); seen=seen*(1.-F)+lit(vec3(0.),n,n,V,.035,0.,1.)*1.1;
  // A window of paper is mirrored in it.
  vec3 w=normalize(vec3(-.52,.72,.46)); vec3 u=normalize(cross(vec3(0.,1.,0.),w)), v=cross(w,u); vec2 pane=vec2(dot(r,u),dot(r,v))/max(.01,dot(r,w));
  float inside=smoothstep(.02,.0,max(abs(pane.x)-.2,abs(pane.y)-.26)), bars=step(.012,abs(pane.x))*step(.012,abs(abs(pane.y)-.09));
  seen+=sky*inside*bars*step(0.,dot(r,w))*.9;
  gl_FragColor=vec4(seen,1.);
  #include <colorspace_fragment>
}`,
}
/** Boards with their grain along X, or along Z with \`along\`. \`wide\` is how wide one board is. */
export const wood = {
  uniforms: { size: [1, 1, 1], along: 0, wide: 99, dark: '#3b2415', light: '#9a6a40', gloss: 0.45, seed: 0, round: 0.05 },
  vertex: plain,
  fragment: `${surfaceLight}
uniform sampler2D imageMap;
uniform vec3 size, dark, light; uniform float along, wide, gloss, seed, round;
varying vec3 vOwn, vUp;
float rings(vec2 p,float s) {
  float w=texture2D(imageMap,vec2(p.x*.013+s*.37,p.y*.045+s*.61)).r, v=p.y*4.2+w*7.;
  return .5+.5*sin(v*6.283)*.26*texture2D(imageMap,vec2(p.x*.02+.3,p.y*.2+s)).r*1.6+(texture2D(imageMap,vec2(p.x*.02+s,p.y*.9)).r-.5)*1.05;
}
void main() {
  vec3 own=vOwn*size, N=normalize(vUp), V=normalize(cameraPosition-vWorld), face=abs(N); vec2 p;
  bool top=face.y>.6; vec3 o=along>.5 ? own.zyx : own;
  p=top ? o.xz : (along>.5 ? face.z : face.x)>.6 ? vec2(o.z*.12,o.y) : o.xy;
  float board=floor(p.y/wide+.5), s=seed+board*1.7, joint=(.5-abs(fract(p.y/wide+.5)-.5))*wide;
  float g=rings(p+vec2(s*7.,0.),s), e=.016; vec2 slope=vec2(0.,rings(p+vec2(s*7.,e),s)-g)/e;
  float pores=texture2D(imageMap,vec2(p.x*.06+s,p.y*2.7)).a*.5+texture2D(imageMap,vec2(p.x*.03,p.y*1.6+s)).r*.5;
  vec3 base=mix(dark,light,clamp(g*.62+pores*.34,0.,1.))*(.86+.28*fract(s*.731));
  // Edges are round and paler from many hands.
  vec3 gap=size*.5-abs(own), out_=vec3(0.); gap+=face*9.; float edge=min(gap.x,min(gap.y,gap.z));
  out_=edge==gap.x ? vec3(sign(own.x),0.,0.) : edge==gap.y ? vec3(0.,sign(own.y),0.) : vec3(0.,0.,sign(own.z));
  float bend=smoothstep(round,0.,edge); base=mix(base,light*1.05,bend*.35);
  vec3 n=normalize(N+out_*bend*.8+(along>.5 ? vec3(slope.y,0.,0.) : vec3(0.,0.,slope.y))*(top ? -.004 : 0.));
  float open=1.;
  if(wide<90.) { open=smoothstep(.0,.055,joint); base*=.12+.88*open; }
  vec3 seen=lit(base,n,N,V,mix(.85,.32,gloss)+pores*.12,0.,open);
  gl_FragColor=aired(seen);
  #include <colorspace_fragment>
}`,
}
/** Holds the pictures of the boards for the script, and draws nothing. */
export const shelf = { vertex: 'void main(){gl_Position=vec4(0.,0.,-9.,1.);}', fragment: 'uniform sampler2D imageMap,imageMap1,imageMap2,imageMap3; void main(){gl_FragColor=texture2D(imageMap,vec2(.5))+texture2D(imageMap1,vec2(.5))+texture2D(imageMap2,vec2(.5))+texture2D(imageMap3,vec2(.5));}' }
