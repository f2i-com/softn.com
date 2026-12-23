import { toneCurves, type ToneCurve } from './cinema-settings';

/** Optional effects in the existing linear colour/depth pass. Defaults are neutral. */
export interface GameLens {
  /** Exposure adjustment in stops. */
  exposure?: number;
  filmic?: boolean;
  saturation?: number;
  contrast?: number;
  /** Negative cools the image, positive warms it. */
  warmth?: number;
  vignette?: number;
  antialias?: boolean;
  /** 'fast' filters the finished picture. 'fine' draws four samples per pixel, and
   * falls back to 'fast' on phones, in performance quality or when memory is short.
   * 'temporal' averages a run of pictures, each moved by part of a pixel. It also
   * smooths shiny specks, thin wires and the noise of the other effects. */
  edges?: 'fast'|'fine'|'temporal';
  /** Resolve a larger linear-light image on small canvases at full quality. */
  supersample?: boolean;
  /** Maximum defocus radius in pixels at 1080p. */
  aperture?: number;
  /** Distance along the camera's viewing axis, in world units. */
  focusDistance?: number;
  /** Half-width of the sharp zone, in world units. */
  focusRange?: number;
  /** Screen-space reflection weight, maximum ray length and optional floor band. */
  reflections?: number;
  reflectionDistance?: number;
  reflectionHeight?: number;
  /** Contact shading reach in world units. */
  occlusionRadius?: number;
  /** Density at or below mistHeight, exponential falloff above the layer. */
  mist?: number;
  mistColor?: string;
  mistHeight?: number;
  mistFalloff?: number;
  mistDistance?: number;
  scattering?: number;
  /** How much the mist catches of the sun. With its shadows this draws the shafts. */
  sunScattering?: number;
  /** Short shadows where things touch, too fine for the shadow map. */
  contactShadows?: number;
  /** Their reach in world units. */
  contactDistance?: number;
  /** How bright light turns into display colour. Without it, `filmic` decides. */
  toneMapping?: ToneCurve;
  /** Follow the brightness of the picture as an eye does. */
  autoExposure?: number;
  /** Part of a frame the shutter stays open. A film camera has 0.5. */
  motionBlur?: number;
  sharpen?: number;
  grain?: number;
  /** Red and blue drift apart towards the corners. */
  fringe?: number;
}

const between = (v:unknown,lo:number,hi:number) => v===undefined ||
  typeof v==='number' && v>=lo && v<=hi;
export function validLens(value:unknown):value is GameLens {
  if (!value || typeof value!=='object' || Array.isArray(value)) return false;
  const v=value as GameLens;
  return (v.filmic===undefined || typeof v.filmic==='boolean') &&
    (v.antialias===undefined || typeof v.antialias==='boolean') &&
    (v.supersample===undefined || typeof v.supersample==='boolean') &&
    (v.edges===undefined || v.edges==='fast' || v.edges==='fine' || v.edges==='temporal') &&
    (v.toneMapping===undefined || toneCurves.includes(v.toneMapping)) &&
    between(v.sunScattering,0,5) && between(v.contactShadows,0,1) && between(v.contactDistance,.05,5) &&
    between(v.autoExposure,0,1) && between(v.motionBlur,0,1) && between(v.sharpen,0,1) &&
    between(v.grain,0,1) && between(v.fringe,0,1) &&
    between(v.exposure,-6,6) && between(v.saturation,0,2) && between(v.contrast,0,2) &&
    between(v.warmth,-1,1) && between(v.vignette,0,1) && between(v.aperture,0,24) &&
    between(v.focusDistance,.01,10000) && between(v.focusRange,0,10000) &&
    between(v.reflections,0,1) && between(v.reflectionDistance,.1,500) &&
    between(v.reflectionHeight,-10000,10000) && between(v.occlusionRadius,.05,10) &&
    between(v.mist,0,2) && between(v.mistHeight,-10000,10000) && between(v.mistFalloff,0,10) &&
    between(v.mistDistance,.1,1000) && between(v.scattering,0,5) &&
    (v.mistColor===undefined || typeof v.mistColor==='string' && /^#[0-9a-f]{6}$/i.test(v.mistColor));
}

// The caps bound both the allocation and read bandwidth on the worker.
// Never supersample a dynamic performance downgrade.
export function lensScale(width:number,height:number,lens:GameLens|undefined,fast:boolean) {
  const wanted=lens?.supersample && !fast ? 1.5 : 1;
  return Math.min(wanted,3072/Math.max(width,height),Math.sqrt(2097152/(width*height)));
}

const phone=typeof navigator!=='undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent ?? '');
/** Samples per pixel for the scene target. Four cost about 100 MB more at full HD. */
export function edgeSamples(lens:GameLens|undefined,fast:boolean,most:number) {
  return lens?.edges==='fine' && !fast && !phone && most>=4 ? 4 : 0;
}
/** Take their memory only while plenty is left. A streamed world would otherwise
 * be refused its next models to keep the edges smooth. */
export function reserveSamples(samples:number,bytes:number,reserve?:(bytes:number)=>boolean) {
  return samples && (!reserve || reserve(bytes+48*1024*1024) && reserve(bytes)) ? samples : 0;
}

// Sample the unmodified linear colour target. Both camera projections use
// inverse projection to recover depth. No intermediate targets or readback.
export const lensShader = `
uniform vec4 grading;
uniform vec3 focus;
uniform float vignette;
uniform bool useFilm;
// Zero is off. The older filter (1) reads diagonal edges the wrong way round.
// Scenes that chose it keep their look. -1 follows the edge.
uniform float smoothEdges;
float luma(vec3 c) {return dot(c,vec3(.2126,.7152,.0722));}
vec3 edgeFilter(vec2 uv,vec3 base) {
  vec2 px=1./vec2(textureSize(image,0));
  float nw=luma(texture2D(image,uv+px*vec2(-1.,1.)).rgb);
  float ne=luma(texture2D(image,uv+px).rgb);
  float sw=luma(texture2D(image,uv-px).rgb);
  float se=luma(texture2D(image,uv+px*vec2(1.,-1.)).rgb);
  float low=min(luma(base),min(min(nw,ne),min(sw,se)));
  float high=max(luma(base),max(max(nw,ne),max(sw,se)));
  if(high-low<max(.018,.1*high))return base;
  vec2 d=vec2(sw+se-nw-ne,nw+sw-ne-se);
  d.y*=smoothEdges;
  float damp=max((nw+ne+sw+se)*.03125,.008);
  d=px*clamp(d/(min(abs(d.x),abs(d.y))+damp),-6.,6.);
  vec3 a=.5*(texture2D(image,uv-d/6.).rgb+texture2D(image,uv+d/6.).rgb);
  vec3 b=.5*a+.25*(texture2D(image,uv-d*.5).rgb+texture2D(image,uv+d*.5).rgb);
  return luma(b)<low || luma(b)>high ? a : b;
}
float blurRadius(float z) {
  float separation=max(0.,abs(z-focus.x)-focus.y);
  return focus.z*clamp(2.*separation/max(.001,z),0.,1.);
}
vec3 lensSample(vec2 uv,vec3 base) {
  vec2 px=1./vec2(textureSize(image,0));
  float z=-positionAt(uv).z;
  float radius=blurRadius(z);
  if(radius<.6) return base;
  vec3 sum=base;
  float weight=1.;
  vec2 dir=vec2(1.,0.);
  int samples=fastEffects ? 10 : 20;
  for(int i=0;i<samples;++i){
    dir=mat2(-.737369,.67549,-.67549,-.737369)*dir;
    float r=radius*sqrt((float(i)+.5)/float(samples));
    vec2 tap=uv+dir*r*px;
    float tz=-positionAt(tap).z;
    // Avoid smearing in-focus foreground silhouettes over distant scenery.
    float accept=tz<z ? smoothstep(r-.65,r+.35,blurRadius(tz)) : 1.;
    sum+=textureLod(image,tap,0.).rgb*accept;
    weight+=accept;
  }
  return sum/weight;
}
vec3 grade(vec3 rgb,vec2 uv) {
  rgb=max(vec3(0.),rgb*grading.x*vec3(1.+grading.w*.28,1.,1.-grading.w*.24));
  rgb=max(vec3(0.),mix(vec3(luma(rgb)),rgb,grading.y));
  rgb=max(vec3(0.),(rgb-.18)*grading.z+.18);
  if(useFilm) {
    // Rational filmic shoulder in linear space, bounded for half-float highlights.
    rgb=min(rgb,vec3(100.));
    rgb=clamp((rgb*(2.51*rgb+.03))/(rgb*(2.43*rgb+.59)+.14),0.,1.);
  }
  vec2 p=uv*2.-1.;
  return rgb*(1.-vignette*smoothstep(.14,1.9,dot(p,p)));
}`;
