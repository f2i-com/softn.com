import { columns, crestColumn, firstPhase, footColumn, lastPhase, reachArc, reachY, reachZ, rows, tipColumn } from './profile.js'

const f = (n) => (n < 0 ? '(' : '') + (Number.isInteger(n) ? n + '.' : n) + (n < 0 ? ')' : '')
/** How far the sheet reaches to each side, and how much finer it is in the middle. */
export const spread = 2600
export const finer = 7.2
/** Metres between the lines of swell behind the wave. */
export const lull = 92

/** What the wave is made of, for every shader that has to find its surface. */
export const waveCode = `
uniform float time;
uniform float peel, run, front, high, pace, chop, steep;
uniform float focus;
uniform highp sampler2D imageMap;
const vec2 TABLE=vec2(${f(columns)},${f(rows)});

float waveTall(float x) {
  float ahead=max(0.,x-peel), behind=max(0.,peel-x);
  return high*mix(1.,.5,smoothstep(8.,150.,ahead))*mix(1.,.2,smoothstep(70.,260.,behind))*
    (1.+.055*sin(x*.052)+.035*sin(x*.131+1.7));
}
float wavePhase(float x) {
  float d=(peel-x)/run;
  return clamp(d+.13*sin(x*.31)+.05*sin(x*.83+2.)+.022*sin(x*2.3+1.)+.012*sin(x*5.1)+steep,${f(firstPhase)},${f(lastPhase)});
}
/** The crest bends back towards the sea where it has not broken yet. */
float waveBend(float x) {
  float d=max(0.,x-peel-6.)/70.;
  return -20.*(1.-exp(-d*d));
}
vec4 tableRow(ivec2 p,int lower) {
  p=clamp(p,ivec2(0),ivec2(${columns - 1},${rows - 1}));
  p.y+=lower;
  return texelFetch(imageMap,p,0)*255.;
}
vec4 tableMix(float s,float phase,int lower) {
  vec2 q=vec2(clamp(s,0.,1.)*${f(columns - 1)},(phase-${f(firstPhase)})/${f(lastPhase - firstPhase)}*${f(rows - 1)});
  ivec2 p=ivec2(floor(q));
  vec2 t=q-floor(q);
  vec4 a=tableRow(p,lower),b=tableRow(p+ivec2(1,0),lower),c=tableRow(p+ivec2(0,1),lower),d=tableRow(p+ivec2(1,1),lower);
  return mix(mix(a,b,t.x),mix(c,d,t.x),t.y);
}
/** z and y of the cross-section, in wave heights. */
vec2 waveSlice(float s,float phase) {
  vec4 v=tableMix(s,phase,0);
  return (vec2(v.x*256.+v.y,v.z*256.+v.w)/65535.*2.-1.)*vec2(${f(reachZ)},${f(reachY)});
}
/** Length along the surface, openness to the sky, water towards the sea. */
vec3 waveNature(float s,float phase) {
  vec4 v=tableMix(s,phase,${rows});
  return vec3(((v.x*256.+v.y)/65535.*2.-1.)*${f(reachArc)},v.z/255.,v.w/255.*2.);
}
float whiteWater(float s,float phase) {
  float bore=smoothstep(1.7,3.4,phase)*smoothstep(.1,.24,s)*(1.-smoothstep(.86,.96,s));
  float landing=smoothstep(.85,1.25,phase)*smoothstep(.79,.86,s)*(1.-smoothstep(.88,.95,s))*.85;
  return max(bore,landing);
}
`

// The grid is a square of two by two. The shader spreads it over the sea.
export const oceanVertex = `#include <common>
#include <shadowmap_pars_vertex>
${waveCode}
uniform sampler2D imageMap2;
varying vec3 vWorld;
varying vec3 vAlong;
varying vec3 vUp;
varying vec4 vPlace;
varying vec4 vNature;
varying float vShade;

float rowPlace(float v) {
  // The ends of the grid belong to the open sea, the rest to the table.
  return (v-.14)/.72;
}
float swells(vec2 p) {
  return .30*sin((p.y-9.*time)*.066+p.x*.004)+.17*sin(p.y*.041+p.x*.021-time*.62)+.12*sin(p.y*.093-p.x*.034-time*.9);
}
// What the first point has found out. Its neighbours are only there for the slope.
vec2 firstSlice;
float firstArc;
vec3 surfaceAt(float x,float v,int near,out vec4 nature,out float phase,out float s) {
  s=rowPlace(v);
  float out_=0.;
  if(s<0.){out_=-(exp(-s*36.)-1.)*3.4;s=0.;}
  else if(s>1.){out_=(exp((s-1.)*34.)-1.)*3.4;s=1.;}
  phase=wavePhase(x);
  float tall=waveTall(x);
  vec2 q=waveSlice(s,phase)*tall;
  vec3 n=vec3(0.);
  float arc;
  if(near==0) {
    n=waveNature(s,phase);
    arc=n.x*tall;
    firstSlice=q;
    firstArc=arc;
  } else arc=firstArc+float(near-2)*length(q-firstSlice);
  arc+=out_;
  float z=q.x+out_, y=q.y;
  vec2 flat_=vec2(x,arc+pace*time);
  float calm=smoothstep(1.5*high,6.*high,abs(z));
  y+=swells(vec2(x,front+z))*calm*(high*.28);
  // Lines of swell that will be the next waves.
  float next=mod(-z,${f(lull)})-${f(lull / 2)};
  float line=1./cosh(next/9.);
  y+=line*line*.42*high*step(${f(lull * 0.45)},-z)*(1.-.5*smoothstep(150.,900.,-z))*(.8+.2*sin(x*.017+floor(-z/${f(lull)})*2.4));
  float soft=smoothstep(${f(tipColumn + 0.07)},${f(footColumn + 0.03)},s)+smoothstep(${f(crestColumn - 0.02)},${f(crestColumn - 0.14)},s);
  float small=textureLod(imageMap2,flat_/31.+vec2(.004,.011)*time,3.).b+.6*textureLod(imageMap2,flat_.yx/13.+vec2(-.007,.012)*time,3.).b;
  y+=(small-.8)*chop*mix(.3,1.,calm)*clamp(soft,0.,1.);
  float white=whiteWater(s,phase);
  vec3 place=vec3(x,y,front+z+waveBend(x)*(1.-smoothstep(30.,200.,abs(z))));
  if(white>.01) {
    // The bore rolls: its billows go down its front and are left behind at its back.
    vec2 roll=vec2(x,arc*1.1+(pace+2.2)*time);
    float big=textureLod(imageMap2,roll/9.5,3.6).b, mid=textureLod(imageMap2,roll/3.6+vec2(.37,time*.05),3.4).b;
    // Round heads, not peaks.
    big=smoothstep(.12,.95,big);
    mid=smoothstep(.15,.95,mid);
    float push=((big-.3)*1.05+(mid-.4)*.3)*white*min(1.3,high*.34);
    place+=vec3(0.,.86,.5*smoothstep(.3,.5,s))*push;
  }
  nature=vec4(arc,n.yz,white);
  return place;
}
void main() {
  // Three needs these names for its shadow maps.
  vec2 g=position.xz*.5+.5;
  float side=2.*g.x-1.;
  const float k=${f(finer)};
  float x=focus+sinh(k*side)/sinh(k)*${f(spread)};
  vec4 nature,other;
  float phase,s,p2,s2;
  vec3 here=surfaceAt(x,g.y,0,nature,phase,s);
  float dx=max(.12,abs(x-focus)*.012),dv=.0042;
  vec3 a=surfaceAt(x+dx,g.y,2,other,p2,s2)-here;
  vec3 b=surfaceAt(x,min(1.,g.y+dv),3,other,p2,s2)-surfaceAt(x,g.y-dv,1,other,p2,s2);
  vec3 up=normalize(cross(b,a));
  vWorld=here;
  vAlong=normalize(a);
  vUp=up;
  vPlace=vec4(s,phase,nature.x,x);
  vNature=vec4(nature.yzw,waveTall(x));
  // Height of the crest of this slice, for the shadow that it throws.
  vShade=waveSlice(${f(crestColumn + 0.07)},phase).y;
  vec3 transformedNormal=normalize((viewMatrix*vec4(up,0.)).xyz);
  vec4 worldPosition=vec4(here,1.);
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*viewMatrix*worldPosition;
}`

export const oceanFragment = `#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <fog_pars_fragment>
uniform sampler2D softnSky;
uniform float softnSkyStrength, softnSkyAngle;
uniform sampler2D imageMap1, imageMap2;
uniform float time, pace, high, front, foamy;
uniform vec3 pigment, accent;
// Where the board lies, how much water it pushes away, and where its nose points.
uniform vec4 craft;
uniform vec3 bow;
varying vec3 vWorld;
varying vec3 vAlong;
varying vec3 vUp;
varying vec4 vPlace;
varying vec4 vNature;
varying float vShade;

vec3 heaven(vec3 r,float rough) {
  vec2 at=vec2((atan(r.z,r.x)+softnSkyAngle)*RECIPROCAL_PI2+.5,asin(clamp(r.y,-1.,1.))*RECIPROCAL_PI+.5);
  return softnSkyStrength*textureLod(softnSky,at,rough*7.).rgb;
}
void main() {
  float s=vPlace.x, phase=vPlace.y, x=vPlace.w, tall=vNature.w, white=vNature.z;
  // Water runs through the wave: towards it in front, up its face and down its back.
  vec2 flow=vec2(x,vPlace.z+pace*time);
  vec3 eye=cameraPosition-vWorld;
  float far=length(eye);
  vec3 V=eye/far;
  float face=smoothstep(${f(footColumn + 0.02)},${f(footColumn - 0.1)},s)*smoothstep(${f(tipColumn)},${f(tipColumn + 0.05)},s);
  float raised=clamp(vWorld.y/max(.5,tall),0.,1.);

  vec3 along=normalize(vAlong), N=normalize(vUp);
  if(!gl_FrontFacing)N=-N;
  vec3 down=normalize(cross(along,N));
  // Pulled up the face, ripples become long and fine.
  vec2 drawn=mix(vec2(1.),vec2(1.35,.42),face);
  vec2 r1=texture2D(imageMap1,flow*drawn/17.+vec2(.009,-.013)*time).rg-.5;
  vec2 r2=texture2D(imageMap1,flow.yx*drawn.yx/6.1+vec2(-.021,.017)*time).gr-.5;
  vec2 r3=texture2D(imageMap1,flow*drawn/1.9+vec2(.05,.03)*time).rg-.5;
  vec2 r4=texture2D(imageMap1,flow.yx*drawn.yx/.63+vec2(.09,-.06)*time).gr-.5;
  float close=1.-smoothstep(10.,60.,far), closer=1.-smoothstep(3.,16.,far);
  vec2 slope=(r1*.8+r2*1.05+r3*.8*close+r4*.5*closer)*mix(1.,.55,face)*(1.-.4*smoothstep(200.,1500.,far));

  // Foam ----------------------------------------------------------------
  float lace=texture2D(imageMap1,flow*vec2(1.,mix(1.,.55,face))/vec2(7.5,8.5)+vec2(.003,.002)*time).a;
  float lace2=texture2D(imageMap1,flow.yx/vec2(3.1,2.7)+.3).a;
  float bubbles=texture2D(imageMap2,flow/1.35).a;
  float web=.72*lace+.28*lace2;
  // How much of the water each kind of foam covers.
  float behind=smoothstep(1.6,3.,phase)*smoothstep(${f(crestColumn + 0.05)},${f(crestColumn - 0.06)},s);
  float age=clamp(-(vPlace.z+tall*1.2)/(tall*13.),0.,1.);
  float left=behind*mix(1.05,.3,pow(age,.6))*(1.-smoothstep(.85,1.,age)*.55);
  float lipLine=smoothstep(.07,0.,abs(s-${f(tipColumn)}))*smoothstep(-.35,.5,phase);
  float edge=smoothstep(.022,0.,abs(s-${f(tipColumn)}))*smoothstep(.05,.45,phase);
  float crown=smoothstep(${f(crestColumn - 0.05)},${f(crestColumn + 0.04)},s)*smoothstep(${f(tipColumn + 0.04)},${f(tipColumn - 0.02)},s)*smoothstep(-.7,.25,phase);
  float dragged=face*(.05+.17*smoothstep(-1.6,.6,phase))*(.2+2.3*texture2D(imageMap2,flow/47.).b)*mix(1.2,.8,raised);
  float infront=smoothstep(${f(footColumn)},${f(footColumn + 0.05)},s)*(.03+.42*smoothstep(1.2,2.6,phase)*(1.-smoothstep(.86,.99,s)));
  float cover=max(max(left,dragged),max(infront,crown*.62+lipLine*.55));
  cover=max(cover,edge*1.1)*foamy;
  float open_=smoothstep(8.*tall,20.*tall,abs(vPlace.z));
  cover=mix(cover,.08*texture2D(imageMap2,flow/140.).b,open_*(1.-behind));
  float foam=smoothstep(1.-cover,1.-cover+.28,web+.12*(bubbles-.5));
  float heavy=smoothstep(.12,.55,white+.35*(texture2D(imageMap2,flow/5.).b-.4));
  foam=max(foam*mix(.75,1.,bubbles),heavy);
  // Water boils up along the rail that is in it, most of all behind the middle.
  vec3 off=vWorld-craft.xyz;
  float at_=dot(off,bow), beside=length(off-bow*clamp(at_,-.85,.5));
  float boil=craft.w*smoothstep(.62,.16,beside)*smoothstep(.75,-.5,at_);
  foam=max(foam,smoothstep(1.-boil,1.3-boil,lace2*.55+bubbles*.6));

  // The edge of the lip tears into drops.
  if(edge>.25 && phase>.15 && web*.8+bubbles*.4<edge*.62)discard;

  vec3 water=normalize(N-along*slope.x-down*slope.y);
  // A ripple that leans away from the eye is hidden by the one before it.
  water=normalize(water+V*max(0.,.012+.3*max(0.,dot(N,V))-dot(water,V)));
  vec2 b1=texture2D(imageMap2,vec2(x,vPlace.z*1.1+(pace+2.2)*time)/3.6).rg-.5,b2=texture2D(imageMap2,flow.yx/1.25+.21).rg-.5;
  vec3 froth=normalize(N-along*(b1.x*1.25+b2.x*.8)-down*(b1.y*1.25+b2.y*.8));

  // Light ---------------------------------------------------------------
  vec3 sunny=vec3(0.),L=vec3(0.,1.,0.);
  #if NUM_DIR_LIGHTS > 0
    L=inverseTransformDirection(directionalLights[0].direction,viewMatrix);
    sunny=directionalLights[0].color;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      // Light comes from all sides in water, so a shadow on it is never deep.
      if(receiveShadow)sunny*=.5+.5*getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,directionalLightShadows[0].shadowIntensity,
        directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);
    #endif
  #endif
  // The wave stands between the sun and the water in front of it.
  float reach=(vShade*tall-vWorld.y)*max(0.,-L.z)/max(.05,L.y);
  float aheadOf=vWorld.z-front-.45*tall;
  float lit=mix(1.,smoothstep(-.3*tall,.5*tall,aheadOf-reach),step(.02,-L.z)*step(${f(tipColumn)},s));
  float open=mix(1.,vNature.x,.92);
  vec3 above=heaven(vec3(0.,1.,0.),.8), around=heaven(normalize(vec3(N.x,max(.35,N.y),N.z)),.72);

  // Body of water: what the sky sends down comes back blue-green, and the sun shines through thin water.
  vec3 body=pigment*(above*.7+around*.3)*open;
  float thick=vNature.y*tall;
  vec3 through=mix(exp(-thick*vec3(1.9,.5,.36))*(1.-exp(-thick*3.-.12)),vec3(.11),smoothstep(1.1,1.9,vNature.y));
  float forward=pow(clamp(dot(-V,L)*.5+.5,0.,1.),3.);
  vec3 glow=accent*sunny*through*(.10+.62*forward)*.5;
  body+=glow;
  body+=accent*sunny*max(0.,dot(N,L)*.75+.25)*lit*(.009+.045*raised);
  body+=accent*around*(.035+.10*raised*raised)*open*face;

  float facing=clamp(dot(water,V),0.,1.);
  float fresnel=.02+.98*pow(1.-facing,5.);
  fresnel*=mix(1.,.55,smoothstep(2.,60.,far)*(1.-face));
  vec3 R=reflect(-V,water);
  float rough=.05+.25*smoothstep(10.,500.,far);
  // Below the horizon a wave mirrors the sea in front of it.
  vec3 sea=pigment*above*1.4+heaven(normalize(vec3(R.x,.06,R.z)),.5)*.16;
  // The mirror of a rough sea never points down for long.
  R.y=mix(R.y,abs(R.y)*.6+.02,(1.-face)*step(R.y,0.));
  vec3 mirrored=mix(sea,heaven(normalize(vec3(R.x,abs(R.y)+.015,R.z)),rough),smoothstep(-.1,.08,R.y));
  mirrored*=mix(.35,1.,open);
  vec3 H=normalize(L+V);
  float gloss=mix(.075,.22,smoothstep(6.,300.,far)), g2=gloss*gloss, d=max(0.,dot(water,H));
  float round_=d*d*(g2-1.)+1., spike=g2/(PI*round_*round_);
  vec3 sparkle=sunny*min(60.,spike)*(.02+.98*pow(1.-clamp(dot(V,H),0.,1.),5.))*.25*smoothstep(0.,.12,dot(water,L))*lit;
  vec3 colour=mix(body,mirrored,fresnel)+sparkle;

  // Foam is many small mirrors: white, and a little light comes through it.
  float wrap=clamp(dot(froth,L)*.72+.28,0.,1.);
  float hollow=mix(1.,texture2D(imageMap2,vec2(x,vPlace.z*1.1+(pace+2.2)*time)/3.6).b*.8+.5,heavy);
  vec3 dim=mix(around,above,.4);
  // Foam scatters every colour of the sky alike.
  dim=mix(vec3(dot(dim,vec3(.3,.5,.2))),dim,.4)*1.08;
  vec3 milk=accent*sunny*through*forward*.42+vec3(.93,.955,.96)*(sunny*RECIPROCAL_PI*(wrap*lit+.05*forward*lit)+dim*.9*mix(open,1.,.7*heavy))+accent*sunny*through*.1*hollow*mix(.8,1.12,bubbles);
  milk+=accent*sunny*.012*(1.-lit);
  colour=mix(colour,milk,clamp(foam,0.,1.)*.96);

  gl_FragColor=vec4(colour,1.);
  #ifdef USE_FOG
    float haze=1.-exp(-fogDensity*fogDensity*far*far);
    gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,haze);
  #endif
  #include <colorspace_fragment>
}`

/** Values that the shader starts with. The game changes the first ones as the wave runs. */
export const oceanUniforms = {
  peel: 0, run: 8.6, front: 0, high: 3.4, pace: 7.5, chop: 0.16, steep: 0, focus: 0, foamy: 1, craft: [0, -99, 0, 0], bow: [1, 0, 0],
}
