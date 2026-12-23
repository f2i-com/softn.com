// Sand, gravel road and layered rock. The terrain brings its shape; everything finer is drawn here.
export const groundVertex = `#include <common>
#include <shadowmap_pars_vertex>
varying vec3 vWorld;
varying vec3 vUp;
varying vec2 vSpot;
void main() {
  vSpot=vec2(uv.x,1.-uv.y);
  vUp=normalize(mat3(modelMatrix)*normal);
  vec3 transformedNormal=normalMatrix*normal;
  vec4 worldPosition=modelMatrix*vec4(position,1.);
  vWorld=worldPosition.xyz;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*viewMatrix*worldPosition;
}`

export const groundFragment = `#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <fog_pars_fragment>
uniform sampler2D softnSky;
uniform float softnSkyStrength, softnSkyAngle;
uniform sampler2D imageMap, imageMap1;
uniform vec3 sand, pale, stone, dark, gravel;
uniform float mapped;
// Two lamps of a car: where they are, where they look, how bright.
uniform vec4 lampAt;
uniform vec3 lampWay;
varying vec3 vWorld;
varying vec3 vUp;
varying vec2 vSpot;

vec3 heaven(vec3 r,float rough) {
  vec2 at=vec2((atan(r.z,r.x)+softnSkyAngle)*RECIPROCAL_PI2+.5,asin(clamp(r.y,-1.,1.))*RECIPROCAL_PI+.5);
  return softnSkyStrength*textureLod(softnSky,at,rough*7.).rgb;
}
void main() {
  vec3 N=normalize(vUp), eye=cameraPosition-vWorld;
  float far=length(eye);
  vec3 V=eye/far;
  vec2 p=vWorld.xz;
  vec4 map=mapped>.5 ? texture2D(imageMap,(vSpot*192.+1.)/194.) : vec4(1.,0.,1.,0.);
  float road=map.r*32., near=1.-smoothstep(14.,70.,far), close=1.-smoothstep(4.,22.,far);
  // Grain at three sizes. The far one breaks up what would repeat.
  vec4 g1=mix(vec4(.5,.5,.42,0.),texture2D(imageMap1,p/5.3),1.-smoothstep(40.,190.,far)), g2=texture2D(imageMap1,p.yx/1.37+.31), g3=texture2D(imageMap1,p/41.);
  vec4 g4=texture2D(imageMap1,p.yx/173.+.13);
  float patches=g3.b*.6+g4.b*.55;
  vec2 slope=vec2(0.);

  // Rock ------------------------------------------------------------------
  float steep=1.-N.y;
  float rock=smoothstep(.26,.60,(mapped>.5 ? map.g : smoothstep(.16,.42,steep))*.9+(g3.b-.5)*.30+(g1.b-.5)*.34);
  rock*=smoothstep(4.4,6.6,road+(g1.b-.5)*2.);
  vec3 side=abs(N);
  bool wide=side.x>side.z;
  vec2 wall=side.y>.8 ? p : wide ? vWorld.zy : vWorld.xy;
  vec4 w1=texture2D(imageMap1,wall/vec2(8.,6.3)), w2=texture2D(imageMap1,wall/vec2(1.9,1.5)+.4);
  // Layers are thick and thin, hard and soft, and dip a little over the whole valley.
  float layer=vWorld.y+1.7*(g4.b-.5)+.35*(w1.b-.5)+p.x*.012;
  float b1=texture2D(imageMap1,vec2(layer*.027,.17)).b, b2=texture2D(imageMap1,vec2(layer*.085,.61)).b, b3=texture2D(imageMap1,vec2(layer*.31,.83)).b;
  vec3 cliff=mix(stone,dark,smoothstep(.38,.72,b1)*.85);
  cliff=mix(cliff,pale,smoothstep(.60,.86,b2)*.55);
  cliff*=.74+.30*b3+.30*w2.b+.16*w1.b;
  // Joints cut the hard layers into blocks.
  float bed=floor(layer*.42+b2*2.), cut=texture2D(imageMap1,vec2((wide ? p.y : p.x)/13.+bed*.37,bed*.113)).b;
  float joint=(1.-smoothstep(.0,.035,abs(cut-.46)))*(1.-smoothstep(120.,420.,far));
  float stain=smoothstep(.50,.78,texture2D(imageMap1,vec2((wide ? p.y : p.x)/9.,vWorld.y/130.)).b);
  float tallWall=smoothstep(.35,.75,steep);
  cliff*=1.-.30*stain*tallWall;
  cliff*=1.-.42*joint*tallWall;
  float ledge=b3-texture2D(imageMap1,vec2((layer+.3)*.31,.83)).b+1.2*(b2-texture2D(imageMap1,vec2((layer+.7)*.085,.61)).b);
  vec3 rough_=vec3(side.z,1.,side.x);
  vec3 cliffN=normalize(N+vec3(0.,ledge*2.2*tallWall,0.)+.75*vec3(w1.r-.5,(w1.g-.5)*.8,w1.r-.5)*rough_*(1.-smoothstep(80.,320.,far))+
    .8*vec3(w2.r-.5,w2.g-.5,w2.r-.5)*rough_*near);
  float hollow=mix(1.,.62+.5*smoothstep(.15,.6,b3)-.35*joint,tallWall);

  // Sand ------------------------------------------------------------------
  vec3 ground=mix(sand,pale,smoothstep(.35,.95,patches)*.55);
  ground=mix(ground,stone,.34*map.g*(1.-map.a)+.13*smoothstep(.6,.25,patches));
  ground*=.86+.26*g1.b;
  slope+=(g1.rg-.5)*.55*near*(1.-.6*map.a)+(g2.rg-.5)*.5*close*(1.-.5*map.a);
  // Small stones lie where no wind has buried them.
  float litter=smoothstep(.25,.6,max(g2.a*close,texture2D(imageMap1,p/3.1+.6).a*near*.7))*(1.-map.a)*smoothstep(.42,.7,patches*.8+map.g*.6);
  ground=mix(ground,stone*(.55+.5*g3.b),litter*.7);
  // Ripples run across the wind and split where two meet.
  float bend=(g1.b-.5)*2.6+(g3.b-.5)*13.;
  float phase=dot(p,vec2(.94,.34))*13.5+bend*1.6, ripple=sin(phase);
  float wavy=map.a*(1.-smoothstep(9.,46.,far))*smoothstep(.2,.5,patches+.1)*(1.-rock);
  slope+=vec2(.94,.34)*cos(phase)*.34*wavy;
  ground*=1.+.09*ripple*wavy;

  // Road ------------------------------------------------------------------
  float edge=road+(g1.b-.5)*1.7+(g3.b-.5)*1.1;
  float on=1.-smoothstep(3.5,4.5,edge);
  float inner=(road-.86+(g3.b-.5)*.5)/.34, outer=(road-2.35+(g4.b-.5)*1.6)/.4;
  float rut=exp(-inner*inner)+.6*exp(-outer*outer);
  rut=clamp(rut,0.,1.);
  vec3 track=mix(gravel,sand,.10+.22*g3.b);
  track*=.80+.34*g1.b;
  float loose=smoothstep(.3,.7,max(g2.a,g1.a*.8))*(1.-rut*.85)*mix(.35,1.,smoothstep(1.4,3.6,road));
  track=mix(track,mix(stone,gravel,.45)*(.52+.62*g2.b),loose*.55*mix(.4,1.,close));
  track=mix(track,track*vec3(.80,.77,.74),rut*.62);
  // Cars have thrown the loose sand to both sides.
  float bank=smoothstep(3.3,4.2,edge)*(1.-smoothstep(4.6,6.2,edge));
  ground=mix(ground,pale*(.92+.2*g1.b),bank*.45);
  ground=mix(ground,track,on);
  slope=mix(slope,(g1.rg-.5)*.42*near+(g2.rg-.5)*.85*close*(1.-rut*.7),on);

  vec3 bumped=normalize(N-vec3(slope.x,0.,slope.y));
  vec3 n=normalize(mix(bumped,cliffN,rock));
  vec3 colour=mix(ground,cliff,rock);
  float open=mix(.42,1.,map.b)*mix(1.,hollow,rock);

  // Light -----------------------------------------------------------------
  vec3 sunny=vec3(0.),L=vec3(0.,1.,0.);
  float lit=1.;
  #if NUM_DIR_LIGHTS > 0
    L=inverseTransformDirection(directionalLights[0].direction,viewMatrix);
    sunny=directionalLights[0].color;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      if(receiveShadow)lit=getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,directionalLightShadows[0].shadowIntensity,
        directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);
    #endif
  #endif
  // The shape itself turns away from the sun before the grain on it does.
  float facing=max(0.,dot(n,L))*smoothstep(-.12,.16,dot(N,L));
  vec3 light=sunny*facing*lit*RECIPROCAL_PI;
  light+=heaven(normalize(vec3(n.x,max(.25,n.y),n.z)),.8)*open*(.72+.28*n.y);
  // Lit ground throws its colour on the walls beside it.
  light+=sand*sunny*(.25+L.y)*.13*(1.-.7*n.y)*open;
  vec3 seen=colour*light;
  // Sand glitters a little against the sun.
  vec3 H=normalize(L+V);
  seen+=sunny*lit*pow(max(0.,dot(n,H)),38.)*.012*(1.-rock);
  if(lampAt.w>0.) {
    vec3 to=lampAt.xyz-vWorld;
    float d=length(to);
    vec3 l=to/d;
    float cone=dot(-l,lampWay);
    float beam=smoothstep(.80,.985,cone)*lampAt.w/(1.+d*d*.012);
    seen+=colour*vec3(1.,.93,.80)*beam*max(0.,dot(n,l)*.8+.2);
  }
  gl_FragColor=vec4(seen,1.);
  #ifdef USE_FOG
    gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,1.-exp(-fogDensity*fogDensity*far*far));
  #endif
  #include <colorspace_fragment>
}`
export const groundUniforms = { sand: '#cd9b6c', pale: '#e3c099', stone: '#b57253', dark: '#8a4a36', gravel: '#a18b77', mapped: 1, lampAt: [0, 0, 0, 0], lampWay: [0, 0, -1] }
