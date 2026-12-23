import { surfaceLight, surfaceVertex, surfaceVertexPars } from '../../arcade/src/surface.js'

/** A flat box of a hundred metres is drawn ten times as wide. */
export const seaVertex = surfaceVertexPars + `
void main() {
  vec3 place=vec3(position.x*14.,position.y,position.z*14.);
${surfaceVertex}
}`
/** Water of a harbour. It mirrors the sky, the quay and the ship, which it knows as a few boxes. */
export const seaFragment = surfaceLight + `
uniform sampler2D imageMap1;
uniform vec3 deep, shallow, hull, house;
uniform float time, chop, away, heel, sunk, load, rain, lamps;
// Where something has fallen in, and when.
uniform vec4 splash;

float hash(vec2 p) { return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
/** How far a ray goes until it meets a box, or -1. */
float meets(vec3 o,vec3 d,vec3 c,vec3 h,out vec3 n) {
  vec3 m=1./(abs(d)+1e-5)*sign(d+1e-6),k=(o-c)*m,q=abs(m)*h,near=-k-q,far=-k+q;
  float a=max(max(near.x,near.y),near.z),b=min(min(far.x,far.y),far.z);
  n=-sign(d)*step(near.yzx,near.xyz)*step(near.zxy,near.xyz);
  return a>b || b<0. ? -1. : max(a,0.);
}
vec3 mirrored(vec3 tone,vec3 n) {
  vec3 sunny=vec3(0.);
  #if NUM_DIR_LIGHTS > 0
    sunny=directionalLights[0].color*max(0.,dot(n,inverseTransformDirection(directionalLights[0].direction,viewMatrix)))*RECIPROCAL_PI;
  #endif
  return tone*(sunny+heaven(normalize(n+vec3(0.,.35,0.)),.9)*.8+vec3(1.,.82,.58)*lamps*.35);
}
void main() {
  vec3 eye=cameraPosition-vWorld;
  float far=length(eye),fine=1.-smoothstep(25.,150.,far);
  vec3 V=eye/far;
  vec2 p=vWorld.xz,slope=vec2(0.);
  // Long swell first, then waves that cross, then the small ones that the wind makes.
  float t=time;
  for(int i=0;i<5;i++) {
    float f=float(i),k=.32*pow(1.62,f),a=1.9+f*2.4+sin(f*3.1)*.8;
    vec2 way=vec2(cos(a),sin(a));
    float phase=dot(p,way)*k+t*sqrt(9.8*k)*.62+f*2.3+sin(dot(p,way.yx)*.07+f)*1.4;
    slope+=way*cos(phase)*(.030-.003*f)*chop*mix(1.,.35,smoothstep(120.,600.,far));
  }
  vec4 w1=texture2D(imageMap1,p/7.3+vec2(t*.021,-t*.016)),w2=texture2D(imageMap1,p/2.9+vec2(-t*.037,t*.028)+.4),w3=texture2D(imageMap1,p/31.+vec2(t*.006,t*.004));
  float gusty=.55+.9*w3.b;
  slope+=((w1.rg-.5)*.34+(w2.rg-.5)*.30*fine)*gusty*(.45+.55*chop)*mix(1.,.45,smoothstep(80.,500.,far));
  if(rain>0.) {
    // Rings of the drops.
    for(int i=0;i<2;i++) {
      vec2 q=p*(1.6+float(i)*.9)+float(i)*3.7,cell=floor(q),in_=fract(q)-.5;
      float when=fract(t*1.3+hash(cell+float(i))),r=length(in_-(vec2(hash(cell+2.),hash(cell+5.))-.5)*.4);
      slope+=normalize(in_+1e-4)*sin((r-when*.45)*60.)*smoothstep(.07,.0,abs(r-when*.45))*(1.-when)*.5*rain*fine;
    }
  }
  float since=time-splash.w,ring=length(p-splash.xy);
  if(splash.z>0. && since<7.) {
    float front=since*3.4;
    float off=(ring-front)*.35;
    slope+=(p-splash.xy)/max(.5,ring)*sin((ring-front)*2.6)*exp(-off*off)*.5*splash.z*exp(-since*.55);
  }
  vec3 n=normalize(vec3(-slope.x,1.,-slope.y));
  float facing=clamp(dot(n,V),.02,1.),fresnel=.02+.98*pow(1.-facing,5.);
  vec3 r=reflect(-V,n);
  r.y=abs(r.y);
  vec3 seen=heaven(r,.10+.25*smoothstep(60.,500.,far));

  // What stands around the harbour, nearest first.
  float best=1e6,k;
  vec3 m,from=vec3(vWorld.x-away,vWorld.y+sunk,vWorld.z);
  k=meets(vWorld,r,vec3(0.,-3.,37.),vec3(300.,3.,40.),m);
  if(k>=0.) {
    vec3 at=vWorld+r*k;
    float block=step(.03,fract(at.x/5.2))*(.8+.3*texture2D(imageMap1,at.xy/6.).b);
    seen=mirrored(vec3(.30,.29,.27)*block*mix(.35,1.,smoothstep(-2.3,-.9,at.y)),vec3(0.,0.,-1.));
    best=k;
  }
  // The side of the hull leans out towards the bow, and is red below.
  k=meets(from,r,vec3(2.,-1.1,-11.1),vec3(29.5,1.9+.0,7.1),m);
  if(k>=0. && k<best) {
    vec3 at=from+r*k;
    seen=mirrored(at.y<-2.15 ? vec3(.32,.05,.04) : at.y>.45 ? vec3(.7) : hull*(.8+.4*texture2D(imageMap1,at.xy/5.).b),m);
    best=k;
  }
  for(int i=0;i<3;i++) {
    vec3 c=i==0 ? vec3(-20.4,5.2,-11.1) : i==1 ? vec3(16.9,3.7,-11.1) : vec3(0.,1.9+load*.5,-11.1),h=i==0 ? vec3(4.3,5.4,6.2) : i==1 ? vec3(6.3,3.9,6.4) : vec3(9.9,load*.5,6.3);
    k=meets(from,r,c,h,m);
    if(k>=0. && k<best) {
      vec3 at=from+r*k;
      if(i==0) {
        float pane=step(.35,fract(at.y/2.4+.1))*step(fract(at.y/2.4+.1),.75)*step(.3,fract(at.x/1.5+at.z/1.5));
        seen=mirrored(house*mix(1.,.12,pane),m)+vec3(1.,.72,.38)*pane*lamps*1.5;
      } else {
        vec2 cell=floor(vec2((at.x+at.z)/(abs(m.x)>.5 ? 2.6 : 6.7),(at.y-1.9)/2.59));
        float q=hash(cell+float(i)*7.);
        seen=mirrored(q<.25 ? vec3(.012,.07,.23) : q<.45 ? vec3(.01,.21,.19) : q<.65 ? vec3(.54,.045,.025) : q<.8 ? vec3(.62,.6,.55) : vec3(.72,.32,.02),m);
      }
      best=k;
    }
  }
  if(lamps>0. && best>1e5 && r.z<0.) {
    // Windows and lamps of the town on the far shore run towards us on the water.
    float u=vWorld.x+r.x/max(.02,-r.z)*(vWorld.z+520.),rise=r.y/max(.02,-r.z)*(vWorld.z+520.);
    float cell=floor(u/11.),lucky=hash(vec2(cell,3.));
    seen+=mix(vec3(1.,.62,.28),vec3(1.,.9,.72),hash(vec2(cell,8.)))*step(.52,lucky)*smoothstep(4.5,1.,abs(fract(u/11.)-.5)*11.)*smoothstep(26.*lucky,0.,rise)*1.6*lamps;
  }
  vec3 sunny=vec3(0.),glitter=vec3(0.);
  #if NUM_DIR_LIGHTS > 0
    vec3 L=inverseTransformDirection(directionalLights[0].direction,viewMatrix),H=normalize(L+V);
    float lights=1.;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      if(receiveShadow)lights=getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,directionalLightShadows[0].shadowIntensity,
        directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);
    #endif
    sunny=directionalLights[0].color*lights;
    float rough=mix(.12,.24,smoothstep(20.,300.,far)),a2=pow(rough,4.),h=max(0.,dot(n,H)),q=h*h*(a2-1.)+1.;
    glitter=directionalLights[0].color*step(1e5,best)*min(120.,a2/(PI*q*q))*(.02+.98*pow(1.-clamp(dot(V,H),0.,1.),5.))*.25*max(0.,L.y);
  #endif
  // Light that goes in comes back green, more of it where the waves are thin.
  vec3 body=mix(deep,shallow,clamp(.32+slope.x*.8+slope.y*.6+.35*(w3.b-.5),0.,1.))*(heaven(vec3(0.,1.,0.),1.)*1.1+sunny*.10);
  vec3 colour=mix(body,seen,fresnel)+glitter;
  // Foam and oil along the walls.
  float wall=min(abs(vWorld.z+3.),max(abs(vWorld.z+11.1)-7.1,abs(vWorld.x-away-2.)-29.));
  float foam=smoothstep(.9+.5*w1.b,.05,max(0.,wall)+.35*sin(t*.9+p.x*.35)*chop)*smoothstep(.42,.66,w2.b+.25*w1.a);
  if(splash.z>0.)foam=max(foam,smoothstep(.45,.75,w1.b*.6+w2.b*.5)*smoothstep(3.2+since*.5,.5,ring)*exp(-since*.22)*step(since,14.)*step(0.,since));
  colour=mix(colour,(heaven(vec3(0.,1.,0.),1.)+sunny*RECIPROCAL_PI)*.62,clamp(foam,0.,1.)*.75);
  gl_FragColor=aired(colour);
  #include <colorspace_fragment>
}`
export const seaUniforms = { deep: '#0b2a30', shallow: '#2f6a62', hull: '#16325a', house: '#e6e4dc', chop: 1, away: 0, heel: 0, sunk: 0, load: 0, rain: 0, lamps: 0, splash: [0, 0, 0, -99] }
