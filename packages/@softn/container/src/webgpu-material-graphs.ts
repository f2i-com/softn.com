import type * as Three from 'three';
import { globals,mapping,cells,beams,facets,crystal } from './webgpu-material-nodes';
import { optics,inlay } from './webgpu-material-optics';

type GPU=typeof import('three/webgpu');
type Native=InstanceType<GPU['NodeMaterial']>;
export interface GraphVariant {
  type:'graph';
  mode:'screen'|'beams'|'crystal'|'graph';
  pbr?:boolean;
  screen?:boolean;
  kernel?:string;
  maps?:string[];
  offset?:[number,number,number];
}

// A graph program is accepted only when both its generated helper library
// and its operation sequence are known. Numeric socket values may be edited.
// Unknown operations and arbitrary GLSL must stay on WebGL.
const graphs=new Map<number,number>([
  // Glass, linked thickness and transmissive Principled.
  [4058405495,239058620],[158381628,239058620],[1332122585,239058620],[594793873,239058620],
  // Brick, rotated coordinates, glass, velvet and weighted closures.
  [2706185431,1632227030],
  // Four-map PBR, clamped and snapped UV emission, transparent emission.
  [2077516463,3053571851],[2973625042,2783861975],[4045243125,2783861975],[4286004932,3734742823],
  // Bump / facing, hue with normal map, additive Voronoi layers.
  [770222758,1610411911],[2145156056,2869679837],[2265433042,3170966442],
  // Checker and value noise ramps.
  [818101875,3734742823],[3705359545,250713329],
  // Native Studio socket pairs, with and without a mesh bounding box.
  // Checker, Noise, Image, Voronoi Distance, Diffuse, Principled.
  [118382146,3734742823],[3508448112,3734742823],[96601905,250713329],[3780173071,250713329],
  [1230465200,2783861975],[431994874,2783861975],[3988896368,3170966442],[4067892994,3170966442],
  [310519951,3734742823],[907937953,3734742823],[1329163798,3734742823],[218078620,3734742823],
  // Emission, Transparent, Brick, Toon, Velvet and Glossy.
  [1052091815,3734742823],[4160488209,3734742823],[1266614568,3734742823],[3328674706,3734742823],
  [2826107307,3948116489],[2465518361,3948116489],[1946440381,2675981702],[3035000063,2675981702],
  [43461334,733736614],[2143560596,733736614],[2128371428,3143677817],[3817065406,3143677817],
]);
// Previously exported programs predate the studioSky helper. Both libraries
// lower to the same native PBR code, with environment lighting from Three.
const skyLibraries=new Map([
  [1237266343,3734742823],[4188549191,239058620],[1774155083,1632227030],[1262967947,3053571851],
  [1611681367,2783861975],[1377436679,1610411911],[370262877,2869679837],[1760800042,3170966442],
  [3253828977,250713329],
]);
const decimal=/(?<![a-zA-Z0-9_.])-?(?:\d+\.\d*|\.\d+|\d+e[+-]?\d+)(?:e[+-]?\d+)?/gi;
const identifiers=new Set(('generated worldPoint localPoint surfaceNormal texCoord eye normalize cos sin abs length clamp floor min max '+
  'step smoothstep mix dot fract pow mod equal true false distanceToSite valueNoise').split(' '));
const helpers=new Set('Light HSV Bump Normal Glass Reflectance Rotate Brick Toon Gloss Velvet Cells'.split(' '));

// Translate expressions token by token. Delimiters outside a math expression,
// directives, resource declarations, loops and unrecognized names are rejected.
function translate(input:string) {
  const tokens=input.match(/(?:\d+\.\d*|\.\d+|\d+)(?:e[+-]?\d+)?|[a-zA-Z_]\w*|\S/g) ?? [];
  const result:string[]=[];
  for(const word of tokens) {
    if(/^[0-9.]/.test(word) && word!=='.') {
      if(!Number.isFinite(+word) || +word>1e10)throw Error();
      result.push(word);
    } else if(/^(?:vec[234]|mat2)$/.test(word)) result.push(word==='mat2'?'mat2x2f':word+'f');
    else if(word.startsWith('studio') && helpers.has(word.slice(6)))result.push('sn'+word.slice(6));
    else if(word==='mod')result.push('snMod');
    else if(word==='valueNoise')result.push('snNoise');
    else if(identifiers.has(word) || /^(?:node\d+|[xyzw]{1,4}|[rgba]{1,4}|imageMap[123]?|texture)$/.test(word))result.push(word);
    else if(/^[.?():,+*/<>=-]$/.test(word))result.push(word);
    else throw Error();
  }
  return result.join('').replace(/texture\((imageMap[123]?),/g,'textureSample($1,$1Sampler,')
    .replace(/snGlass\(/g,'snGlass(sceneColor,sceneSampler,')
    .replaceAll('.distanceToSite','')
    .replace(/localPoint\+0\.5/g,'localPoint+vec3f(.5)')
    .replace(/\+0\.00001\)/g,'+vec3f(.00001))')
    .replace(/mix\((vec3f\([^)]+\)),vec3f\(1\.0\),equal\((vec3f\([^)]+\)),vec3f\(0\.0\)\)\)/g,
      'select($1,vec3f(1.),$2==vec3f(0.))')
    .replace(/(node\d+)==0\.0\?0\.0:(.+)/g,'select($2,0.,$1==0.)')
    .replace(/(node\d+)<0\.5\?2\.0\*\1:0\.5\/\(1\.0-\1\)/g,'select(.5/(1.-$1),2.*$1,$1<.5)');
}

function lower(body:string,signature:number,screen:boolean,maps:string[]):string {
  const lines:string[]=[];
  const statements=body.slice(body.indexOf('{')+1,body.lastIndexOf('}')).trim().split(';');
  let output='';
  for(const raw of statements){
    const stmt=raw.trim();
    if(!stmt)continue;
    const final=/^finalColor = linearToOutputTexel\(studioFog\((.*), eye\.z\)\)$/.exec(stmt);
    if(final){output=translate(final[1]);continue;}
    const declaration=/^(?:(vec[234]|float|StudioCell) )?(generated|node\d+)(?:\.(yz|zx|xy))? = (.*)$/.exec(stmt);
    if(!declaration)throw Error();
    const [,type,name,swizzle,expr]=declaration;
    const rhs=translate(expr);
    if(swizzle){
      const t='turn'+lines.length;
      const vector=swizzle==='yz'?name+'.x,'+t:swizzle==='xy'?t+','+name+'.z':t+'.y,'+name+'.y,'+t+'.x';
      lines.push('let '+t+'='+rhs+';',name+'=vec3f('+vector+');');
    }else {
      const target=type?'var '+name+':'+(type.startsWith('vec')?type+'f':'f32'):name;
      lines.push(target+'='+rhs+';');
    }
  }
  if(!output)throw Error();
  const bindings=maps.map(name=>','+name+':texture_2d<f32>,'+name+'Sampler:sampler').join('');
  const pbr=body.includes('studioLight(');
  // The colour graph is linear in the reflected lobe. Mix Shader attenuates
  // albedo before combining it with transmission or an emissive closure.
  const weight=signature===1332122585?'(1.-node0)':signature===770222758?'(node15.x/max(1.e-8,node16))':'1.';
  const fields=pbr?`vec4f(snBase*${weight},result.a),vec4f(result.rgb,snMetal),vec4f(snN,snRough),vec4f(0.)`:
    'result,vec4f(0.),vec4f(0.),vec4f(0.)';
  return `fn snGraph(local:vec3f,world:vec3f,surfaceNormal:vec3f,eye:vec3f,texCoord:vec2f,
      screen:vec2f,proj:mat4x4f${bindings}${screen?',sceneColor:texture_2d<f32>,sceneSampler:sampler':''})->mat4x4f {
    let localPoint=vec3f(local.x,-local.z,local.y);
    let worldPoint=vec3f(world.x,-world.z,world.y);
    snN=normalize(surfaceNormal);snEye=eye;snUV=texCoord;
    snScreen=screen;
    snProjection=vec3f(proj[0].x*.5,-proj[1].y*.5,proj[3].w);
    ${lines.join('\n    ')}
    let result=${output};
    return mat4x4f(${fields});
  }
  ${globals}
  ${maps.length?mapping:''}
  ${screen || body.includes('studioGloss(')?optics:''}
  ${body.includes('studioCells(')?cells:''}
  ${/studio(Brick|Velvet|Toon)\(/.test(body)?inlay:''}`;
}

export function graphVariant(m:Three.ShaderMaterial,v:number,f:number,hash:(src:string)=>number):GraphVariant|undefined {
  if(v===804501365 && f===3125913276)return {type:'graph',mode:'beams'};
  if(v===3995533396 && f===2797307306 && m.uniforms.gd_tint && m.uniforms.gd_flashes)
    return {type:'graph',mode:'crystal',pbr:true};
  if(v===2306752754 && m.defines?.SOFTN_SCENE_COLOR===1){
    const match=/\(gl_FragCoord\.xy \/ softnViewport\) ([-+]) vec2\(([-.\d]+), ([-.\d]+)\), ([.\d]+)\)/;
    const parts=match.exec(m.fragmentShader);
    if(parts && hash(m.fragmentShader.replace(match,'(gl_FragCoord.xy / softnViewport) - vec2(0.26, 0.0), 0.0)'))===2861912671){
      const sign=parts[1]==='-'?-1:1;
      if(parts.slice(2).every(n=>Number.isFinite(+n)))return {type:'graph',mode:'screen',screen:true,
        offset:[sign*Number(parts[2]),-sign*Number(parts[3]),Number(parts[4])]};
    }
  }
  if(v!==3054288092 && v!==1839095023)return;
  const [library,body,...other]=m.fragmentShader.split('void main()');
  if(!body || body.length>8192 || other.length)return;
  const signature=hash(body.replace(decimal,'@'));
  const header=hash(library);
  if(graphs.get(signature)!==(skyLibraries.get(header) ?? header))return;
  const screen=body.includes('studioGlass(');
  if(screen && !m.defines.SOFTN_SCENE_COLOR)return;
  const maps=['imageMap','imageMap1','imageMap2','imageMap3'].filter(k=>body.includes('texture('+k+','));
  if(maps.some(k=>!m.uniforms[k]?.value?.isTexture))return;
  try {
    return {type:'graph',mode:'graph',pbr:body.includes('studioLight('),screen,maps,
      kernel:lower(body,signature,screen,maps)};
  } catch {return;}
}

export function applyGraph(g:GPU,source:Three.ShaderMaterial,target:Native,variant:GraphVariant,
  uniform:(name:string,type:string)=>ReturnType<GPU['uniform']>,screen?:Three.Texture):(()=>void)|undefined {
  const kernel=(src:string)=>g.wgslFn(src) as unknown as (...args:unknown[])=>ReturnType<GPU['mat4']>;
  target.fog=true;
  if(variant.mode==='beams'){
    target.fragmentNode=kernel(beams)(g.positionGeometry,uniform('time','float'));
    return;
  }
  if(variant.mode==='screen'){
    const [x,y,level]=variant.offset!;
    target.fragmentNode=g.texture(screen!,g.screenUV.add(g.vec2(x,y))).level(g.float(level));
    return;
  }
  const pbr=target as InstanceType<GPU['MeshStandardNodeMaterial']>;
  const textures:{name:string;node:{value:Three.Texture}}[]=[];
  let packet;
  if(variant.mode==='crystal'){
    const time=uniform('time','float'),rotate=kernel(facets);
    pbr.positionNode=rotate(g.positionGeometry,time,g.float(0));
    pbr.normalNode=g.transformNormalToView(rotate(g.normalGeometry,time,g.float(1)));
    packet=kernel(crystal)(g.uv(),time,uniform('gd_tint','vec3'),uniform('gd_flashes','vec2'),g.cameraPosition,g.modelWorldMatrix).toVar();
  }else {
    const args:unknown[]=[g.positionGeometry,g.positionWorld,g.normalView,g.positionView.negate(),
      variant.maps?.length?g.uv():g.vec2(0),g.screenUV,g.cameraProjectionMatrix];
    for(const name of variant.maps ?? []){
      const tex=g.texture(source.uniforms[name].value);
      args.push(tex,g.sampler(tex));
      textures.push({name,node:tex});
    }
    if(variant.screen){
      const texture=g.texture(screen!);
      args.push(texture,g.sampler(texture));
    }
    packet=kernel(variant.kernel!)(...args).toVar();
    if(variant.pbr)pbr.normalNode=packet.element(g.uint(2)).xyz;
  }
  if(variant.pbr){
    pbr.fog=true;
    pbr.colorNode=packet.element(g.uint(0));
    pbr.emissiveNode=packet.element(g.uint(1)).xyz;
    pbr.metalnessNode=packet.element(g.uint(1)).w;
    pbr.roughnessNode=packet.element(g.uint(2)).w;
  }else target.fragmentNode=packet.element(g.uint(0));
  if(textures.length)return ()=>{for(const {node,name} of textures)node.value=source.uniforms[name].value;};
}
