// How parcels, belts, sorters, signs and the floor look. Grain comes from the kit.
import { surfaceLight, surfaceVertexPars } from '../../arcade/src/surface.js'
import { routes } from '../src/levels.js'

const hex = (c) => [1, 3, 5].map((i) => (((parseInt(c.slice(i, i + 2), 16) / 255 + 0.055) / 1.055) ** 2.4).toFixed(4)).join(',')
const vec = (c) => `vec3(${hex(c)})`
/** The vertices of one thing or of many: \`look\` and \`more\` tell what each of them is. */
const vertex = `${surfaceVertexPars}
attribute vec4 look, more;
varying vec4 vLook, vMore;
varying vec3 vBox, vFace, vSize, vX, vY, vZ;
void main() {
  mat4 own=modelMatrix;
  #ifdef USE_INSTANCING
    own=modelMatrix*instanceMatrix;
  #endif
  vSize=max(vec3(length(own[0].xyz),length(own[1].xyz),length(own[2].xyz)),vec3(1e-5));
  vX=own[0].xyz/vSize.x; vY=own[1].xyz/vSize.y; vZ=own[2].xyz/vSize.z;
  vLook=look; vMore=more; vBox=position*vSize; vFace=normal;
  vec3 transformedNormal=normalize((viewMatrix*vec4(vX*normal.x+vY*normal.y+vZ*normal.z,0.)).xyz);
  vec4 worldPosition=own*vec4(position,1.);
  vWorld=worldPosition.xyz;
  vec4 mvPosition=viewMatrix*worldPosition;
  vSeen=mvPosition.xyz;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*mvPosition;
}`
/** Shapes and colours of the routes, for everything that shows them. */
const marks = `
const vec3 tones[5]=vec3[5](${routes.map((r) => vec(r.tone)).join(',')});
/** Below zero inside the shape. \`p\` goes from -1 to 1. */
float mark(vec2 p,float route) {
  if(route<.5)return length(p)-.62;
  if(route<1.5) { p.y+=.14; p.x=abs(p.x); return max(p.x*.866+p.y*.5-.42,-p.y-.42); }
  if(route<2.5)return max(abs(p.x),abs(p.y))-.54;
  if(route<3.5) { p=abs(p); return min(max(p.x-.7,p.y-.23),max(p.y-.7,p.x-.23)); }
  float a=atan(p.x,p.y), k=mod(a+.6283,1.2566)-.6283, r=length(p); vec2 q=r*vec2(cos(k),abs(sin(k)));
  return dot(q-vec2(.76,0.),normalize(vec2(.447,.58)));
}
float ask(vec2 p) {
  float r=length(p-vec2(0.,.26)), ring=abs(r-.3)-.1;
  if(p.y<.2 && p.x<.05)ring=9.;
  return min(min(ring,max(abs(p.x-.02)-.1,abs(p.y+.12)-.16)),length(p-vec2(.02,-.52))-.13);
}
float inside(float d,float w) { return smoothstep(w,-w,d); }
float box(vec2 p,vec2 e,float r) { vec2 q=abs(p)-e+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
vec4 grain(vec2 p) { return texture2D(imageMap,p); }
float hash1(float n) { n=fract(n*.1031); n*=n+33.33; n*=n+n; return fract(n); }
`
export const parcel = {
  uniforms: { gifts: 0, christmas: 0 },
  vertex,
  fragment: `${surfaceLight}
uniform sampler2D imageMap; uniform float time, gifts;
varying vec4 vLook, vMore; varying vec3 vBox, vFace, vSize, vX, vY, vZ;
${marks}
void main() {
  vec3 V=normalize(cameraPosition-vWorld), a=abs(vFace), h=vSize*.5; float route=vLook.x, wrap=vLook.y, seed=vLook.z, known=vLook.w, luck=hash1(seed+1.7), luck2=hash1(seed*3.1+9.);
  bool top=a.y>.5, end=a.x>.5;
  vec2 at=top ? vec2(vBox.x,-vBox.z) : end ? vec2(vBox.z*sign(vFace.x),vBox.y) : vec2(vBox.x*sign(vFace.z),vBox.y), half_=top ? h.xz : end ? h.zy : h.xy, edge=half_-abs(at);
  vec3 u=top ? vX : end ? vZ*sign(vFace.x) : vX*sign(vFace.z), v=top ? -vZ : vY, N=normalize(vX*vFace.x+vY*vFace.y+vZ*vFace.z);
  float px=max(length(fwidth(at)),.0003);
  vec4 g=grain(at*.62+vec2(luck,luck2)), f=grain(vec2(at.x*3.1+luck,at.y*.7+luck2)), d=grain(at*.21+vec2(luck2,luck));
  vec2 slope=vec2(d.r-.5,g.r-.5)*.1; float rough=.86, bright=1., glow=0.; vec3 base;
  bool gift=hash1(seed*1.7+3.)<gifts, bag=wrap>2.5 && wrap<3.5 && !gift;
  float near=min(edge.x,edge.y);
  if(gift) {
    // Paper with a pattern, and a ribbon both ways.
    float kind=floor(luck2*4.); vec3 paper=kind<1. ? vec3(.42,.02,.03) : kind<2. ? vec3(.02,.17,.09) : kind<3. ? vec3(.60,.56,.47) : vec3(.03,.07,.24), ink=kind<3. && kind>=2. ? vec3(.45,.03,.04) : vec3(.72,.60,.32);
    vec2 q=at/.13; vec2 c=fract(q+vec2(0.,.5*mod(floor(q.x),2.)))-.5; float dot_=kind<2. ? length(c)-.17 : abs(fract((at.x+at.y)/.1)-.5)-.13;
    base=mix(paper,ink,inside(dot_,px/.13));
    vec2 r=top ? abs(vBox.xz) : end ? vec2(9.,abs(vBox.z)) : vec2(abs(vBox.x),9.); float ribbon=min(r.x,r.y)-.028;
    float on=inside(ribbon,px); base=mix(base,kind<3. && kind>=2. ? vec3(.5,.03,.05) : vec3(.75,.68,.5),on); bright*=1.-.35*smoothstep(.02,.0,abs(ribbon))*(1.-on);
    rough=mix(.42,.3,on); slope*=.8;
  } else if(bag) {
    // A bag of plastic, full and a little creased.
    base=luck<.5 ? vec3(.55,.58,.60) : luck<.8 ? vec3(.16,.22,.30) : vec3(.62,.40,.10);
    vec2 w=at/half_; if(top)slope+=w*w*w*.75;
    slope+=(vec2(grain(at*1.7+luck).r,grain(at.yx*1.7+luck2).r)-.5)*1.1; rough=.34; bright*=.86+.3*g.r;
  } else {
    base=wrap<.5 ? vec3(.41,.255,.135) : wrap<1.5 ? vec3(.62,.61,.57) : vec3(.29,.165,.08);
    base*=.8+.34*f.r+.12*(g.r-.5); base*=.86+.28*luck;
    // Folded card: the slit under the tape, and corners that have been touched.
    if(top)bright*=1.-.55*smoothstep(.004+px,.0,abs(at.y));
    base=mix(base,base*1.5+.03,smoothstep(.022,.0,near)*(.35+.6*g.b)); slope+=normalize(at+1e-4)*smoothstep(.014,.0,near)*.6;
    if(end) { float fold=abs(at.y+h.y*.0)-h.y*.35; bright*=1.-.12*smoothstep(.004+px,0.,abs(fold)); }
    // Tape along the slit and down both ends.
    float tape=top ? abs(at.y)-.032 : end ? max(abs(at.x)-.032,h.y-at.y-.11) : 9.;
    float on=inside(tape,px); vec3 film=wrap<.5 ? vec3(.36,.22,.10) : wrap<1.5 ? vec3(.05,.21,.42) : vec3(.52,.46,.34);
    base=mix(base,film*(.9+.2*g.r),on*.92); rough=mix(rough,.3,on); slope*=1.-.5*on;
    // Which way up, printed on a side.
    if(!top && !end && h.y>.13) { vec2 q=(at-vec2(h.x*.62,0.))/.06; float arrow=min(max(abs(q.x)*.9+q.y*.6-.55,-q.y-.02),max(abs(q.x)-.14,abs(q.y+.35)-.35)); arrow=min(arrow,min(1e3,abs(q.y+.95)-.07)+step(.8,abs(q.x))*9.); base=mix(base,vec3(.05,.035,.02),inside(arrow,px/.06)*.6); }
  }
  // The sticker of the route, as large as the parcel lets it be, on a band that goes round.
  float s=min(vSize.z*.42,.23), x0=-h.x+s+.035+max(0.,vSize.x*.5-s-.17)*.35; vec3 tone=known>.5 ? tones[int(route+.5)] : vec3(.60,.60,.58);
  float band=top ? abs(at.x-x0)-s*.42 : end ? 9. : abs(vBox.x-x0)-s*.42;
  float onBand=inside(band,px)*step(.5,known); base=mix(base,tone,onBand); rough=mix(rough,.36,onBand); slope*=1.-.6*onBand;
  if(top) {
    vec2 q=(at-vec2(x0,0.))/s; float w=px/s, plate=box(q,vec2(1.),.16), on=inside(plate,w);
    vec3 paint=tone; float shape=known>.5 ? mark(q*1.1,route) : ask(q*1.05); paint=mix(paint,known>.5 ? vec3(.95) : vec3(.04),inside(shape,w*1.1));
    base=mix(base,paint,on); rough=mix(rough,.34,on); slope*=1.-.85*on; bright=mix(bright,1.,on); glow+=on*.16;
    // Express: a ring that runs out.
    if(vMore.x>0.) {
      float ring=abs(box(q,vec2(1.17),.2))-.085, turn=fract(atan(q.x,q.y)/6.2832), left=step(turn,vMore.x), blink=vMore.x<.3 ? .55+.45*sin(time*14.) : 1.;
      float onRing=inside(ring,w); base=mix(base,mix(vec3(.12),vec3(1.,.93,.86),left),onRing); glow+=onRing*left*1.1*blink;
      float hatch=step(.5,fract((at.x+at.y)*7.)); float rim=inside(near-.03,px)*(1.-on); base=mix(base,mix(vec3(.85,.05,.03),vec3(.92),hatch),rim*.95);
    }
    // The address, in small print, and its bars.
    vec2 e=vec2(min(.13,h.x*.3),min(.13,h.z*.62)), c=at-vec2(h.x-e.x-.035,h.z*.12); float label=box(c,e,.008), room=step(x0+s*1.2,h.x-e.x*2.-.035);
    float onLabel=inside(label,px)*room*(1.-on); base=mix(base,vec3(.80,.80,.77),onLabel); rough=mix(rough,.6,onLabel);
    if(onLabel>.5) { vec2 t=c/e; float line=step(.5,fract(t.y*4.5+.2))*step(abs(t.x+.1),.75-.4*hash1(floor(t.y*4.5+.2)+seed))*step(.05,t.y), bars=step(.45,hash1(floor(t.x*21.)+seed*2.))*step(abs(t.x),.84)*step(t.y,-.12)*step(-.84,t.y); base=mix(base,vec3(.05),max(line,bars)*smoothstep(.02,.004,px)*.9+max(line,bars)*.0+.22*smoothstep(.004,.02,px)); }
  }
  base*=mix(vec3(1.),vec3(.8),smoothstep(.1,.0,edge.y)*(top ? 0. : 1.)*step(at.y,0.));
  vec3 n=normalize(N+(u*slope.x+v*slope.y)); vec3 seen=lit(base*bright,n,N,V,rough,0.,.55+.45*smoothstep(-.02,.3,vBox.y+h.y+(top ? 1. : 0.)));
  seen+=base*glow;
  // Found right: a flash. Sent wrong: red.
  seen+=vec3(.9,.95,1.)*vMore.z*.5; seen=mix(seen,vec3(1.3,.06,.03)*(.35+.65*base.g+.2),vMore.y*.7);
  gl_FragColor=aired(seen);
  #include <colorspace_fragment>
}`,
}
export const belt = {
  uniforms: { run0: 0, run1: 0 },
  vertex: `${surfaceVertexPars}
attribute vec3 lane; varying vec3 vLane;
void main() {
  vec4 worldPosition=modelMatrix*vec4(position,1.); vWorld=worldPosition.xyz;
  vLane=dot(abs(lane),vec3(1.))>0. ? lane : vec3(worldPosition.z,worldPosition.x,0.);
  vec3 transformedNormal=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);
  vec4 mvPosition=viewMatrix*worldPosition; vSeen=mvPosition.xyz;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*mvPosition;
}`,
  fragment: `${surfaceLight}
uniform sampler2D imageMap; uniform float run0, run1; varying vec3 vLane;
void main() {
  float x=vLane.x, y=vLane.y-(vLane.z>.5 ? run1 : run0), px=max(length(fwidth(vLane.xy)),.0004); vec3 N=vec3(0.,1.,0.), V=normalize(cameraPosition-vWorld);
  // The pattern repeats after two metres, as the cells do.
  vec4 g=texture2D(imageMap,vec2(x*.5,y*.5)), f=texture2D(imageMap,vec2(x*2.,y*2.)+.3); float fine=smoothstep(.012,.003,px);
  vec3 base=vec3(.030,.033,.037)*(.75+.6*g.r); base+=vec3(.022)*smoothstep(.5,.1,abs(x))*g.r*1.4;
  float weave=(sin(x*420.)*sin(y*420.))*fine;
  // Chevrons show which way it goes.
  float k=fract(y+abs(x)*.55+.5)-.5; float chevron=smoothstep(.045+px,.045-px,abs(k))*smoothstep(.27+px,.27-px,abs(x));
  base=mix(base,vec3(.21,.22,.23)*(.7+.5*g.r),chevron*.75);
  float line=smoothstep(.012+px,.012-px,abs(abs(x)-.58)); base=mix(base,vec3(.30,.31,.31),line*.5*(.6+.6*f.r));
  vec3 n=normalize(N+vec3(weave*.05,0.,weave*.05)+vec3(g.r-.5,0.,f.r-.5)*.05);
  float open=.45+.55*smoothstep(.72,.45,abs(x));
  gl_FragColor=aired(lit(base,n,N,V,.62-.12*g.r,0.,open));
  #include <colorspace_fragment>
}`,
}
/** The top of a sorter. \`look\` has its open sides as bits, the way out, whether it is chosen, and the other ways out as bits. */
export const plate = {
  uniforms: { lamp: 1 },
  vertex,
  fragment: `${surfaceLight}
uniform sampler2D imageMap; uniform float time, lamp;
varying vec4 vLook, vMore; varying vec3 vBox, vFace, vSize, vX, vY, vZ;
bool has(float bits,float d) { return mod(floor(bits/exp2(d)+.01),2.)>.5; }
vec2 turned(vec2 p,float d) { return d<.5 ? p : d<1.5 ? vec2(p.y,-p.x) : d<2.5 ? -p : vec2(-p.y,p.x); }
float tip(vec2 p,float a,float b,float w) { return max(-(p.x-a),abs(p.y)/w+(p.x-b)/(b-a)); }
void main() {
  vec3 N=vec3(0.,1.,0.), V=normalize(cameraPosition-vWorld); vec2 p=vBox.xz; float px=max(length(fwidth(p)),.0004);
  if(vFace.y<.5)discard;
  vec4 g=texture2D(imageMap,p*.5+vWorld.xz*.13); vec3 base=vec3(.10,.115,.125)*(.8+.4*g.r), glow=vec3(0.); vec2 slope=vec2(0.); float rough=.44, metal=.5, open=1.;
  float field=max(abs(p.x),abs(p.y));
  if(field<.69) {
    // Round windows for the wheels, on a plate that is lit from below.
    vec2 c=mod(p+.125,.25)-.125; float r=length(c); base=mix(base,vec3(.02),smoothstep(.108+px,.108-px,r)); base+=vec3(.12)*smoothstep(.012+px,.0,abs(r-.112)); open=.8;
  } else {
    float arm=9.; for(float d=0.;d<3.5;d++)if(has(vLook.x,d)) { vec2 q=turned(p,d); if(q.x>.6)arm=abs(q.y)-.65; }
    if(arm<0.) { vec2 q=abs(p.x)>abs(p.y) ? p : p.yx; float k=fract(q.x*11.)-.5; base=vec3(.42,.45,.46)*(.8+.3*g.r); rough=.3; metal=.85; slope=(abs(p.x)>abs(p.y) ? vec2(1.,0.) : vec2(0.,1.))*k*1.6; open=.3+.7*smoothstep(.5,.25,abs(k)); }
    else { base=vec3(.045,.062,.075)*(.8+.4*g.r); metal=0.; rough=.4; }
  }
  for(float d=0.;d<3.5;d++)if(has(vLook.w,d) || abs(d-vLook.y)<.5) {
    vec2 q=turned(p,d); bool now=abs(d-vLook.y)<.5;
    float head=tip(q,.36,.86,.40), shaft=max(abs(q.y)-.135,max(q.x-.4,-q.x-.42)), small=tip(q,.60,.84,.17);
    if(now) {
      float on=smoothstep(px,-px,min(head*.4,shaft)), run=.72+.28*sin((q.x*1.4-time*1.5)*6.2832); vec3 light=mix(vec3(.62,.95,1.),vec3(1.,.82,.25),vLook.z);
      glow+=light*on*run*1.5*lamp; base=mix(base,vec3(.6),on*.5);
    } else { float on=smoothstep(px,-px,small*.24); glow+=vec3(.45,.62,.68)*on*.30*lamp; base=mix(base,vec3(.4),on*.5); }
  }
  // The one that keys and sticks work on has a bright rim.
  float rim=smoothstep(.02+px,.02-px,abs(field-.71))*vLook.z; glow+=vec3(1.,.78,.2)*rim*1.6;
  vec3 seen=lit(base,normalize(N+vec3(slope.x,0.,slope.y)),N,V,rough,metal,open)+glow;
  gl_FragColor=aired(seen);
  #include <colorspace_fragment>
}`,
}
/** The board over a chute. \`look\` has the route, how many parcels there are, how many fit, and whether it is closed. */
export const sign = {
  uniforms: { lamp: 1 },
  vertex,
  fragment: `${surfaceLight}
uniform sampler2D imageMap; uniform float time, lamp;
varying vec4 vLook, vMore; varying vec3 vBox, vFace, vSize, vX, vY, vZ;
${marks}
void main() {
  vec3 N=normalize(vX*vFace.x+vY*vFace.y+vZ*vFace.z), V=normalize(cameraPosition-vWorld), base=vec3(.018,.021,.024), glow=vec3(0.);
  if(vFace.z>.5) {
    vec2 at=vBox.xy, h=vSize.xy*.5; float px=max(length(fwidth(at)),.0004), s=h.y-.05, w=px/s, route=vLook.x; vec2 q=(at-vec2(-h.x+s+.05,0.))/s;
    float tile=inside(box(q,vec2(1.),.14),w), shape=inside(mark(q*1.02,route),w); vec3 tone=tones[int(route+.5)];
    glow+=mix(tone*1.25,vec3(1.35),shape)*tile;
    // One lamp for each parcel that fits in the cage.
    vec2 r=at-vec2(-h.x+s*2.+.13,0.); float wide=h.x*2.-s*2.-.2, n=vLook.z, rows=n>4.5 ? 2. : 1., per=ceil(n/rows); vec2 c=vec2(r.x/(wide/per),(h.y-.06-at.y)/((h.y*2.-.12)/rows)); vec2 id=floor(c), f=(fract(c)-.5)*vec2(wide/per,(h.y*2.-.12)/rows);
    float number=id.x+id.y*per;
    if(c.x>0. && id.x<per && number<n-.5) { float lamp_=inside(box(f,vec2(wide/per,(h.y*2.-.12)/rows)*.5-.022,.02),px), on=step(number+.5,vLook.y); vec3 light=vLook.w>.5 ? vec3(1.3,.12,.05)*(.6+.4*sin(time*9.)) : vec3(1.05,1.1,1.05); glow+=lamp_*mix(vec3(.05,.06,.065),light,on); }
    glow+=vec3(.8,1.,.9)*vMore.x*.6+vec3(1.4,.08,.04)*vMore.y;
    glow*=.88+.12*step(.32,fract(at.y*70.))*smoothstep(.02,.006,px)+.06;
  }
  gl_FragColor=aired(lit(base,N,N,V,.3,0.,1.)+glow*lamp);
  #include <colorspace_fragment>
}`,
}
/** The shape of a route by itself, for screens on which the sticker of a parcel would be too small. `look` has the route and whether it is known. */
export const badge = {
  uniforms: { lamp: 1 },
  vertex,
  fragment: `${surfaceLight}
uniform sampler2D imageMap;
varying vec4 vLook, vMore; varying vec3 vBox, vFace, vSize, vX, vY, vZ;
${marks}
void main() {
  if(vFace.z<.5)discard;
  vec2 q=vBox.xy/(vSize.xy*.5); float w=max(length(fwidth(q)),.001), route=vLook.x, on=inside(box(q,vec2(1.),.3),w); if(on<.5)discard;
  vec3 tone=vLook.w>.5 ? tones[int(route+.5)] : vec3(.6,.6,.58), seen=mix(vec3(.95),mix(tone,vLook.w>.5 ? vec3(1.) : vec3(.03),inside(vLook.w>.5 ? mark(q*1.16,route) : ask(q*1.1),w)),inside(box(q,vec2(.86),.2),w));
  if(vMore.x>0.) { float turn=fract(atan(q.x,q.y)/6.2832); seen=mix(seen,step(turn,vMore.x)>.5 ? vec3(.9,.05,.03) : vec3(.1),1.-inside(box(q,vec2(.86),.2),w)); }
  gl_FragColor=vec4(seen,1.);
  #include <colorspace_fragment>
}`,
}
/** Concrete, polished by many feet. \`dock0\` to \`dock4\` are the places of the cages, with the way out and the route. */
export const floor = {
  uniforms: { dock0: [0, 0, -1, 0], dock1: [0, 0, -1, 0], dock2: [0, 0, -1, 0], dock3: [0, 0, -1, 0], dock4: [0, 0, -1, 0], room: [-20, 20, -12, 12], lamp: 1 },
  vertex: `${surfaceVertexPars}
void main() {
  vec4 worldPosition=modelMatrix*vec4(position,1.); vWorld=worldPosition.xyz;
  vec3 transformedNormal=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);
  vec4 mvPosition=viewMatrix*worldPosition; vSeen=mvPosition.xyz;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*mvPosition;
}`,
  fragment: `${surfaceLight}
uniform sampler2D imageMap; uniform vec4 dock0, dock1, dock2, dock3, dock4, room; uniform float lamp;
${marks}
float yellow; vec3 sign_, shine; float onSign, tyres;
void lane(vec4 k,vec2 p,float px,float worn) {
  if(k.z<-.5)return;
  vec2 d=p-k.xy; shine+=(tones[int(k.w+.5)]*.75+.06)/(1.+dot(d,d)*.55)*smoothstep(5.,1.5,length(d));
  vec2 way=k.z<.5 ? vec2(1.,0.) : k.z<1.5 ? vec2(0.,1.) : k.z<2.5 ? vec2(-1.,0.) : vec2(0.,-1.); float x=dot(d,way), y=dot(d,vec2(-way.y,way.x));
  if(abs(y)>2.4 || x<-1.2)return;
  float line=smoothstep(.045+px,.045-px,abs(abs(y)-1.02))*step(-.86,x), stop_=smoothstep(.045+px,.045-px,abs(x+.86))*step(abs(y),1.06);
  float zone=step(abs(y),1.02)*step(abs(x),.86), hatch=smoothstep(.16+px,.16-px,abs(fract((x+y)*.9)-.5)/.9)*zone*.0;
  yellow=max(yellow,max(max(line,stop_),hatch));
  tyres=max(tyres,smoothstep(.16,.04,abs(abs(y)-.36))*step(-.4,x));
  vec2 q=vec2(d.x,-d.y)-vec2(way.x,-way.y)*1.95; float s=.62, disc=length(q/s)-1.;
  float on=smoothstep(px/s,-px/s,disc); if(on>0.) { onSign=on; sign_=mix(tones[int(k.w+.5)],vec3(.85),smoothstep(px/s*1.4,-px/s*1.4,mark(q/s*1.05,k.w))); }
}
void main() {
  vec2 p=vWorld.xz; vec3 N=vec3(0.,1.,0.), V=normalize(cameraPosition-vWorld); float px=max(length(fwidth(p)),.0006);
  vec4 g=texture2D(imageMap,p*.071), f=texture2D(imageMap,p*.43+.3), h=texture2D(imageMap,p*1.9);
  float cloud=g.r*.6+f.r*.4, worn=smoothstep(.36,.62,f.r*.55+h.r*.45);
  vec3 base=mix(vec3(.105,.115,.122),vec3(.200,.208,.210),clamp(.5+(cloud-.5)*.95,0.,1.))*(.94+.12*h.r); float rough=.24+.30*f.r, open=1.;
  // Slabs, with a joint every five metres.
  vec2 c=abs(fract(p/5.+.5)-.5)*5.; float joint=smoothstep(.012+px,.0,min(c.x,c.y)); base*=1.-.55*joint; rough+=.2*joint;
  yellow=0.; onSign=0.; tyres=0.; sign_=shine=vec3(0.);
  lane(dock0,p,px,worn); lane(dock1,p,px,worn); lane(dock2,p,px,worn); lane(dock3,p,px,worn); lane(dock4,p,px,worn);
  base*=1.-.28*tyres*(.4+.8*f.r); 
  base=mix(base,vec3(.58,.40,.045),yellow*(.55+.45*worn)); base=mix(base,sign_*.8,onSign*(.72+.28*worn)); rough=mix(rough,.42,max(yellow,onSign)*.7);
  // Dark along the walls, where nobody sweeps.
  float wall=min(min(p.x-room.x,room.y-p.x),p.y-room.z); base*=mix(.62,1.,smoothstep(0.,1.1,wall)); if(wall<-.2)base*=.25; wall=smoothstep(0.,1.,wall);
  // A way for people along the near side.
  float walk=p.y-room.w+2.4; if(walk>-.06 && walk<1.9 && wall>.5) { float side=smoothstep(.05+px,.05-px,min(abs(walk),abs(walk-1.84))); base=mix(base,vec3(.05,.17,.12)*(.8+.5*cloud),.62*(.5+.5*worn)*step(0.,walk)); base=mix(base,vec3(.5),side*(.5+.5*worn)); }
  vec3 n=normalize(N+vec3(g.g-.5,0.,g.r-.5)*.014+vec3(h.r-.5,0.,h.g-.5)*.02);
  vec3 seen=lit(base,n,N,V,rough,0.,open)+base*shine*lamp*1.5;
  // The lamps under the roof, eight metres up, in the polish.
  vec3 r=reflect(-V,normalize(mix(N,n,.6))); vec2 up=p+r.xz/max(.12,r.y)*8.; vec2 k=abs(fract(up/vec2(9.,6.)+.5)-.5)*vec2(9.,6.); float soft=.35+rough*2.2;
  float bulb=smoothstep(2.1+soft,2.1-soft,k.x)*smoothstep(.22+soft,.22-soft,k.y)*(.3/(soft+.12)), edge=.035+.6*pow(1.-max(0.,dot(N,V)),4.);
  seen+=vec3(1.,.95,.88)*bulb*edge*5.*wall*(1.-.7*max(yellow,onSign))*smoothstep(.75,.35,rough);
  gl_FragColor=aired(seen);
  #include <colorspace_fragment>
}`,
}
