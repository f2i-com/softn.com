import type { GameEnvironment } from '../../container/src/studio-sky';
import type { GameLens } from '../../container/src/lens';
import { surfaceLooks, type SurfaceKind } from '../../container/src/surface-maps';
import { openingCamera } from './follow';
import { defaultColor, primitives, type GameNode, type GameProject } from './project';
import { createShader } from './shader';
import { maxShadowDistance, sunDirection } from './shadows';

/** Changes how a game looks and nothing about how it plays. Positions, sizes,
 * roles, bodies, rules, controls and scripts stay as they are. */
export const lookStyles=['realistic','cinematic','stylised','fast'] as const;
export type LookStyle=typeof lookStyles[number];
export const lookTimes=['day','golden','dusk','overcast','night','studio'] as const;
export type LookTime=typeof lookTimes[number];
export interface LookOptions {
  style?:LookStyle;
  /** Omit to keep a sky that the game already has, or for a clear day. */
  time?:LookTime;
  /** Leave false to keep plain colours on every object. On by default, except in the stylised look. */
  surfaces?:boolean;
}

interface Light { sun:number; fill:number; color:string; elevation:number; background:string; sky:GameEnvironment }
const sky=(zenith:string,horizon:string,cover:number,intensity:number,drift=.6):GameEnvironment=>
  ({preset:'sky',intensity,rotation:0,background:true,sky:{style:cover ? 'clouds' : 'clear',zenith,horizon,cover,drift}});
export const lookLights:Record<LookTime,Light>={
  day:{sun:4,fill:.4,color:'#fff0da',elevation:42,background:'#c6daeb',sky:sky('#2a62b4','#c6daeb',.42,.9)},
  golden:{sun:4.2,fill:.36,color:'#ffc98a',elevation:20,background:'#efc79a',sky:sky('#3a5f9e','#f3cfa4',.4,.85)},
  dusk:{sun:2.6,fill:.34,color:'#ff9d62',elevation:9,background:'#c98872',sky:sky('#27366c','#e79a74',.5,.8)},
  overcast:{sun:1.4,fill:.35,color:'#e6ecf2',elevation:55,background:'#b9c3cc',sky:sky('#8796a6','#c3ccd4',.95,1.15)},
  night:{sun:.9,fill:.18,color:'#9db8ff',elevation:38,background:'#0d1628',sky:sky('#04070f','#16233f',.25,.8,.3)},
  studio:{sun:1.6,fill:.3,color:'#ffffff',elevation:50,background:'#20242b',
    sky:{preset:'studio',intensity:1,rotation:0,background:false}},
};

const lenses:Record<LookStyle,GameLens>={
  realistic:{edges:'temporal',toneMapping:'agx',autoExposure:.35,contactShadows:.75,contactDistance:.4,reflections:.55,
    motionBlur:.35,sharpen:.25,vignette:.18,grain:.05,contrast:1.12,saturation:1.12,sunScattering:1},
  cinematic:{edges:'temporal',toneMapping:'aces',exposure:-.15,autoExposure:.35,contactShadows:.8,contactDistance:.4,
    reflections:.6,motionBlur:.5,sharpen:.2,vignette:.36,grain:.16,fringe:.12,contrast:1.06,saturation:1.05,warmth:.1,sunScattering:1.6},
  stylised:{edges:'temporal',toneMapping:'neutral',contactShadows:.5,contactDistance:.4,saturation:1.14,sharpen:.2,vignette:.12},
  fast:{edges:'fast',toneMapping:'aces',vignette:.15},
};
const strength:Record<LookStyle,{bloom:number;occlusion:number}>={
  realistic:{bloom:.28,occlusion:1.1},cinematic:{bloom:.45,occlusion:1.2},
  stylised:{bloom:.35,occlusion:.8},fast:{bloom:.2,occlusion:.7},
};

// The first match wins. A name says more than a shape or a colour.
const names:[SurfaceKind,RegExp][]=[
  ['shingles',/roof|shingle/],['cobbles',/cobble|plaza|courtyard/],['brick',/brick|chimney/],
  ['asphalt',/\broad|street|asphalt|tarmac|runway|parking/],['snow',/snow/],['sand',/sand|beach|desert|dune/],
  ['gravel',/gravel|pebble/],['soil',/dirt|soil|mud|earth|trail|path\b/],
  ['bark',/trunk|bark\b|\blog\b|stump|branch/],
  ['leaves',/leaf|leaves|foliage|bush|shrub|hedge|canopy|\bivy|\b(tree|pine|fir|oak|palm) ?(top|crown)/],
  ['grass',/grass|lawn|meadow|\bhill|garden|\bpark\b/],
  ['marble',/marble|statue|column|pillar|pedestal|altar/],['tiles',/\btiles?\b|bathroom|kitchen/],
  ['rust',/barrel|\bdrum|rust|scrap|\bpipe/],['plate',/grate|catwalk|\bramp|hull|bunker|\bdeck plate/],
  ['planks',/wood|plank|crate|chest|\bdoor|fence|table|bench|chair|\bdeck|bridge|dock|\bpier|barn|cabin|shelf|\bbox(es)?\b/],
  ['metal',/metal|steel|\biron|robot|machine|blade|sword|gear|engine|\bpole|\brail|silver|chrome|goal|cage/],
  ['stone',/castle|tower|fort|ruin|dungeon|temple|stair|\bsteps?\b|stone|\bwall/],
  ['rock',/rock|boulder|cliff|mountain|cave|asteroid|meteor/],
  ['fabric',/cloth|curtain|flag|carpet|\brug|banner|\btent|\bsail|\bbed|pillow|cushion/],
  ['leather',/seat|sofa|couch|leather|saddle/],['plaster',/house|ceiling|\broom|interior|building/],
  ['concrete',/concrete|pavement|sidewalk|floor|\bground|playground|\bbase|arena|platform|block/],
];
const glowing=/lamp|\blight|neon|lava|laser|beacon|crystal|fire|flame|\bstars?\b|portal|\bsun\b|\bmoon\b|lantern|glow/;
const watery=/water|\bsea\b|ocean|\blake|river|pond/;
const clear=/glass|window/;
const spoken=(node:GameNode)=>[node.name,node.id.replace(/[-_]/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2'),node.group ?? ''].join(' ').toLowerCase();

const hue=(hex:string)=>{
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255),high=Math.max(r,g,b),low=Math.min(r,g,b);
  return {r,g,b,saturation:high ? (high-low)/high : 0,high};
};

/** The material that suits an object best, from its name, then its shape and colour. */
export function guessSurface(node:GameNode):SurfaceKind {
  const said=names.find(([,test])=>test.test(spoken(node)))?.[0];
  if(said)return said;
  const [x,y,z]=node.scale,c=hue(node.color),own=node.color!==defaultColor(node.kind);
  if(node.metalness>.5)return 'metal';
  if(node.kind==='terrain')return own && c.saturation<.2 && c.high>.8 ? 'snow' : 'grass';
  const flat=y<Math.min(x,z)*.25 && Math.max(x,z)>5;
  if(own && c.g>c.r*1.1 && c.g>c.b*1.15)return flat ? 'grass' : 'plaster';
  if(own && c.r>c.g*1.15 && c.g>c.b*1.2 && c.high<.75)return flat ? 'soil' : 'planks';
  return flat ? 'concrete' : 'plaster';
}

/** The ready-made models have many parts in their own colours. One relief suits them all. */
const readyMade:Partial<Record<GameNode['kind'],GameNode['surface']>>={
  island:{kind:'soil'},maple:{kind:'leaves',size:.9},gate:{kind:'planks',relief:.6},lantern:{kind:'stone',relief:.6},fox:{kind:'fabric',relief:.5},
};

function redress(node:GameNode,realSurfaces:boolean):GameNode {
  const surface=readyMade[node.kind];
  if(surface && realSurfaces && !node.surface && !node.shader)return {...node,surface};
  if(node.kind==='coin' && node.roughness===.75 && !node.metalness && !node.shader)return {...node,roughness:.24,metalness:.9};
  const said=spoken(node),shape=(primitives as readonly string[]).includes(node.kind) || node.kind==='mesh' || node.kind==='terrain';
  if(!shape || node.shader || node.surface || node.softBody)return node;
  const standard=node.roughness===.75 && !node.metalness;
  if(node.kind!=='terrain') {
    if(watery.test(said) && node.kind==='box' && !node.body)return {...node,shader:createShader('Water')};
    if(glowing.test(said))return {...node,glow:node.glow ?? 2.5};
    if(clear.test(said))return {...node,roughness:.05,metalness:0,coat:1};
    if(node.role==='pickup')return standard ? {...node,roughness:.24,metalness:.9,glow:node.glow ?? .25} : node;
    if(node.role==='player' && !names.some(([,test])=>test.test(said)))return standard ? {...node,roughness:.5,coat:node.coat ?? .5} : node;
  }
  if(!realSurfaces)return node;
  const kind=guessSurface(node),look=surfaceLooks[kind];
  return {...node,surface:{kind},
    color:node.color===defaultColor(node.kind) ? look.color : node.color,
    roughness:standard ? look.roughness : node.roughness,
    metalness:standard ? look.metalness : node.metalness};
}

const landscapeGround={meadow:'grass',autumn:'grass',alpine:'rock'} as const;

/** Half the width of the ground the game is played on. */
function reach(nodes:GameNode[]) {
  let far=6;
  for(const node of nodes) {
    if(node.hidden)continue;
    const size=node.terrain ? node.terrain.size/2 : .5;
    far=Math.max(far,Math.abs(node.position[0])+size*node.scale[0],Math.abs(node.position[2])+size*node.scale[2]);
  }
  return Math.min(far,400);
}
/** How far the camera is from what it looks at. Up to there the air stays clear. */
function viewing(project:GameProject) {
  const {position,target,orthoHeight}=openingCamera(project) ?? {position:[8,8.5,15],target:[0,.3,0],orthoHeight:undefined};
  return Math.max(4,orthoHeight ?? 0,Math.hypot(...position.map((n,i)=>n-target[i])));
}
const tidy=(n:number)=>Number(n.toPrecision(2));

/** Pictures bring their own shading, so a 2D game gets light and lens effects around them. */
function upgradeFlat(project:GameProject,style:LookStyle,time?:LookTime) {
  const changes:string[]=[],next:GameProject={...project},light=time && lookLights[time];
  if(light) {
    next.background=light.background;
    const level={day:undefined,studio:undefined,golden:.9,overcast:.85,dusk:.6,night:.35}[time];
    next.flat={...project.flat!,light:level};
    if(level===undefined)delete next.flat.light;
    changes.push('Background of the '+time+(level===undefined ? '' : ', with the pictures at '+level*100+'% brightness so that lamps show'));
  }
  const {toneMapping,vignette,grain,fringe,saturation,contrast,warmth}=lenses[style];
  next.lens={...project.lens,toneMapping:style==='realistic' || style==='cinematic' ? 'neutral' : toneMapping,vignette,saturation,contrast,
    ...(style==='cinematic' && {grain,fringe,warmth})};
  next.bloom=strength[style].bloom;
  changes.push('Soft bloom, colour grading and a vignette'+(style==='cinematic' ? ', with film grain' : ''));
  changes.push('Sprites and tiles keep their own pictures. Surfaces, shadows and reflections belong to 3D games');
  return {project:next,changes};
}

export function upgradeRendering(project:GameProject,{style='realistic',time,surfaces}:LookOptions={}) {
  if(project.flat)return upgradeFlat(project,style,time);
  const changes:string[]=[],next:GameProject={...project},far=reach(project.nodes);
  const own=project.environment;
  if(time || !own) {
    const light=lookLights[time ?? 'day'];
    next.environment=light.sky;
    next.background=light.background;
    next.sun=light.sun;
    next.fill=light.fill;
    next.sunColor=light.color;
    // Keep the side that the author's shadows fall on.
    next.sunDirection={elevation:light.elevation,azimuth:Math.round(sunDirection(project).azimuth)};
    changes.push('Image-based light from '+(light.sky.sky ? 'the drawn sky ('+(time ?? 'day')+')' : 'a photo studio')+
      ', high dynamic range, with the sun as a matching light');
  } else changes.push('Kept the game’s own environment picture as its light');
  const horizon=next.environment?.sky?.horizon ?? next.background,near=viewing(project);
  if(!project.shadows) {
    next.shadows={distance:Math.min(maxShadowDistance,Math.max(12,Math.ceil(far*1.5)))};
    changes.push('Shadows follow the camera for '+next.shadows.distance+' units');
  }
  if(!project.fog && !project.weather && next.environment?.sky) {
    next.fog={color:horizon,density:tidy(Math.min(.22/far,.17/near))};
    changes.push('Atmospheric depth in the colour of the horizon');
  }
  const heavy=style==='realistic' || style==='cinematic',{focusDistance,focusRange,aperture,supersample}=project.lens ?? {};
  next.lens={...lenses[style],...(aperture ? {aperture,focusDistance,focusRange} : {}),...(supersample ? {supersample} : {}),
    occlusionRadius:tidy(Math.min(1.6,Math.max(.35,far*.05)))};
  if(heavy)Object.assign(next.lens,{mist:tidy(Math.min(.006,.022/far,.02/near)),mistColor:horizon,mistHeight:0,mistFalloff:.12,
    mistDistance:Math.min(1000,Math.round(far*4)),reflectionDistance:Math.min(60,Math.max(8,Math.round(far)))});
  next.bloom=strength[style].bloom;
  next.occlusion=strength[style].occlusion;
  if(style==='fast') {
    next.playQuality='performance';
    changes.push('Light effects only, for phones and older computers');
  } else {
    if(project.playQuality==='performance')delete next.playQuality;
    changes.push('Contact shadows and ambient occlusion where things meet');
    changes.push('Temporal anti-aliasing');
    if(heavy)changes.push('Screen-space reflections that blur with roughness','Motion blur from each object’s own velocity',
      'Mist that catches the sun, with shafts of light','Eye adaptation, film grain, sharpening and vignette');
  }
  const curve={agx:'AgX',aces:'ACES',filmic:'filmic',neutral:'neutral'}[next.lens.toneMapping!];
  changes.push(curve+' tone mapping and soft bloom');
  next.nodes=project.nodes.map(node=>redress(node,surfaces ?? style!=='stylised'));
  const used=new Set<string>();
  if(project.landscape && (surfaces ?? style!=='stylised')) {
    const ground=project.landscape.ground ?? landscapeGround[project.landscape.biome];
    next.landscape={...project.landscape,ground};
    changes.push('Relief and roughness for the landscape: '+ground);
  }
  let dressed=0;
  next.nodes.forEach((node,i)=>{
    if(node===project.nodes[i])return;
    dressed++;
    if(node.surface)used.add(node.surface.kind);
  });
  if(dressed)changes.push('Physically based materials on '+dressed+' of '+next.nodes.length+' objects'+
    (used.size ? ', with colour, normal, roughness and shade maps: '+Array.from(used).join(', ') : ''));
  // The same picture for less work.
  next.sharePrimitives=project.sharePrimitives ?? true;
  next.adaptiveBudget=project.adaptiveBudget ?? true;
  if(next.nodes.length>60)next.autoLOD=project.autoLOD ?? true;
  if(next.nodes.length>150)next.occlusionCulling=project.occlusionCulling ?? true;
  changes.push('Shared shapes, batched drawing'+(next.nodes.length>60 ? ', distance detail' : '')+' and an adaptive budget keep it real-time');
  return {project:next,changes};
}
