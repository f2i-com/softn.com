import { Color, Vector3, type Matrix4 } from 'three';
import { maxLights, validateProject, type GameProject, type SceneLight } from '@softn/game';
import type { BlendFile, BlendRecord } from './dna';
import { readPanorama } from '../hdr';

type Transform = (object: BlendRecord) => Matrix4;
const clamp = (n: number, min: number, max: number) => Math.max(min,Math.min(max,n));
const scalar = (record: BlendRecord | undefined,key: string, fallback: number) => record?.floats(key,1)?.[0] ?? fallback;
const hex = (color: Color) => '#' + color.getHexString();
const socket = (node: BlendRecord,name: string) => Array.from(node.list('inputs')).find(s =>
  (s.string('identifier') || s.string('name')) === name);

function output(tree: BlendRecord, types: string[]) {
  const outputs = Array.from(tree.list('nodes')).filter(n => types.includes(n.string('idname')));
  return outputs.find(n => n.int('flag') & 64) ?? outputs[0];
}

// Blender records the selected scene separately from the ID blocks, whose
// order is usually alphabetical. Preserve old files with no FileGlobal.
export function activeScene(file: BlendFile, scenes: BlendRecord[]) {
  const current = file.roots('GLOB')[0]?.ref('curscene');
  return scenes.find(s => s.data === current?.data) ?? scenes[0];
}

function activeObjects(scene: BlendRecord | undefined) {
  const master = scene?.ref('master_collection');
  if (!master) return;
  // A lamp may be linked into several collections. A single visible path
  // is sufficient, even if the first path was hidden by an ancestor.
  const ids = new Map<DataView,boolean>(), visited = new Map<DataView,boolean>();
  const todo = [{ group:master,visible:true }];
  let remaining = 30000;
  while (todo.length) {
    const { group,visible } = todo.pop()!;
    const shown = visible && !(group.int('flag') & 9);
    if (visited.get(group.data) || visited.get(group.data) === shown) continue;
    visited.set(group.data,shown);
    for (const item of group.list('gobject')) {
      if (--remaining < 0) throw new Error('Too many object links.');
      const o = item.ref('ob');
      if (o) ids.set(o.data,shown || !!ids.get(o.data));
    }
    for (const child of group.list('children')) {
      if (--remaining < 0) throw new Error('Too many collection links.');
      const sub = child.ref('collection');
      if (sub) todo.push({ group:sub,visible:shown });
    }
  }
  return ids;
}

function placement(object: BlendRecord, world: Transform) {
  const frame = world(object);
  const p = new Vector3().setFromMatrixPosition(frame);
  const direction = new Vector3(0,0,-1).transformDirection(frame);
  const up = new Vector3(0,1,0).transformDirection(frame).projectOnPlane(direction).normalize();
  const target = p.clone().addScaledVector(direction,Math.max(1,p.length()));
  return { position:p.toArray(),target:target.toArray(),up:up.toArray() };
}

function optics(scene: BlendRecord | undefined, camera: BlendRecord, warnings: Set<string>) {
  const data = camera.ref('data');
  if (!data || data.type !== 'Camera') return {};
  const r = scene?.embedded('r');
  const width = (r?.int('xsch') ?? 1920)*scalar(r,'xasp',1);
  const height = (r?.int('ysch') ?? 1080)*scalar(r,'yasp',1);
  const aspect = width > 0 && height > 0 ? width / height : 16/9;
  const fit = data.int('sensor_fit');
  const horizontal = fit === 1 || (fit === 0 && aspect >= 1);
  const vertical = (size: number) => horizontal ? size/aspect : size;
  if (scalar(data,'shiftx',0) || scalar(data,'shifty',0)) warnings.add('Camera lens shift is omitted.');
  if (data.int('type') === 1) return { orthoHeight:clamp(vertical(scalar(data,'ortho_scale',6)),.01,10000) };
  if (data.int('type') !== 0) {
    warnings.add('Panoramic or custom cameras use perspective projection.');
    return {};
  }
  // Auto fit uses the horizontal sensor dimension, even for portrait output.
  const sensor = fit === 2 ? scalar(data,'sensor_y',24) : scalar(data,'sensor_x',36);
  const lens = scalar(data,'lens',50);
  if (!(sensor > 0 && lens > 0)) throw new Error('Invalid camera lens.');
  const fov = Math.atan(vertical(sensor)/(2*lens))*360/Math.PI;
  if (fov < 5 || fov > 150) warnings.add('Camera field of view is limited to 5–150 degrees.');
  return { fov:clamp(fov,5,150) };
}

function depthOfField(camera:BlendRecord,world:Transform,warnings:Set<string>) {
  const dof=camera.ref('data')?.embedded('dof');
  if(!dof || !(dof.int('flag')&1)) return;
  const target=dof.ref('focus_object');
  let distance=scalar(dof,'focus_distance',10);
  if(target) {
    const frame=world(camera);
    const delta=new Vector3().setFromMatrixPosition(world(target)).sub(new Vector3().setFromMatrixPosition(frame));
    distance=Math.abs(delta.dot(new Vector3(0,0,-1).transformDirection(frame)));
    if(dof.string('focus_subtarget')) warnings.add('Camera focus uses the object origin instead of a bone.');
  }
  const stop=scalar(dof,'aperture_fstop',2.8);
  if(!Number.isFinite(distance) || !(stop>0)) { warnings.add('Skipped invalid camera focus settings.');return; }
  warnings.add('Camera depth of field uses a fixed focus plane and approximate screen-space blur.');
  return {focusDistance:clamp(distance,.01,10000),focusRange:0,aperture:clamp(25/stop,0,24)};
}

// A direct World Environment Texture can drive image-based lighting. Keep
// all reads inside the .blend, even when the image records an external path.
function environmentTexture(tex:BlendRecord, strength:number, warnings:Set<string>) {
  if (tex.ref('storage')?.int('projection')) throw new Error('Only equirectangular worlds are supported.');
  const image=tex.ref('id');
  const packed=image?.ref('packedfile') ?? image?.embedded('packedfiles')?.ref('first')?.ref('packedfile');
  const bytes=packed?.ref('data')?.data;
  const size=packed?.int('size') ?? 0;
  if(!bytes || size<1 || size>32*1024*1024 || size>bytes.byteLength) throw new Error('Pack a Radiance HDR sky in the blend file.');
  const vector=socket(tex,'Vector')?.ref('link')?.ref('fromnode');
  let rotation=0;
  if(vector?.string('idname')==='ShaderNodeMapping') {
    const angles=socket(vector,'Rotation')?.ref('default_value')?.floats('value',3);
    if (angles) rotation=-(angles[2]*180/Math.PI)%360;
    warnings.add('World Mapping uses its static Z rotation. Translation, tilts and scaling are omitted.');
  } else if(vector && vector.string('idname')!=='ShaderNodeTexCoord') {
    warnings.add('World texture coordinates use the default sky orientation.');
  }
  const rgbe=readPanorama(new Uint8Array(bytes.buffer,bytes.byteOffset,size).slice().buffer);
  return {preset:'custom' as const,rgbe,intensity:clamp(strength,0,5),rotation,background:true};
}

function emission(data: BlendRecord, world: boolean, target?:{project:GameProject;warnings:Set<string>}) {
  const tree = data.ref('nodetree');
  if (!tree || !data.int('use_nodes',1)) return;
  const end = output(tree,[world ? 'ShaderNodeOutputWorld' : 'ShaderNodeOutputLight']);
  const node = end && socket(end,'Surface')?.ref('link')?.ref('fromnode');
  if (!node || node.string('idname') !== (world ? 'ShaderNodeBackground' : 'ShaderNodeEmission')) {
    throw new Error('No constant emission.');
  }
  const color = socket(node,'Color'), power = socket(node,'Strength');
  const linked=color?.ref('link')?.ref('fromnode');
  if (target && linked?.string('idname')==='ShaderNodeTexEnvironment' && !power?.ref('link')) {
    try {
      target.project.environment=environmentTexture(linked,scalar(power?.ref('default_value'),'value',1),target.warnings);
      target.project.sun=0;
      target.project.fill=0;
      target.warnings.add('Packed world lighting uses a 512 × 256 RGBE panorama. Match exposure with Sky light.');
    } catch(e) { target.warnings.add('World texture skipped. '+(e as Error).message); }
    return;
  }
  if (color?.ref('link') || power?.ref('link')) throw new Error('Linked inputs.');
  const rgb = color?.ref('default_value')?.floats('value',3);
  if (!rgb) throw new Error('Missing emission color.');
  return { color:new Color().fromArray(rgb), strength:Math.max(0,scalar(power?.ref('default_value'),'value',1)) };
}

function environment(scene: BlendRecord | undefined, project: GameProject, warnings: Set<string>) {
  const world = scene?.ref('world');
  if (world) {
    try {
      const background = emission(world,true,{project,warnings});
      const color = background ? background.color.multiplyScalar(background.strength) :
        new Color(scalar(world,'horr',0),scalar(world,'horg',0),scalar(world,'horb',0));
      project.background = hex(color);
    } catch { warnings.add('The world shader could not be converted to a solid background.'); }
  }
  try {
    const tree = scene?.ref('compositing_node_group') ?? scene?.ref('nodetree');
    if (!tree) return;
    const end = output(tree,['NodeGroupOutput','CompositorNodeComposite']);
    const source = end && Array.from(end.list('inputs'))[0]?.ref('link')?.ref('fromnode');
    if (!source || source.string('idname') !== 'CompositorNodeGlare' || source.int('flag') & 512) return;
    const mode = socket(source,'Type')?.ref('default_value')?.int('value') ?? source.ref('storage')?.int('type');
    if (mode === 1) {
      project.bloom = clamp(scalar(socket(source,'Strength')?.ref('default_value'),'value',.35),0,2);
      warnings.add('Fog Glow is approximated with real-time bloom.');
    }
  } catch { warnings.add('Compositor glow settings were omitted.'); }
}

// Linear multipliers sampled from Blender 5 light.temperature_color.
// Interpolate in kelvin, then move any excess above 1 into the intensity.
const whiteBalance = [
  [800,5.414,0,0],[1000,4.601,.039,0],[1500,3.264,.434,0],[2000,2.52,.647,.020],
  [2500,2.068,.769,.139],[3000,1.771,.844,.272],[3500,1.564,.892,.406],[4000,1.414,.924,.534],
  [5000,1.213,.961,.762],[6000,1.089,.978,.953],[6500,1.043,.984,1.035],[7000,1.006,.987,1.109],
  [8000,.947,.992,1.237],[10000,.871,.995,1.431],[12000,.826,.995,1.566],
];
function temperature(k: number) {
  k = clamp(k,800,12000);
  const index = Math.max(1,whiteBalance.findIndex(row => row[0] >= k));
  const a = whiteBalance[index-1], b = whiteBalance[index];
  return new Color().fromArray(a,1).lerp(new Color().fromArray(b,1),(k-a[0])/(b[0]-a[0]));
}

function readLight(object: BlendRecord, world: Transform, id: string, warnings: Set<string>) {
  const data = object.ref('data');
  if (!data || !['Lamp','Light'].includes(data.type)) throw new Error('missing light data');
  const kind = data.int('type');
  if (![0,1,2,4].includes(kind)) throw new Error('unsupported light type');
  const area = kind === 4, sun = kind === 1;
  const type = sun ? 'directional' : kind === 0 ? 'point' : 'spot';
  const mode = data.int('mode');
  const color = new Color(scalar(data,'r',1),scalar(data,'g',1),scalar(data,'b',1));
  if (mode & (1<<24)) color.multiply(temperature(scalar(data,'temperature',6500)));
  let strength = 1;
  try {
    const node = emission(data,false);
    if (node) { color.multiply(node.color); strength = node.strength; }
  }
  catch { warnings.add('Procedural light nodes use the lamp’s base power and color.'); }
  const peak = Math.max(1,color.r,color.g,color.b);
  color.multiplyScalar(1/peak);
  // Point and spot power spreads over a sphere. Treat area emitters as
  // diffuse disks with a broad feathered cone. Sun energy is irradiance.
  const power = scalar(data,'energy_new',scalar(data,'energy',0))*2**clamp(scalar(data,'exposure',0),-32,32);
  const intensity = power*strength*peak/(sun ? 1 : area ? Math.PI : 4*Math.PI);
  if (area) warnings.add('Area lights use broad, soft-edged spotlights. Shape and soft shadows may differ.');
  if (intensity > 10000 || intensity < 0) warnings.add('Light intensities are limited to 0–10,000.');
  const { position,target } = placement(object,world);
  const result: SceneLight = {
    id,name:object.embedded('id')?.string('name').slice(2,82) || 'Light',
    type,position,target,color:hex(color),intensity:clamp(intensity,0,10000),
    hidden:!!(object.int('restrictflag') & 5),
  };
  if (!sun) result.range = mode & (1<<20) ? clamp(scalar(data,'att_dist',0),0,10000) : 0;
  if (type === 'spot') {
    const width = area ? scalar(data,'area_spread',Math.PI) : scalar(data,'spotsize',Math.PI/4);
    result.angle = clamp(width*90/Math.PI,1,89);
    result.penumbra = area ? 1 : clamp(scalar(data,'spotblend',.15),0,1);
  }
  return { light:result,shadow:!!(mode & 1) && type !== 'point',area };
}

export function readLighting(scene: BlendRecord | undefined, objects: BlendRecord[], world: Transform,
  project: GameProject, warnings: Set<string>) {
  environment(scene,project,warnings);
  let members: Map<DataView,boolean> | undefined;
  try { members = activeObjects(scene); }
  catch { warnings.add('Collection links are incomplete. Considering lights from all scenes.'); }
  const included = objects.filter(o => !members || members.has(o.data));
  const camera = scene?.ref('camera') ?? included.find(o => o.int('type') === 11 && members?.get(o.data) !== false);
  const warnStatic = (o: BlendRecord) => {
    if (o.ref('adt') || o.embedded('constraints')?.ref('first') || o.ref('data')?.ref('adt')) {
      warnings.add('Light and camera animation and constraints use static transforms.');
    }
  };
  if (camera) {
    try {
      warnStatic(camera);
      const pose = { ...placement(camera,world),...optics(scene,camera,warnings) };
      validateProject({ ...project,camera:pose });
      project.camera = pose;
      try {
        const lens=depthOfField(camera,world,warnings);
        if(lens) project.lens={...project.lens,...lens};
      } catch { warnings.add('Could not resolve the camera focus object.'); }
    } catch { warnings.add('The saved camera could not be transferred.'); }
  }
  const lights: ReturnType<typeof readLight>[] = [];
  let count = 0;
  for (const object of included) {
    if (object.int('type') !== 10) continue;
    if (++count > 256) { warnings.add('Only the first 256 lights were inspected.'); break; }
    try {
      warnStatic(object);
      const entry = readLight(object,world,'light'+count,warnings);
      if (members?.get(object.data) === false) entry.light.hidden = true;
      validateProject({ ...project,lights:[entry.light] });
      lights.push(entry);
    } catch { warnings.add('One or more missing, invalid or unsupported lights were skipped.'); }
  }
  if (!lights.length) return;
  if (lights.length > maxLights) warnings.add('Up to eight lights are imported, prioritising visible sources.');
  const visible = (l: SceneLight) => !l.hidden && l.intensity > 0;
  const selected = lights.sort((a,b) => Number(visible(b.light))-Number(visible(a.light)) ||
    Number(b.light.type === 'directional')-Number(a.light.type === 'directional') ||
    b.light.intensity-a.light.intensity).slice(0,maxLights);
  project.lights = selected.map(s => s.light);
  if (project.lights.some(visible)) { project.sun = 0; project.fill = .1; }
  const shadows = selected.filter(s => s.shadow && visible(s.light));
  const key = shadows.find(s => s.light.type === 'directional');
  const spot = shadows.find(s => s.light.type === 'spot' && !s.area);
  const priority = new Set([key,spot,...shadows]);
  for (const s of [...priority].filter(Boolean).slice(0,2)) s!.light.shadow = true;
  if (shadows.length > 2) warnings.add('Up to two directional or spot lights cast shadows.');
}
