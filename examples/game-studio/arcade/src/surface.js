// Light for shaders of the games: sun and lamps with their shadows, and the sky from all sides.
// A fragment shader begins with `surfaceLight`, and gives `lit` a colour and a normal in the world.
export const surfaceVertexPars = `#include <common>
#include <shadowmap_pars_vertex>
varying vec3 vWorld;
varying vec3 vSeen;
`
/** At the end of `main`. It needs `vec3 place`, in the space of the object. */
export const surfaceVertex = `
  vec3 transformedNormal=normalMatrix*normal;
  vec4 worldPosition=modelMatrix*vec4(place,1.);
  vWorld=worldPosition.xyz;
  vec4 mvPosition=viewMatrix*worldPosition;
  vSeen=mvPosition.xyz;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*mvPosition;
`
export const surfaceLight = `#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <fog_pars_fragment>
uniform sampler2D softnSky;
uniform float softnSkyStrength, softnSkyAngle;
varying vec3 vWorld;
varying vec3 vSeen;

vec3 heaven(vec3 r,float rough) {
  vec2 at=vec2((atan(r.z,r.x)+softnSkyAngle)*RECIPROCAL_PI2+.5,asin(clamp(r.y,-1.,1.))*RECIPROCAL_PI+.5);
  return softnSkyStrength*textureLod(softnSky,at,rough*7.).rgb;
}
/** One lamp on a surface. All directions are seen from the camera. */
vec3 gleam(IncidentLight lamp,vec3 base,vec3 n,vec3 V,float rough,float metal) {
  float d=max(0.,dot(n,lamp.direction));
  if(d<=0.)return vec3(0.);
  vec3 H=normalize(lamp.direction+V);
  float a=max(.0025,rough*rough),a2=a*a,h=max(0.,dot(n,H)),v=max(.02,dot(n,V)),q=h*h*(a2-1.)+1.;
  float spread=a2/(q*q),k=a*.5+.03;
  vec3 f0=mix(vec3(.04),base,metal),f=f0+(1.-f0)*pow(1.-clamp(dot(V,H),0.,1.),5.);
  return lamp.color*d*RECIPROCAL_PI*(base*(1.-metal)+f*min(60.,spread/(4.*(d*(1.-k)+k)*(v*(1.-k)+k))));
}
/** \`n\` is the normal with its grain, \`N\` that of the shape. \`open\` says how much of the sky a place sees. */
vec3 lit(vec3 base,vec3 n,vec3 N,vec3 V,float rough,float metal,float open) {
  vec3 seen=vec3(0.),e=normalize((viewMatrix*vec4(n,0.)).xyz),E=normalize((viewMatrix*vec4(N,0.)).xyz),eye=normalize(-vSeen);
  IncidentLight lamp;
  #if NUM_DIR_LIGHTS > 0
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    getDirectionalLightInfo(directionalLights[ i ],lamp);
    // The shape itself turns away from the sun before the grain on it does.
    lamp.color*=smoothstep(-.08,.12,dot(E,lamp.direction));
    #if defined(USE_SHADOWMAP) && UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS
    if(receiveShadow)lamp.color*=getShadow(directionalShadowMap[ i ],directionalLightShadows[ i ].shadowMapSize,directionalLightShadows[ i ].shadowIntensity,
      directionalLightShadows[ i ].shadowBias,directionalLightShadows[ i ].shadowRadius,vDirectionalShadowCoord[ i ]);
    #endif
    seen+=gleam(lamp,base,e,eye,rough,metal);
  }
  #pragma unroll_loop_end
  #endif
  #if NUM_POINT_LIGHTS > 0
  for(int j=0;j<NUM_POINT_LIGHTS;j++) {
    getPointLightInfo(pointLights[j],vSeen,lamp);
    seen+=gleam(lamp,base,e,eye,rough,metal);
  }
  #endif
  #if NUM_SPOT_LIGHTS > 0
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
    getSpotLightInfo(spotLights[ i ],vSeen,lamp);
    #if defined(USE_SHADOWMAP) && UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS
    if(receiveShadow && lamp.visible)lamp.color*=getShadow(spotShadowMap[ i ],spotLightShadows[ i ].shadowMapSize,spotLightShadows[ i ].shadowIntensity,
      spotLightShadows[ i ].shadowBias,spotLightShadows[ i ].shadowRadius,vSpotLightCoord[ i ]);
    #endif
    seen+=gleam(lamp,base,e,eye,rough,metal);
  }
  #pragma unroll_loop_end
  #endif
  vec3 r=reflect(-V,n),f0=mix(vec3(.04),base,metal),f=f0+(max(vec3(1.-rough),f0)-f0)*pow(1.-clamp(dot(n,V),0.,1.),5.);
  r.y=abs(r.y);
  seen+=base*(1.-metal)*heaven(normalize(vec3(n.x,max(-.2,n.y)+.12,n.z)),.85)*open*(.62+.38*n.y);
  seen+=f*heaven(r,rough)*open*smoothstep(-.5,.3,dot(r,N));
  return seen+ambientLightColor*RECIPROCAL_PI*base*open;
}
/** The end of every surface: air in front of it, and the colours of the screen. */
vec4 aired(vec3 seen) {
  float far=length(vSeen);
  #ifdef USE_FOG
    seen=mix(seen,fogColor,1.-exp(-fogDensity*fogDensity*far*far));
  #endif
  return vec4(seen,1.);
}
`
