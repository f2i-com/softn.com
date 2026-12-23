// Groomed snow, powder and rock. The terrain brings its shape; everything finer is drawn here.
export const groundVertex = `#include <common>
#include <shadowmap_pars_vertex>
varying vec3 vWorld;
varying vec3 vUp;
varying vec2 vSpot;
void main() {
  vSpot=vec2(uv.x,1.-uv.y);
  vUp=normalize(mat3(modelMatrix)*(normal/vec3(1.,dot(modelMatrix[1].xyz,modelMatrix[1].xyz)/dot(modelMatrix[0].xyz,modelMatrix[0].xyz),1.)));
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
uniform sampler2D imageMap, imageMap1, imageMap2;
uniform vec3 snow, stone, dark, pine;
uniform float mapped, lamps;
varying vec3 vWorld;
varying vec3 vUp;
varying vec2 vSpot;

vec3 heaven(vec3 r,float rough) {
  vec2 at=vec2((atan(r.z,r.x)+softnSkyAngle)*RECIPROCAL_PI2+.5,asin(clamp(r.y,-1.,1.))*RECIPROCAL_PI+.5);
  return softnSkyStrength*textureLod(softnSky,at,rough*7.).rgb;
}
// With its own steps from pixel to pixel, a texture can be left out where it would not be seen.
vec3 stepX, stepY;
vec4 grain(vec2 at,float s) { return textureGrad(imageMap1,at,stepX.xz*s,stepY.xz*s); }
vec4 niarg(vec2 at,float s) { return textureGrad(imageMap1,at,stepX.zx*s,stepY.zx*s); }
// Where the middle of a run is, from sixteen bits in two channels.
float middle(int run,float z) {
  float at=clamp((576.-z)/1152.,0.,1.)*255.;
  int i=int(min(at,254.));
  vec2 a=texelFetch(imageMap2,ivec2(i,run),0).rg, b=texelFetch(imageMap2,ivec2(i+1,run),0).rg;
  return mix(dot(a,vec2(65280.,255.)),dot(b,vec2(65280.,255.)),at-float(i))/65535.*600.-300.;
}
void main() {
  vec3 N=normalize(vUp), eye=cameraPosition-vWorld;
  float far=length(eye);
  vec3 V=eye/far;
  vec2 p=vWorld.xz;
  stepX=dFdx(vWorld);
  stepY=dFdy(vWorld);
  vec4 map=mapped>.5 ? texture2D(imageMap,(vSpot*192.+1.)/194.) : vec4(1.,0.,1.,0.);
  float near=1.-smoothstep(16.,90.,far), close=1.-smoothstep(4.,24.,far);
  vec4 g1=vec4(.5,.5,.42,0.), g2=vec4(.5,.5,.45,0.), g3=g2;
  if(far<190.)g1=mix(g1,grain(p/7.7,1./7.7),1.-smoothstep(40.,190.,far));
  if(far<24.)g2=niarg(p.yx/1.9+.31,1./1.9);
  if(far<700.)g3=grain(p/47.,1./47.);
  // What is kilometres away has patches of its own size.
  vec4 f1=vec4(.5), f2=f1, f3=f1;
  if(mapped<.5) {
    f1=grain(p/1310.+.2,1./1310.);
    f2=niarg(p.yx/337.+f1.rg*.22,1./337.);
    f3=grain(p/83.+f2.rg*.24,1./83.);
  }
  vec2 slope=vec2(0.);
  float steep=1.-N.y;

  // Snow as it fell --------------------------------------------------------
  vec3 ground=snow*(.955+.05*g3.b+.02*g1.b);
  slope+=(g1.rg-.5)*.42*near+(g2.rg-.5)*.20*close+(g3.rg-.5)*.30*(1.-smoothstep(120.,400.,far));

  // Snow that a machine has combed -----------------------------------------
  float out_=map.r*32.-14.+(g1.b-.5)*1.1;
  float on=mapped*(1.-smoothstep(-.7,.5,out_));
  if(on>.01) {
    float best=1e9, lean=0.;
    for(int k=0;k<3;k++) {
      float d=p.x-middle(k,p.y);
      if(abs(d)<abs(best)) { best=d; lean=(middle(k,p.y-2.)-middle(k,p.y+2.))*.25; }
    }
    vec2 aside=normalize(vec2(1.,lean));
    float side=best*aside.x+(g3.b-.5)*.5;
    // The comb leaves small ridges, and a seam where two of its lanes meet.
    float lane=side/4.9+.5, k=fract(lane), gap=min(k,1.-k)/.035, seam=exp(-gap*gap);
    float comb=side*27.3, fade=1.-smoothstep(5.,26.,far), worn=smoothstep(.25,.6,g3.b*.5+g1.b*.6);
    slope=mix(slope,(g1.rg-.5)*.16*near+(g2.rg-.5)*.16*close+(g3.rg-.5)*.06,on);
    slope+=aside*cos(comb)*.34*fade*on*(1.-.65*worn);
    slope+=aside*(k<.5 ? 1. : -1.)*seam*.20*on*(1.-smoothstep(60.,180.,far));
    // Two lanes lie the opposite way and take the light differently, as on a lawn.
    float turned=mod(floor(lane),2.)*2.-1.;
    ground=mix(ground,snow*(.945+.016*turned*(1.-smoothstep(120.,320.,far))+.02*g1.b),on);
    ground*=1.-.05*on*fade*(.5-.5*sin(comb));
  }

  // Rock --------------------------------------------------------------------
  float bare=mapped>.5 ? map.g*1.15 : smoothstep(.27,.50,steep+(f1.b-.5)*.20+(f2.b-.5)*.34+(f3.b-.5)*.22);
  float rock=0.;
  vec3 cliff=stone, cliffN=N;
  if(bare>.02) {
    vec3 side=abs(N);
    bool wide=side.x>side.z;
    vec2 wall=side.y>.86 ? p : wide ? vWorld.zy : vWorld.xy;
    float scale=mapped>.5 ? 1. : 21.;
    if(mapped<.5)wall+=(f2.rg-.5)*14.;
    vec2 wx=side.y>.86 ? stepX.xz : wide ? stepX.zy : stepX.xy, wy=side.y>.86 ? stepY.xz : wide ? stepY.zy : stepY.xy;
    vec2 s1=1./(vec2(9.,12.)*scale), s2=1./(vec2(3.1,2.3)*scale), s3=1./(vec2(41.,29.)*scale);
    vec4 w1=textureGrad(imageMap1,wall*s1,wx*s1,wy*s1), w2=textureGrad(imageMap1,wall.yx*s2+.4,wx.yx*s2,wy.yx*s2), w3=textureGrad(imageMap1,wall*s3,wx*s3,wy*s3);
    cliff=mix(stone,dark,smoothstep(.3,.72,w1.b*.6+w3.b*.55));
    cliff*=.62+.5*w2.b+.22*g2.b*close;
    // Cracks run down the wall and across it.
    float cut=min(abs(w3.b-.47)*2.2,abs(w1.b-.5)), joint=1.-smoothstep(0.,.05,cut);
    cliff*=1.-.55*joint;
    cliffN=normalize(N+1.15*vec3(w1.r-.5,(w1.g-.5),w1.r-.5)*vec3(side.z,1.,side.x)+.9*vec3(w2.r-.5,w2.g-.5,w2.r-.5)*vec3(side.z,1.,side.x));
    // Snow lies on every ledge that is flat enough, and drifts against the foot.
    float ledge=smoothstep(.62,.80,cliffN.y+(w3.b-.5)*.5+(g1.b-.5)*.2);
    rock=smoothstep(.34,.62,bare+(w1.b-.5)*.5+(w3.b-.5)*.35)*(1.-.94*ledge);
  }
  // Woods far away are a dark pelt with snow in it.
  float wood=0.;
  if(mapped<.5 && steep<.34) {
    float patches=smoothstep(.38,.54,f1.b*.45+f2.b*.55)*smoothstep(60.,-120.,vWorld.y+(f2.b-.5)*170.)*smoothstep(.34,.18,steep);
    float dots=f3.b;
    if(far<1500.)dots=mix(dots,grain(p/31.+f2.rg*.3,1./31.).b,1.-smoothstep(700.,1500.,far));
    wood=patches*smoothstep(.30,.52,dots+.12*patches)*.9*(1.-rock);
    slope*=1.-wood;
  }

  vec3 n=normalize(mix(normalize(N-vec3(slope.x,0.,slope.y)),cliffN,rock));
  vec3 colour=mix(mix(ground,pine,wood),cliff,rock);
  float open=mix(.40,1.,map.b);

  // Light -------------------------------------------------------------------
  vec3 sunny=vec3(0.),L=vec3(0.,1.,0.);
  float lit=1.;
  #if NUM_DIR_LIGHTS > 0
    L=inverseTransformDirection(directionalLights[0].direction,viewMatrix);
    sunny=directionalLights[0].color;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      if(receiveShadow && far<160.)lit=getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,directionalLightShadows[0].shadowIntensity,
        directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);
    #endif
  #endif
  // Light goes into snow and comes out beside the place where it fell, so its edges are soft.
  float soft=.16*(1.-rock)*(1.-wood), facing=max(0.,(dot(n,L)+soft)/(1.+soft))*smoothstep(-.14,.12,dot(N,L));
  vec3 light=sunny*facing*lit*RECIPROCAL_PI;
  // A real sky is paler than it looks between white slopes.
  vec3 above=heaven(normalize(vec3(n.x,max(.2,n.y),n.z)),.8);
  light+=mix(vec3(dot(above,vec3(.3,.45,.25))),above,.62)*open*(.70+.30*n.y);
  // White ground lights what stands beside it.
  light+=snow*sunny*max(0.,L.y)*.10*(1.-.6*n.y)*open;
  light+=vec3(1.,.76,.46)*map.a*map.a*.95*lamps*(.35+.65*max(0.,n.y));
  vec3 seen=colour*light;
  // Single crystals catch the sun, others with every step.
  float white=(1.-rock)*(1.-wood), spark=0.;
  if(far<24.)spark=smoothstep(.10,.32,grain(p*.83,.83).a*grain(p*1.21+V.xz*.9,1.21).a)*close;
  if(far>4. && far<90.)spark+=.6*smoothstep(.16,.42,grain(p*.21,.21).a*grain(p*.33+V.xz*.35,.33).a)*near*(1.-close);
  seen+=(sunny*lit*.9+vec3(1.,.8,.5)*map.a*lamps*2.)*spark*white;
  vec3 H=normalize(L+V);
  seen+=sunny*lit*white*(.020*pow(max(0.,dot(n,H)),24.)+.05*pow(1.-clamp(dot(n,V),0.,1.),4.)*max(0.,-dot(V,L)));
  gl_FragColor=vec4(seen,1.);
  #ifdef USE_FOG
    // The haze over a valley is deep, and thin higher up.
    float haze=1.-exp(-fogDensity*fogDensity*far*far*mix(1.,.35,smoothstep(-300.,500.,vWorld.y)));
    gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,min(.93,haze));
  #endif
  #include <colorspace_fragment>
}`
export const groundUniforms = { snow: '#f3f6fa', stone: '#6f7278', dark: '#3b3e45', pine: '#22332d', mapped: 1, lamps: 0 }
