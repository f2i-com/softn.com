import { MathUtils, Vector3, type Matrix4 } from 'three';
import { maxLights, type GameProject, type SceneLight, type Vec3 } from '@softn/game';
import { color } from './geometry';
import { numeric, tuple, type Entry, type Props, type Files, type Warn } from './text';
import { encodePanorama, readPanorama, writeRgbe } from '../hdr';

const { clamp, degToRad, radToDeg } = MathUtils;
function triple(point: Vector3) {
  return point.toArray().map(v => clamp(v,-10000,10000)) as Vec3;
}

export function readCamera(project: GameProject, p: Props, world: Matrix4, warn: Warn,attributes?:Entry) {
  if (project.camera && p.current !== 'true') return;
  const position = new Vector3().setFromMatrixPosition(world);
  const forward = new Vector3(0,0,-1).transformDirection(world);
  const up = new Vector3(0,1,0).transformDirection(world);
  const target = position.clone().addScaledVector(forward,Math.max(position.length(),1));
  const vertical = numeric(p.keep_aspect,1) === 0 ? 9/16 : 1;
  const projection = numeric(p.projection);
  const fov = clamp(numeric(p.fov,75),5,150);
  const pose = { position: triple(position), target: triple(target), up: up.toArray() };
  if (!up.lengthSq() || pose.position.every((n,i) => n === pose.target[i])) {
    warn('A camera with a degenerate transform was skipped.');
    return;
  }
  project.camera = projection === 1 ? { ...pose, orthoHeight:clamp(numeric(p.size,1)*vertical,0.01,10000) } :
    { ...pose, fov:vertical === 1 ? fov : clamp(radToDeg(2*Math.atan(Math.tan(degToRad(fov)/2)*vertical)),5,150) };
  if (vertical !== 1) warn('The camera uses a 16:9 reference frame to convert horizontal framing.');
  if (projection > 1 || p.h_offset || p.v_offset || p.frustum_offset) warn('Off-centre camera projections were centred.');
  if (p.fov === undefined || p.near || p.far) warn('The camera uses Game Studio clipping planes and the Godot default field of view where unspecified.');
  const attrs=attributes?.props ?? p;
  if (attributes?.type==='CameraAttributesPhysical') {
    project.lens={...project.lens,focusDistance:clamp(numeric(attrs.frustum_focus_distance,10),.01,10000),
      aperture:clamp(25/Math.max(.01,numeric(attrs.exposure_aperture,16)),0,24),focusRange:0};
    warn('Physical camera focus uses an approximate lens blur. Shutter and ISO do not transfer.');
  } else if(attrs.dof_blur_far_enabled==='true' || attrs.dof_blur_near_enabled==='true') {
    const near=attrs.dof_blur_near_enabled==='true' ? numeric(attrs.dof_blur_near_distance,2) : 0;
    const far=attrs.dof_blur_far_enabled==='true' ? numeric(attrs.dof_blur_far_distance,10) : 500;
    project.lens={...project.lens,focusDistance:clamp((near+far)/2,.01,10000),
      focusRange:clamp((far-near)/2,0,10000),aperture:clamp(numeric(attrs.dof_blur_amount,.1)*24,0,24)};
    warn('Near and far focus limits use the Game Studio depth buffer. Blur transitions can differ.');
  }
}

interface SkyResources {resource:(value:Props[string])=>Entry|undefined;files:Files}

function skySource(sky:Entry, {resource,files}:SkyResources) {
  const material=resource(sky.props.sky_material) ?? sky;
  const data=material.props;
  const energy=clamp(numeric(data.energy_multiplier,1),0,16);
  if(material.type==='ProceduralSkyMaterial' || material.type==='ProceduralSky') {
    // Bake the two hemispheres into a small equirectangular panorama.
    const rgb=(key:string,fallback:number[])=>tuple(data[key],4)?.slice(0,3) ?? fallback;
    const top=rgb('sky_top_color',[.12,.33,.72]),horizon=rgb('sky_horizon_color',[.8,.86,.95]);
    const ground=rgb('ground_bottom_color',[.12,.1,.09]),edge=rgb('ground_horizon_color',horizon);
    const bytes=new Uint8Array(512*256*4);
    for(let y=0;y<256;y++) {
      const above=y<128;
      const t=Math.abs(Math.sin(Math.PI*((y+.5)/256-.5)))**clamp(numeric(above ? data.sky_curve : data.ground_curve,.5),.01,8);
      const end=above ? top : ground;
      const start=above ? horizon : edge;
      const gain=clamp(numeric(above ? data.sky_energy_multiplier ?? data.sky_energy : data.ground_energy_multiplier ?? data.ground_energy,1),0,32);
      const pixel=end.map((v,k)=>Math.max(0,Math.min(1024,(start[k]*(1-t)+v*t)*gain)));
      const values=new Uint8Array(4);
      writeRgbe(values,0,pixel);
      for(let x=0;x<512;x++) bytes.set(values,(512*y+x)*4);
    }
    return {rgbe:encodePanorama(bytes),energy,procedural:true};
  }
  const path=resource(data.panorama)?.path;
  const bytes=path && files.get(path);
  if (!path || !bytes || !/\.hdr$/i.test(path) || bytes.length>32*1024*1024)
    throw new Error('Include a local Radiance .hdr panorama or use a procedural sky.');
  return {rgbe:readPanorama(bytes.slice().buffer),energy,procedural:false};
}

export function readEnvironment(project: GameProject, p: Props, warn: Warn, sources?:SkyResources) {
  project.background = color(p.background_color) ?? project.background;
  const adjust=p.adjustment_enabled==='true';
  if(adjust || p.tonemap_exposure!==undefined || numeric(p.tonemap_mode)>0) {
    const gain=numeric(p.tonemap_exposure,1)*(adjust ? numeric(p.adjustment_brightness,1) : 1);
    project.lens={...project.lens,exposure:clamp(Math.log2(Math.max(1/64,gain)),-6,6),
      filmic:numeric(p.tonemap_mode)>0,
      saturation:adjust ? clamp(numeric(p.adjustment_saturation,1),0,2) : 1,
      contrast:adjust ? clamp(numeric(p.adjustment_contrast,1),0,2) : 1};
    warn('Game Studio approximates exposure and colour adjustments. Nonlinear tone maps use the filmic curve.');
  }
  const sky=p.sky ?? p.background_sky;
  if (sky && sources && !project.environment) {
    try {
      const entry=sources.resource(sky);
      if(!entry) throw new Error('Missing sky resource.');
      const result=skySource(entry,sources);
      const angles=tuple(p.sky_rotation ?? p.background_sky_rotation,3);
      const yaw=angles ? radToDeg(angles[1]) : tuple(p.background_sky_rotation_degrees,3)?.[1] ?? 0;
      const intensity=clamp(numeric(p.background_energy_multiplier ?? p.background_energy,1)*result.energy,0,5);
      project.environment={preset:'custom',rgbe:result.rgbe,rotation:yaw%360,intensity,background:numeric(p.background_mode)===2};
      project.fill ??= 0;
      project.sun=0;
      warn(result.procedural ? 'Procedural sky colours and curves use an approximate panorama. Sun discs and clouds are omitted.' :
        'Sky lighting uses the selected HDR panorama at 512 × 256. Only yaw and energy are applied.');
    } catch(e) { warn('Sky skipped. '+(e as Error).message); }
  }
  if (p.ssao_enabled==='true') {
    project.occlusion=clamp(numeric(p.ssao_intensity,1),0,2);
    if (p.ssao_radius!==undefined) project.lens={...project.lens,occlusionRadius:clamp(numeric(p.ssao_radius,.8),.05,10)};
    warn('Screen-space occlusion uses Game Studio sampling.');
  }
  if (p.ssr_enabled==='true') {
    project.lens={...project.lens,reflections:.45};
    warn('Screen reflections use the visible scene depth. Material roughness and custom SSR steps are omitted.');
  }
  if (p.volumetric_fog_enabled==='true') {
    project.lens={...project.lens,mist:clamp(numeric(p.volumetric_fog_density,.05),0,2),
      mistColor:color(p.volumetric_fog_albedo) ?? project.background,mistFalloff:0,
      mistDistance:clamp(numeric(p.volumetric_fog_length,64),.1,1000)};
    warn('Volumetric fog uses Game Studio scattering from up to three point or spot lights.');
  }
  if (p.ambient_light_energy !== undefined) project.fill = clamp(numeric(p.ambient_light_energy,1),0,4);
  if (p.fog_enabled === 'true') {
    project.fog = { color: color(p.fog_light_color ?? p.fog_color) ?? project.background,
      density:clamp(numeric(p.fog_density,0.01),0,1) };
    warn('Distance fog uses exponential falloff. Separate fog height settings are omitted.');
  }
  if (p.glow_enabled === 'true') {
    project.bloom = clamp(numeric(p.glow_intensity,0.8) * numeric(p.glow_strength,1),0,2);
    warn('Glow uses Game Studio bloom. Levels and thresholds can differ.');
  }
}

export function readLight(project: GameProject, entry: Entry, world: Matrix4, hidden: boolean, warn: Warn) {
  const lights = project.lights ??= [];
  if (lights.length >= maxLights) { warn('Only the first eight scene lights were imported.'); return; }
  const p = entry.props;
  const type = entry.type.startsWith('Directional') ? 'directional' : entry.type.startsWith('Spot') ? 'spot' : 'point';
  const position = new Vector3().setFromMatrixPosition(world);
  const forward = new Vector3(0,0,-1).transformDirection(world);
  const target = position.clone().addScaledVector(forward, type === 'directional' ? 12 : 3);
  // The location of a sun does not affect illumination. Centre its shadow frustum on the scene.
  if (type === 'directional') { position.copy(forward).multiplyScalar(-12); target.set(0,0,0); }
  const light: SceneLight = {
    type, id:'light-'+lights.length, name:entry.name.slice(0,80) || 'Light',
    position:triple(position), target:triple(target), color:color(p.light_color) ?? '#ffffff',
    intensity:clamp(numeric(p.light_energy,1),0,10000), hidden,
  };
  if (type !== 'point' && light.position.every((v,i) => v === light.target[i])) {
    warn('Skipped a light with a degenerate direction.');
    return;
  }
  if (!hidden && !lights.some(l => !l.hidden)) {
    project.sun = 0;
    project.fill ??= 0.25;
  }
  if (type !== 'directional') light.range = clamp(numeric(p.spot_range ?? p.omni_range,5),0,10000);
  if (type === 'spot') {
    light.angle = clamp(numeric(p.spot_angle,45),1,89);
    light.penumbra = clamp(1/(1+numeric(p.spot_angle_attenuation,1)),0,1);
  }
  if (p.shadow_enabled === 'true') {
    if (type !== 'point') light.shadow = true;
    if (type === 'point' || lights.filter(l => !l.hidden && l.shadow).length >= 2) {
      warn('Only the first two visible directional or spot shadow casters use shadow maps.');
    }
  }
  lights.push(light);
  warn('Light energy and attenuation are approximate. Projectors and negative lights are omitted.');
}
