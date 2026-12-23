import * as THREE from 'three';
import { maxTextureAssets } from '../../container/src/studio-textures';
import { waterVertex, waterFragment } from './water';
import { validateMaterialGraph, type MaterialGraph } from './materialGraph';
declare const __SOFTN_GAME_GUEST__: boolean;

export const shaderStyles = ['Toon', 'Water', 'Mirror', 'Hologram', 'Custom', 'Program'] as const;
export type UniformInput = number | boolean | string | number[];
export interface ShaderTexture {
  width: number; height: number; rgba: string; linear?: boolean;
  /** Packed Studio games use an empty rgba string and a worker-owned map. */
  archiveId?: number;
}
export const shaderSamplers = ['imageMap', 'imageMap1', 'imageMap2', 'imageMap3'] as const;
export interface ShaderProgram {
  vertex: string;
  fragment: string;
  uniforms: Record<string, UniformInput>;
  /** GLSL 3 uses explicit fragment outputs. The compatibility mode accepts gl_FragColor. */
  glsl3?: boolean;
  transparent?: boolean;
  wireframe?: boolean;
  depthWrite?: boolean;
  /** Provide a filtered texture of the opaque scene for screen-space effects. */
  sceneColor?: boolean;
  /** Bind Three.js light, shadow and fog uniforms in the renderer. */
  sceneLights?: boolean;
  texture?: ShaderTexture;
  /** Additional imageMap1 … imageMap3. A null entry leaves that slot free. */
  maps?: (ShaderTexture | null)[];
}

export function shaderTextureBytes(program?: ShaderProgram) {
  const size=(t?:ShaderTexture|null)=>!t ? 0 : t.archiveId===undefined ? t.rgba.length : Math.ceil(4*t.width*t.height/3)*4;
  return size(program?.texture) + (program?.maps ?? []).reduce((n,t)=>n+size(t),0);
}

export function samplerPatch(program: Pick<ShaderProgram, 'texture'|'maps'>, slot: number, texture?: ShaderTexture) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= shaderSamplers.length) throw new Error('Invalid texture slot.');
  if (!slot) return { texture };
  const maps = [...program.maps ?? []];
  while (maps.length < slot) maps.push(null);
  maps[slot - 1] = texture ?? null;
  while (maps.length && !maps.at(-1)) maps.pop();
  return { maps: maps.length ? maps : undefined };
}

export function defaultProgram(): ShaderProgram {
  return {
    glsl3: true, uniforms: { bands: 7 },
    vertex: `uniform float time;
uniform float strength;
out vec3 vPoint;
out vec3 vNormal;
out vec2 vUv;

void main() {
  vNormal = normalMatrix * normal;
  vUv = uv;
  vPoint = position;
  float wave = sin(5.0 * position.y + 2.0 * time);
  vec3 p = position + normal * (0.055 * strength * wave);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
    fragment: `uniform float time;
uniform float bands;
uniform vec3 pigment;
uniform vec3 accent;
in vec3 vPoint;
in vec3 vNormal;
in vec2 vUv;
out vec4 outputColor;

void main() {
  vec3 n = normalize(vNormal);
  float phase = time + bands * vPoint.y + sin(4.0 * vPoint.x + time);
  float pulse = smoothstep(-0.75, 0.75, sin(phase));
  vec3 color = mix(pigment * 0.35, accent, pulse);
  color *= 0.7 + 0.35 * dot(n, normalize(vec3(0.5, 0.8, 1.0)));
  outputColor = linearToOutputTexel(vec4(color, 1.0));
}`,
  };
}
export interface SurfaceShader {
  style: typeof shaderStyles[number];
  accent: string;
  strength: number;
  speed: number;
  /** A GLSL expression returning a linear RGB vec3. */
  expression?: string;
  program?: ShaderProgram;
  /** Editable source for a generated program. Stripped from the playable archive. */
  graph?: MaterialGraph;
  mirror?: { face:'+X'|'-X'|'+Y'|'-Y'|'+Z'|'-Z'; roughness:number };
  water?: { reflectivity: number; clarity: number };
}

export const defaultExpression = 'mix(base, accent, strength * (0.5 + 0.5 * sin(p.y * 8.0 + time)))';
export function createShader(style: SurfaceShader['style']): SurfaceShader {
  return {
    style, speed: 1, strength: 0.7, accent: style === 'Toon' ? '#ffc66e' : '#52ffff',
    ...(style === 'Mirror' ? {mirror:{face:'+Z' as const,roughness:0},strength:.95} : {}),
    ...(style === 'Water' ? {water:{reflectivity:.55,clarity:.2}} : {}),
    ...(style === 'Custom' ? { expression: defaultExpression } : {}),
    ...(style === 'Program' ? { program: defaultProgram() } : {}),
  };
}

export function validateShader(value: unknown): asserts value is SurfaceShader {
  const s = value as SurfaceShader;
  if (!s || !shaderStyles.includes(s.style) || typeof s.accent !== 'string' ||
      !/^#[0-9a-f]{6}$/i.test(s.accent) || !Number.isFinite(s.strength) || s.strength < 0 ||
      s.strength > 1 || !Number.isFinite(s.speed) || s.speed < 0 || s.speed > 10 ||
      (s.style === 'Custom' && typeof s.expression !== 'string')) {
    throw new Error('Invalid shader settings.');
  }
  if (s.style === 'Program') validateProgram(s.program);
  else if (s.program !== undefined) throw new Error('Choose Program for a full GLSL shader.');
  if (s.style==='Mirror' ? !s.mirror || !Object.prototype.hasOwnProperty.call(mirrorAxes,s.mirror.face) ||
      !Number.isFinite(s.mirror.roughness) || s.mirror.roughness<0 || s.mirror.roughness>1 : s.mirror!==undefined)
    throw new Error('Invalid mirror face or roughness.');
  if (s.water !== undefined && (s.style !== 'Water' || !s.water ||
      [s.water.reflectivity,s.water.clarity].some(n => !Number.isFinite(n) || n < 0 || n > 1))) {
    throw new Error('Invalid water settings.');
  }
  if (s.graph !== undefined) {
    if (s.style !== 'Program') throw new Error('A material graph needs a compiled program.');
    validateMaterialGraph(s.graph);
  }
  // Only expressions belong inside the shared shader, never tokens that can
  // introduce declarations, preprocessor directives or a new main function.
  if (s.expression !== undefined && (typeof s.expression !== 'string' || s.expression.length > 1024 ||
      !s.expression.trim() || /[^a-zA-Z0-9_.,()+*/%?!:<> \t\r\n-]|\/[/*]/.test(s.expression))) {
    throw new Error('Enter one GLSL color expression without a semicolon or comments.');
  }
}

export function validateTexture(t?: ShaderTexture | null) {
  if (!t || ![t.width, t.height].every(n => Number.isInteger(n) && n > 0 && n <= 512) ||
      (t.linear !== undefined && typeof t.linear !== 'boolean')) throw new Error('Invalid sampler texture.');
  if(t.archiveId!==undefined) {
    if(typeof __SOFTN_GAME_GUEST__==='undefined' || !__SOFTN_GAME_GUEST__ || t.rgba!=='' ||
        !Number.isInteger(t.archiveId) || t.archiveId<0 || t.archiveId>=maxTextureAssets)
      throw new Error('Invalid packed sampler texture.');
    return;
  }
  const bytes = 4 * t.width * t.height;
  const padding = (3 - bytes % 3) % 3;
  if (typeof t.rgba !== 'string' || t.rgba.length !== Math.ceil(bytes / 3) * 4 ||
      /[^a-zA-Z0-9+/]/.test(t.rgba.slice(0, t.rgba.length - padding)) ||
      !t.rgba.endsWith('='.repeat(padding))) throw new Error('Invalid sampler texture.');
}

function validateProgram(p?: ShaderProgram) {
  if (!p || !p.uniforms || typeof p.uniforms !== 'object' || Array.isArray(p.uniforms) ||
      Object.keys(p.uniforms).length > 64 || [p.glsl3, p.transparent, p.wireframe, p.depthWrite, p.sceneColor, p.sceneLights]
        .some(v => v !== undefined && typeof v !== 'boolean')) throw new Error('Check the program settings and uniforms.');
  for (const source of [p.vertex, p.fragment]) {
    if (typeof source !== 'string' || !source.trim() || source.length > 65536 || source.includes('\0')) {
      throw new Error('Both shaders need source code up to 65,536 characters each.');
    }
    if (/^\s*#\s*version\b/m.test(source)) throw new Error('Remove #version and choose the GLSL version in the editor.');
  }
  if (p.maps !== undefined && (!Array.isArray(p.maps) || p.maps.length > shaderSamplers.length - 1)) {
    throw new Error('Use up to four textures per material.');
  }
  for (const [index, t] of [p.texture, ...p.maps ?? []].entries()) {
    if (index ? t === null : t === undefined) continue;
    validateTexture(t);
  }
  for (const [name, value] of Object.entries(p.uniforms)) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(name) || name.startsWith('gl_') ||
        ['time','strength','accent','pigment','softnViewport','softnSceneReady','softnSceneColor','softnSky','softnSkyAngle','softnSkyStrength',
          ...shaderSamplers,'prototype'].includes(name) || name in Object.prototype) {
      throw new Error('Reserved or invalid uniform name ' + name);
    }
    if (typeof value === 'boolean' || Number.isFinite(value) ||
        (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) ||
        (Array.isArray(value) && value.length >= 2 && value.length <= 4 && value.every(Number.isFinite))) continue;
    throw new Error('Uniform ' + name + ' must be a number, boolean, hex color or vector of 2–4 numbers.');
  }
}

function shaderValue(value: UniformInput) {
  if (typeof value === 'string') return new THREE.Color(value);
  if (!Array.isArray(value)) return value;
  if (value.length === 2) return new THREE.Vector2().fromArray(value);
  if (value.length === 3) return new THREE.Vector3().fromArray(value);
  return new THREE.Vector4().fromArray(value);
}

export function imageUniform(t: NonNullable<ShaderProgram['texture']>) {
  const packed=typeof __SOFTN_GAME_GUEST__!=='undefined' && __SOFTN_GAME_GUEST__ && t.archiveId!==undefined;
  let bytes:Uint8Array<ArrayBuffer>|null=null;
  if(!packed) {
    const raw = atob(t.rgba);
    if (raw.length !== t.width * t.height * 4) throw new Error('Invalid RGBA length.');
    bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  }
  const texture = new THREE.DataTexture(bytes, t.width, t.height);
  if(packed)texture.userData.softnTextureId=t.archiveId;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (!t.linear) texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const vertex = `
  varying vec3 point;
  varying vec3 surfaceNormal;
  varying vec3 tint;
  varying vec3 eye;
  uniform float time;
  uniform float strength;
  void main(){
    point = position;
    vec3 pos = position;
    #ifdef WAVES
      pos.y += strength * (0.065 * sin(pos.x * 4.0 + time) + 0.035 * cos(pos.z * 6.2 + time * 1.4));
    #endif
    #ifdef USE_COLOR
      tint = color.rgb;
    #else
      tint = vec3(1.);
    #endif
    surfaceNormal = normalMatrix * normal;
    vec4 mv = modelViewMatrix * vec4(pos,1.0);
    eye = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

const mirrorAxes={'+X':1,'-X':-1,'+Y':2,'-Y':-2,'+Z':3,'-Z':-3};
const mirrorVertex=`
  uniform mat4 softnMirrorVP;
  varying vec4 projected;
  varying vec3 localNormal;
  void main(){
    projected=softnMirrorVP*modelMatrix*vec4(position,1.0);
    localNormal=normal;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
  }`;
const mirrorFragment=`
  varying vec4 projected;
  varying vec3 localNormal;
  uniform sampler2D softnMirror;
  uniform float softnMirrorReady, strength, mirrorRoughness;
  uniform vec3 pigment;
  void main(){
    vec3 result=pigment;
    const int face=SOFTN_MIRROR_AXIS;
    vec2 uv=projected.xy/max(projected.w,0.00001);
    if(softnMirrorReady>0.5 && projected.w>0.0 &&
       localNormal[abs(face)-1]*sign(float(face))>0.99 &&
       all(greaterThanEqual(uv,vec2(0.0))) && all(lessThanEqual(uv,vec2(1.0)))){
      vec3 image=texture2D(softnMirror,uv,mirrorRoughness*6.0).rgb;
      result=mix(pigment,image,strength);
    }
    gl_FragColor=vec4(result,1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function fragmentSource(shader: SurfaceShader) {
  validateShader(shader);
  if (shader.program) return shader.program.fragment;
  if (shader.style==='Mirror') return mirrorFragment;
  const expressions = {
    Toon: 'mix(base * (0.55 + light), base * (0.45 + floor(light * 3.0) * 0.38) + accent * rim * 0.32, strength)',
    Water: 'mix(base, accent, strength * (0.24 + 0.5 * rim + 0.6 * smoothstep(0.82, 1.0, sin(5.0 * p.x + sin(5.0*p.z+time) + time))))',
    Hologram: 'mix(base * 0.24, accent, strength * (0.35 + rim + 0.22 * sin(75.0 * p.y + time * 5.0)))',
    Custom: shader.expression,
    Program: undefined,
  };
  return `varying vec3 point;
    varying vec3 surfaceNormal;
    varying vec3 tint;
    varying vec3 eye;
    uniform vec3 pigment;
    uniform vec3 accent;
    uniform float time;
    uniform float strength;
    void main() {
      vec3 p = point;
      vec3 base = pigment * tint;
      vec3 n = normalize(surfaceNormal);
      float light = max(dot(n,normalize(vec3(-0.55,0.8,0.5))),0.0);
      float rim = pow(1.0 - min(1.0,abs(dot(normalize(eye), n))), 2.5);
      vec3 result = (${expressions[shader.style]});
      gl_FragColor = vec4(result, 1.0);
      #include <colorspace_fragment>
    }`;
}

export function shaderMaterial(surface: SurfaceShader, base: THREE.MeshStandardMaterial) {
  const fragmentShader = fragmentSource(surface);
  const program = surface.program;
  const extra: Record<string, THREE.IUniform> = {};
  if (program) {
    if (program.sceneLights) {
      extra.softnSky = {value:null};
      extra.softnSkyAngle = {value:0};
      extra.softnSkyStrength = {value:0};
    }
    for (const [name, value] of Object.entries(program.uniforms)) extra[name] = { value: shaderValue(value) };
    [program.texture, ...program.maps ?? []].forEach((tex,i) => {
      if (tex) extra[shaderSamplers[i]] = { value: imageUniform(tex) };
    });
  }
  if (program?.sceneColor || surface.water) {
    extra.softnViewport = { value:new THREE.Vector2(1,1) };
    extra.softnSceneColor = { value:null };
    extra.softnSceneReady = { value:0 };
  }
  if (surface.water) {
    extra.reflectivity = {value:surface.water.reflectivity};
    extra.clarity = {value:surface.water.clarity};
  }
  if(surface.mirror)extra.mirrorRoughness={value:surface.mirror.roughness};
  if(surface.water || surface.mirror){
    extra.softnMirror = {value:null};
    extra.softnMirrorReady = {value:0};
    extra.softnMirrorVP = {value:new THREE.Matrix4()};
  }
  const native = program?.sceneLights && !(typeof __SOFTN_GAME_GUEST__ !== 'undefined' && __SOFTN_GAME_GUEST__);
  return new THREE.ShaderMaterial({
    vertexShader: surface.mirror ? mirrorVertex : surface.water ? waterVertex : program?.vertex ?? vertex,
    fragmentShader: surface.water ? waterFragment : fragmentShader,
    ...(program?.glsl3 ? { glslVersion: THREE.GLSL3 } : {}),
    transparent: program?.transparent ?? false, wireframe: program?.wireframe ?? false,
    depthWrite: program?.depthWrite ?? true,
    defines: {
      ...program?.sceneColor && { SOFTN_SCENE_COLOR:1 },
      ...surface.mirror && { SOFTN_MIRROR_AXIS:mirrorAxes[surface.mirror.face] },
      ...surface.water && { SOFTN_SCENE_COLOR:1, SOFTN_WATER:1 },
      ...program?.sceneLights && { SOFTN_SCENE_LIGHTS:1 },
      ...surface.style === 'Water' && { WAVES:1 },
    },
    lights:!!native, fog:!!native,
    uniforms: {
      ...extra,
      ...native && THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]),
      time: { value: 0 }, strength: { value: surface.strength },
      pigment: { value: base.color.clone() }, accent: { value: new THREE.Color(surface.accent) },
    },
    vertexColors: base.vertexColors, side: base.side,
  });
}
