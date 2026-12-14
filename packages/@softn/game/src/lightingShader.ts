// Use the same lights and shadow maps as Three's standard surfaces. The
// unrolled loops let WebGL 2 index each shadow sampler with a constant.
export const lampVertex = `#include <common>
#include <shadowmap_pars_vertex>`;
export const lampShadows = `#include <shadowmap_vertex>`;

export const lampFragment = `#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <fog_pars_fragment>
uniform sampler2D softnSky;
uniform float softnSkyStrength;
uniform float softnSkyAngle;
vec3 studioSky(vec3 ray,float rough) {
  vec3 r = inverseTransformDirection(ray,viewMatrix);
  vec2 coord=vec2((atan(r.z,r.x)+softnSkyAngle)*RECIPROCAL_PI2+.5,asin(clamp(r.y,-1.,1.))*RECIPROCAL_PI+.5);
  return softnSkyStrength*textureLod(softnSky,coord,rough*7.).rgb;
}

vec4 studioFog(vec4 surface, float depth) {
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float factor = 1.0-exp(-fogDensity*fogDensity*depth*depth);
    #else
      float factor = smoothstep(fogNear,fogFar,depth);
    #endif
    surface.rgb = mix(surface.rgb,fogColor,factor);
  #endif
  return surface;
}

vec3 studioDirect(IncidentLight lamp, vec3 base, vec3 n, vec3 viewDir, float roughness, float metallic) {
  float d = max(dot(n,lamp.direction),0.);
  vec3 h = normalize(lamp.direction+viewDir);
  float power = min(512.,max(1.,2./max(pow4(roughness),0.0039)-2.));
  float shine = (power+8.) * 0.125 * pow(max(dot(n,h),0.),power);
  vec3 f0 = mix(vec3(0.04),base,metallic);
  vec3 fresnel = f0 + (vec3(1.)-f0)*pow(1.-clamp(dot(viewDir,h),0.,1.),5.);
  return lamp.color * d * RECIPROCAL_PI * (base*(1.-metallic) + shine * fresnel);
}
vec3 studioLit(vec3 base, vec3 n, vec3 viewDir, float roughness, float metallic, vec3 p) {
  vec3 bounce = ambientLightColor;
  vec3 result = vec3(0.);
  IncidentLight lamp;
  #if NUM_HEMI_LIGHTS > 0
  for (int j=0;j<NUM_HEMI_LIGHTS;j++) bounce += getHemisphereLightIrradiance(hemisphereLights[j],n);
  #endif
  #if NUM_DIR_LIGHTS > 0
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    getDirectionalLightInfo(directionalLights[ i ],lamp);
    #if defined(USE_SHADOWMAP) && UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS
    {
      DirectionalLightShadow sh = directionalLightShadows[ i ];
      if (receiveShadow) lamp.color *= getShadow(directionalShadowMap[ i ],sh.shadowMapSize,sh.shadowIntensity,sh.shadowBias,sh.shadowRadius,vDirectionalShadowCoord[ i ]);
    }
    #endif
    result += studioDirect(lamp,base,n,viewDir,roughness,metallic);
  }
  #pragma unroll_loop_end
  #endif
  #if NUM_POINT_LIGHTS > 0
  for (int j=0;j<NUM_POINT_LIGHTS;j++) {
    getPointLightInfo(pointLights[j],p,lamp);
    result += studioDirect(lamp,base,n,viewDir,roughness,metallic);
  }
  #endif
  #if NUM_SPOT_LIGHTS > 0
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
    getSpotLightInfo(spotLights[ i ],p,lamp);
    #if defined(USE_SHADOWMAP) && UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS
    {
      SpotLightShadow sh = spotLightShadows[ i ];
      if (receiveShadow && lamp.visible) lamp.color *= getShadow(spotShadowMap[ i ],sh.shadowMapSize,sh.shadowIntensity,sh.shadowBias,sh.shadowRadius,vSpotLightCoord[ i ]);
    }
    #endif
    result += studioDirect(lamp,base,n,viewDir,roughness,metallic);
  }
  #pragma unroll_loop_end
  #endif
  if (softnSkyStrength>0.) {
    vec3 f0=mix(vec3(.04),base,metallic);
    float grazing=pow(1.-clamp(dot(n,viewDir),0.,1.),5.);
    vec3 f=f0+(max(vec3(1.-roughness),f0)-f0)*grazing;
    result+=studioSky(reflect(-viewDir,n),roughness)*f + studioSky(n,1.)*base*(1.-metallic)*.55;
  }
  return result + bounce*RECIPROCAL_PI*base*(1.-metallic*0.75);
}`;
