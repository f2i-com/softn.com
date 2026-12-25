import { validateLandscape, type LandscapeSettings } from './terrain-stream';
import { validateGameBackend, type GameBackend } from './backend';
import { maxScriptText, validateFiles, type GameFile } from './files';
import { validateSettings, type GameSetting } from './settings';
export * from './backend';
import { validateWeather, type WeatherSettings } from './weather';
import { validateSun, type ShadowSettings, type SunDirection } from './shadows';
import { validAnimationRates, type AnimationRates } from './animation-lod';
import { validateLevels, type LevelLink } from './levels';
import { validateMesh } from './modeling';
import {checkedCorners} from './mesh-preparation';
import {encodeCell} from './cell-json';
import { bakeNavigationMesh,validateNavigation,type NavigationRole,type NavigationSettings } from './navigation-mesh';
import { validLens, type GameLens } from '../../container/src/lens';
export { lensScale, validLens, type GameLens } from '../../container/src/lens';
import { maxReflectionPlanes } from '../../container/src/planar-reflection';
import { validateGroups, validateLibrary, type GamePrefab, type PrefabLink } from './prefabs';
import { maxParticlesPerScene, validateParticleLinks, validateParticles, type ParticleSettings } from './particles';
import { cellPath, splitWorld, validateWorld, type StreamingSettings, type WorldCell } from './streaming';
export type { StreamingSettings, WorldCell, StreamingStats, WorldLoader } from './streaming';
export { cellPath, staticScenery } from './streaming';
import { validateMotion, type MotionGraph } from './motion';
import { validateAttachments } from './attach';
import { validateFlat, type FlatNode, type FlatSettings } from './flat';
import { validateSprites, type NodeSprite, type SpriteSheet, type TileMap } from './sprites';
import { surfaceFields, validateSurface, type NodeSurface } from './surface';
import { validEnvironment, type GameEnvironment } from '../../container/src/studio-sky';
import { validateModifierLinks, validateModifiers, type ModifierStack } from './modifiers';
import { createTerrain, validateTerrain, type TerrainData } from './terrain';
import { validateBody, validateJoints, validatePhysics, type BodySettings, type PhysicsSettings } from './physics';
import { validateRagdolls, type RagdollBinding } from './physics-skin';
import { validateSoftBodies, type SoftBodySettings } from './physics-soft';
import { rigJoints, validateRig, type Rig } from './rig';
import { validateGraph, type GameGraph } from './graph';
import { validateFollow, type CameraFollow } from './follow';
import { validateHud, type GameHud } from './hud';
import { validateControls, type GameControls } from './controls';
import { validateSounds, type NodeSound, type ProjectMusic } from './sound';
import { validateModel, type ModelAsset, type AnimationSettings } from './model';
import { shaderTextureBytes, validateShader, type SurfaceShader } from './shader';

export type Vec3 = [number, number, number];
export interface PolygonMesh {
  vertices: Vec3[];
  faces: number[][];
}

export const models = ['fox', 'maple', 'gate', 'lantern', 'coin', 'island'] as const;
export const primitives = ['box', 'sphere', 'cylinder', 'cone'] as const;
export type GroveKind = typeof models[number];
export type Primitive = typeof primitives[number];
export type NodeKind = GroveKind | Primitive | 'mesh' | 'terrain' | 'gltf' | 'sprite' | 'tiles';
export const roles = ['scenery', 'player', 'solid', 'pickup'] as const;
export type Role = typeof roles[number];

export interface GameNode {
  id: string;
  name: string;
  kind: NodeKind;
  color: string;
  position: Vec3;
  /** XYZ Euler angles, in degrees. */
  rotation: Vec3;
  scale: Vec3;
  role: Role;
  /** Complete an objective by walking within range and using the object. It works
   * once, or each time with `again`. */
  interaction?: { radius:number; objective:string; message:string; requires?:string; again?:boolean };
  /** Plays when the game starts, or when the player collects, touches or uses the object. */
  sound?: NodeSound;
  navigation?:NavigationRole;
  roughness: number;
  metalness: number;
  /** A realistic material such as brick, planks or rust. A shader takes its place. */
  surface?: NodeSurface;
  /** Light given off in the object's colour, 0 to 20. */
  glow?: number;
  /** ID of an object that this one goes along with, keeping its place and turn relative to it. */
  attach?: string;
  /** Clear varnish over the material, as on car paint, 0 to 1. */
  coat?: number;
  /** A picture from `project.sprites`, one unit wide and high before its scale. */
  sprite?: NodeSprite;
  /** Squares from sprite sheets, written as rows of characters. */
  tiles?: TileMap;
  /** Its part in a 2D game. */
  flat?: FlatNode;
  hidden?: boolean;
  /** Retain this scenery even when its cell is unloaded. */
  resident?: boolean;
  /** Keep the original topology at every distance. */
  fixedDetail?: boolean;
  mesh?: PolygonMesh;
  /** Faces of a mesh that meet at less than this angle in degrees look like one round surface. */
  smooth?: number;
  /** Authoring only. The evaluated polygons are always in mesh. */
  modifiers?: ModifierStack;
  body?: BodySettings;
  softBody?: SoftBodySettings;
  terrain?: TerrainData;
  model?: ModelAsset;
  /** Editable bind mesh and weights. Playback uses the generated glTF skin. */
  rig?: Rig;
  /** Physics bindings may drive both imported skeletons and editable rigs. */
  ragdoll?: RagdollBinding;
  animation?: AnimationSettings;
  shader?: SurfaceShader;
  particles?: ParticleSettings;
  prefab?: PrefabLink;
  /** The folder in the editor's scene list. Nothing else reads it. */
  group?: string;
}

export interface SceneLight {
  id: string;
  name: string;
  type: 'directional' | 'point' | 'spot';
  position: Vec3;
  target: Vec3;
  color: string;
  intensity: number;
  /** Cut-off distance in world units, or zero for no cut-off. */
  range?: number;
  /** Outer half-angle in degrees. */
  angle?: number;
  penumbra?: number;
  shadow?: boolean;
  hidden?: boolean;
}
export const maxLights = 8;
export interface CameraPose {
  position: Vec3;
  target: Vec3;
  up?: Vec3;
  /** Vertical degrees, 32 by default. */
  fov?: number;
  /** If set, use parallel projection with this vertical span in world units. */
  orthoHeight?: number;
  /** Keep the camera on the player during play. The pose above is then unused. */
  follow?: CameraFollow;
}

export interface GameProject {
  version: 1;
  /** Request an isolated agent preview in supporting players. Never grants access. */
  agent?: boolean;
  name: string;
  background: string;
  sun: number;
  /** Omit to keep the light above and to the left of the default camera. Weather has its own. */
  sunDirection?: SunDirection;
  sunColor?: string;
  /** Keep directional shadows around the camera. Omit for a fixed box, 14 units wide, at the origin. */
  shadows?: ShadowSettings;
  fill?: number;
  lights?: SceneLight[];
  /** Makes this a 2D game, played in the XY plane. */
  flat?: FlatSettings;
  /** Pictures for sprites, tiles and shots, by name. */
  sprites?: Record<string, SpriteSheet>;
  fog?: { color: string; density: number };
  bloom?: number;
  lens?: GameLens;
  /** Linear render resolution in play mode. Omit for adaptive resolution. */
  /** Play and export use WebGPU when the adapter and materials support it. */
  renderer?:'auto'|'webgl2';
  renderScale?: number;
  /** Adapt streaming and background work to measured frame times during Play. */
  adaptiveBudget?: boolean;
  /** Prepare larger physics worlds in slices during mounted startup and restart. */
  asyncPhysics?: boolean;
  /** Play-mode effects cost. Omit to follow automatic render resolution. */
  playQuality?: 'full'|'performance';
  /** Screen-space contact shading, 0 to 2. */
  occlusion?: number;
  /** Simultaneous planar water captures. Zero disables reflection captures. */
  reflectionPlanes?: number;
  environment?: GameEnvironment;
  motion?: MotionGraph;
  /** Additional independent clocks, evaluated in document order after the main motion. */
  motionLayers?: { id:string; name:string; graph:MotionGraph }[];
  prefabs?: GamePrefab[];
  speed: number;
  radius: number;
  navigation?:NavigationSettings;
  nodes: GameNode[];
  /** Reuse immutable geometry for repeated primitives within this scene. */
  sharePrimitives?: boolean;
  /** Batch compatible primitives when playing. Omit to enable automatic batching. */
  instancing?: boolean;
  /** Use GPU visibility tests for eligible WebGPU instance batches. */
  gpuCulling?: boolean;
  landscape?: LandscapeSettings;
  weather?: WeatherSettings;
  animationLOD?: boolean;
  animationRates?: AnimationRates;
  /** Destinations available from any level in this campaign. */
  levels?: LevelLink[];
  levelMenu?:boolean;
  autoLOD?: boolean;
  lodBias?: number;
  occlusionCulling?: boolean;
  streaming?: StreamingSettings;
  /** Runtime index. Studio builds this from editable objects on export. */
  worldCells?: WorldCell[];
  physics?: PhysicsSettings;
  graph?: GameGraph;
  camera?: CameraPose;
  /** Optional source text for the SoftN guest. The JS SDK never evaluates project data. */
  code?: string;
  language?: 'js' | 'ts';
  /** Values set in the editor. Scripts read them as `game.settings`. */
  settings?: GameSetting[];
  /** The game's own files next to the scene, by path: more scripts, pictures, models, data. */
  files?: Record<string, GameFile>;
  /** Scripts among the files that run before the game script, in this order. */
  preload?: string[];
  /** What the manifest of an exported game says beyond the scene: version, description, author, icon. */
  manifest?: Record<string, unknown>;
  /** Short local audio clips as base64 data URLs, keyed by stable ID. */
  sounds?: Record<string, string>;
  /** Repeats for as long as the level is open. */
  music?: ProjectMusic;
  /** Text, bars and buttons over the picture, with a title, win and lose screen. */
  hud?: GameHud;
  /** Looking around and the touch stick. */
  controls?: GameControls;
  /** Optional ZIPP container API and XDB SQLite seed, kept outside the frontend scene. */
  backend?: GameBackend;
}

const palette: Record<NodeKind, string> = {
  terrain: '#87b85a', gltf: '#ffffff', sprite: '#ffffff', tiles: '#ffffff',
  island: '#92bb54', maple: '#ee4e35', gate: '#db3922', fox: '#fa7626',
  coin: '#ffbf25', lantern: '#57637a', box: '#90b4eb', sphere: '#bd9aed',
  cone: '#ec9679', cylinder: '#59c8b2', mesh: '#bbc7d9',
};

/** The colour of a new object, before anyone picks one. */
export const defaultColor = (kind: NodeKind) => palette[kind];

export function makeNode(kind: NodeKind, id: string, overrides: Partial<GameNode> = {}): GameNode {
  return {
    name: kind[0].toUpperCase() + kind.slice(1), position: [0, 0, 0],
    rotation: [0, 0, 0], scale: [1, 1, 1], color: palette[kind],
    role: 'scenery', roughness: 0.75, metalness: 0,
    ...(kind === 'terrain' && !overrides.terrain ? { terrain: createTerrain() } : {}),
    ...(overrides.surface && !overrides.shader ? surfaceFields(overrides.surface.kind) : {}),
    ...overrides, kind, id,
  };
}

export function createProject(name = 'Untitled game'): GameProject {
  return { version: 1, name, background: '#252a35', sun: 2.15, speed: 3.5, radius: 4.45, nodes: [] };
}

export const maxNodes = 512;
const numberIn = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && v >= min && v <= max;
const color = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const text = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 80;
const vector = (v: unknown, min: number, max: number) =>
  Array.isArray(v) && v.length === 3 && v.every(n => numberIn(n, min, max));

/** Embedded models and shader textures one project can hold, prefabs included. */
export const maxProjectModelBytes = 24 * 1024 * 1024;

const embeddedSources = ({ model, shader }: GameNode) =>
  [model?.source, shader?.program?.texture?.rgba, ...(shader?.program?.maps ?? []).map(map => map?.rgba)];

/** Every object in the scene counts, as in validateProject. A prefab adds only
 * the models and textures that neither the scene nor an earlier prefab holds. */
export function projectModelBytes({ nodes, prefabs = [], sprites = {} }: Pick<GameProject, 'nodes' | 'prefabs' | 'sprites'>) {
  const held = new Set<string>();
  let bytes = Object.values(sprites).reduce((sum, { image }) => sum + (image?.rgba.length ?? 0), 0);
  const count = (list: GameNode[], repeats: boolean) => {
    for (const source of list.flatMap(embeddedSources)) {
      if (!source || (!repeats && held.has(source))) continue;
      held.add(source);
      bytes += source.length;
    }
  };
  count(nodes, true);
  for (const prefab of prefabs) count(prefab.nodes, false);
  return bytes;
}

/** Refuse to add models past the budget. A project saved before prefabs counted
 * can be over it already, and must still open, change and shrink. */
export function checkModelBudget(next: GameProject, previous: GameProject) {
  // validateProject has checked the scene on its own.
  if (!next.prefabs?.length) return;
  const bytes = projectModelBytes(next);
  if (bytes <= maxProjectModelBytes || bytes <= projectModelBytes(previous)) return;
  throw new Error('Models and textures would use ' + (bytes / 1024 / 1024).toFixed(1) +
    ' MB with the prefab library. A project can hold 24 MB. Remove a prefab or use a smaller model.');
}

/** Check editor files before allocating geometry or mounting a game. */
export function validateProject(value: unknown): GameProject {
  const p = value as GameProject;
  if (!p || p.version !== 1 || !text(p.name) || !color(p.background) ||
      !numberIn(p.sun, 0, 8) || !numberIn(p.speed, 0, 30) || !numberIn(p.radius, 0.1, 500) ||
      !Array.isArray(p.nodes) || p.nodes.length > maxNodes ||
      (p.agent !== undefined && typeof p.agent !== 'boolean') ||
      (p.sharePrimitives !== undefined && typeof p.sharePrimitives !== 'boolean') ||
      (p.instancing !== undefined && typeof p.instancing !== 'boolean') ||
      (p.gpuCulling !== undefined && typeof p.gpuCulling !== 'boolean') ||
      (p.code !== undefined && (typeof p.code !== 'string' || p.code.length > maxScriptText)) ||
      (p.language !== undefined && p.language !== 'js' && p.language !== 'ts')) {
    throw new Error('Invalid Game Studio project or unsupported version.');
  }
  const ids = new Set<string>();
  if (p.backend !== undefined) validateGameBackend(p.backend);
  if (p.sounds !== undefined) {
    if (!p.sounds || typeof p.sounds !== 'object' || Array.isArray(p.sounds) || Object.keys(p.sounds).length > 64) {
      throw new Error('Use up to 64 named sound clips.');
    }
    let remaining = 2 * 1024 * 1024;
    for (const [id, value] of Object.entries(p.sounds)) {
      if (!/^[a-zA-Z][\w-]{0,63}$/.test(id) || typeof value !== 'string' || (remaining -= value.length) < 0 ||
          !/^data:audio\/(?:wav|mpeg|ogg|mp4|webm);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ||
          (value.length - value.indexOf(',') - 1) % 4 !== 0) {
        throw new Error('Use named base64 audio data URLs up to 2 MiB total.');
      }
    }
  }
  if (p.settings !== undefined) validateSettings(p.settings);
  if (p.files !== undefined || p.preload !== undefined) validateFiles(p.files ?? {}, p.preload, !!p.backend);
  if (p.manifest !== undefined && (!p.manifest || typeof p.manifest !== 'object' || Array.isArray(p.manifest) || JSON.stringify(p.manifest).length > 65536)) {
    throw new Error('Invalid details for the manifest.');
  }
  if (p.backend && p.manifest?.backend) throw new Error('This game already has a backend of its own. Edit it among the files of the game.');
  if(p.levelMenu!==undefined && typeof p.levelMenu!=='boolean')throw new Error('Invalid level menu setting.');
  if(p.levels!==undefined) validateLevels(p.levels);
  if(p.landscape!==undefined) validateLandscape(p.landscape);
  if(p.weather!==undefined) validateWeather(p.weather);
  validateSun(p);
  if((p.animationLOD!==undefined && typeof p.animationLOD!=='boolean') ||
     (p.animationRates!==undefined && !validAnimationRates(p.animationRates))) throw new Error('Check the animation detail settings.');
  if (p.physics !== undefined) validatePhysics(p.physics);
  if (p.lens !== undefined && !validLens(p.lens)) throw new Error('Check the camera focus and colour grading settings.');
  if (p.graph !== undefined) validateGraph(p.graph);
  if ((p.fill !== undefined && !numberIn(p.fill,0,4)) ||
      (p.bloom !== undefined && !numberIn(p.bloom,0,2)) ||
      (p.occlusion !== undefined && !numberIn(p.occlusion,0,2)) ||
      (p.adaptiveBudget !== undefined && typeof p.adaptiveBudget!=='boolean') ||
      (p.asyncPhysics !== undefined && typeof p.asyncPhysics!=='boolean') ||
      (p.playQuality !== undefined && p.playQuality!=='full' && p.playQuality!=='performance') ||
      (p.renderer!==undefined && p.renderer!=='auto' && p.renderer!=='webgl2') ||
      (p.renderScale !== undefined && !numberIn(p.renderScale,.5,1)) ||
      (p.reflectionPlanes !== undefined && (!Number.isInteger(p.reflectionPlanes) ||
        !numberIn(p.reflectionPlanes,0,maxReflectionPlanes))) ||
      (p.environment !== undefined && !validEnvironment(p.environment)) ||
      (p.fog !== undefined && (!p.fog || !color(p.fog.color) || !numberIn(p.fog.density,0,1)))) {
    throw new Error('Check the environment lighting and fog.');
  }
  if (p.lights !== undefined) {
    if (!Array.isArray(p.lights) || p.lights.length > maxLights) throw new Error('Use up to eight scene lights.');
    const lights = new Set<string>();
    for (const l of p.lights) {
      if (!l || !text(l.id) || !/^[\w-]+$/.test(l.id) || lights.has(l.id) || !text(l.name) ||
          !['directional','point','spot'].includes(l.type) || !vector(l.position,-10000,10000) ||
          !vector(l.target,-10000,10000) || !color(l.color) || !numberIn(l.intensity,0,10000) ||
          (l.type !== 'point' && l.target.every((v,i) => l.position[i] === v)) ||
          (l.range !== undefined && !numberIn(l.range,0,10000)) ||
          (l.angle !== undefined && !numberIn(l.angle,1,89)) ||
          (l.penumbra !== undefined && !numberIn(l.penumbra,0,1)) ||
          [l.shadow,l.hidden].some(v => v !== undefined && typeof v !== 'boolean')) {
        throw new Error('Check light ' + (lights.size + 1) + ' and aim it away from its own position.');
      }
      lights.add(l.id);
    }
  }
  if (p.camera !== undefined && (!p.camera ||
      !vector(p.camera.position, -10000, 10000) || !vector(p.camera.target, -10000, 10000) ||
      (p.camera.up !== undefined && (!vector(p.camera.up,-1.001,1.001) || Math.hypot(...p.camera.up) < 0.001)) ||
      (p.camera.fov !== undefined && !numberIn(p.camera.fov,5,150)) ||
      (p.camera.orthoHeight !== undefined && !numberIn(p.camera.orthoHeight,0.01,10000)) ||
      p.camera.position.every((n, i) => n === p.camera!.target[i]))) {
    throw new Error('Choose a camera position and a distinct target.');
  }
  if (p.camera) validateFollow(p.camera);
  let corners = 0;
  let players = 0;
  let modelBytes = Object.values(p.sprites ?? {}).reduce((sum, sheet) => sum + (sheet?.image?.rgba?.length ?? 0), 0);
  let particleCount=0;
  if (modelBytes > maxProjectModelBytes) throw new Error('The sprite images exceed 24 MB.');
  for (const node of p.nodes) {
    if (!node || !text(node.name) || !text(node.id) || !/^[\w-]+$/.test(node.id) || ids.has(node.id) ||
        ![...models, ...primitives, 'mesh', 'terrain', 'gltf', 'sprite', 'tiles'].includes(node.kind) || !roles.includes(node.role) ||
        !vector(node.position, -10000, 10000) || !vector(node.rotation, -36000, 36000) ||
        !vector(node.scale, 0.01, 100) || !color(node.color) || !numberIn(node.roughness, 0, 1) ||
        !numberIn(node.metalness, 0, 1) || (node.hidden !== undefined && typeof node.hidden !== 'boolean') ||
        [node.resident,node.fixedDetail].some(v=>v!==undefined && typeof v!=='boolean') ||
        (node.kind !== 'mesh' && (node.mesh !== undefined || node.modifiers !== undefined)) ||
        (node.smooth !== undefined && !numberIn(node.smooth, 0, 180)) ||
        (node.kind !== 'terrain' && node.terrain !== undefined) ||
        (node.kind !== 'gltf' && (node.model !== undefined || node.animation !== undefined || node.rig !== undefined))) {
      throw new Error('Invalid scene object at index ' + ids.size + '.');
    }
    ids.add(node.id);
    if (node.interaction !== undefined) {
      const action=node.interaction;
      const objective=(id:string)=>text(id) && /^[a-zA-Z][\w-]*$/.test(id);
      if (!action || node.role!=='scenery' || !numberIn(action.radius,0.01,50) ||
          !objective(action.objective) || !text(action.message) || (action.again!==undefined && typeof action.again!=='boolean') ||
          (action.requires!==undefined && (!objective(action.requires) || action.requires===action.objective)))
        throw new Error('Use a scenery object, a positive interaction radius, an objective ID and a short message.');
    }
    if(node.particles!==undefined) {
      validateParticles(node.particles);
      particleCount+=node.particles.count;
      if(particleCount>maxParticlesPerScene) throw new Error('Use at most '+maxParticlesPerScene+' particles per scene.');
    }
    validateSurface(node);
    if (p.flat && (node.body || node.terrain)) throw new Error('A 2D game has its own movement. Remove the physics body or terrain of ' + node.name + '.');
    if (node.body !== undefined) validateBody(node.body);
    if (node.shader !== undefined) validateShader(node.shader);
    if (node.shader?.program) {
      modelBytes += shaderTextureBytes(node.shader.program);
      if (modelBytes > maxProjectModelBytes) throw new Error('Embedded textures and models exceed 24 MB.');
    }
    if (node.kind === 'terrain') {
      validateTerrain(node.terrain);
      if (node.rotation[0] || node.rotation[2] || node.body || node.role !== 'scenery') {
        throw new Error('Terrain is a static ground surface with Y-axis rotation only.');
      }
    }
    if (node.kind === 'gltf') {
      validateModel(node.model, node.animation);
      if (node.rig !== undefined) {
        validateRig(node.rig);
        if (node.rig.bones.length !== node.model!.bones.length) throw new Error('Rig and skin joint counts differ.');
        for (const face of node.rig.mesh.faces) corners += face.length;
      }
      modelBytes += node.model!.source.length;
      if (modelBytes > maxProjectModelBytes) throw new Error('The combined glTF models exceed 24 MB.');
    }
    if (node.role === 'player' && ++players > 1) throw new Error('Choose a single player.');
    if (node.kind === 'mesh') {
      if (node.modifiers !== undefined) validateModifiers(node.modifiers);
      const prepared=checkedCorners(node.mesh);
      if(prepared!==undefined)corners+=prepared;
      else for (const face of validateMesh(node.mesh).faces) corners += face.length;
    }
    if (corners > 100000) throw new Error('Too many mesh corners in this scene (100,000 maximum).');
  }
  validateAttachments(p.nodes);
  validateSprites(p);
  validateFlat(p);
  validateSounds(p);
  if (p.hud !== undefined) validateHud(p.hud);
  if (p.controls !== undefined) validateControls(p.controls);
  validateWorld(p);
  validateParticleLinks(p.nodes);
  validateNavigation(p);
  validateJoints(p.nodes);
  validateSoftBodies(p.nodes);
  validateRagdolls(p.nodes);
  validateLibrary(p);
  validateGroups(p.nodes);
  validateMotion(p.motion,p.nodes);
  if (p.motionLayers !== undefined) {
    const layers = p.motionLayers;
    if (!Array.isArray(layers) || layers.length > 15) throw new Error('Use at most 15 additional motion layers.');
    const names = new Set<string>();
    const count = (g:MotionGraph) => g.clips.reduce((n,c) => n + (c.events?.length ?? 0) +
      c.tracks.reduce((k,t) => k + t.keys.length + (t.pose?.length ?? 0),0),0);
    let keys = p.motion ? count(p.motion) : 0;
    for (const layer of layers) {
      if (!layer || typeof layer.id !== 'string' || !/^[\w-]{1,80}$/.test(layer.id) || names.has(layer.id) ||
          typeof layer.name !== 'string' || !layer.name.trim() || layer.name.length > 128 || !layer.graph) {
        throw new Error('Invalid motion layer or duplicate layer ID.');
      }
      names.add(layer.id);
      validateMotion(layer.graph,p.nodes);
      if ((keys += count(layer.graph)) > 65536) throw new Error('Motion layers exceed 65,536 keys.');
    }
  }
  validateModifierLinks(p.nodes);
  for (const node of p.nodes) {
    for (const rule of node.animation?.constraints ?? []) {
      for (const ref of [rule.target,rule.pole]) {
        if (typeof ref === 'string' && (ref === node.id || !ids.has(ref))) throw new Error('Unknown or circular constraint target.');
      }
    }
  }
  // Upgrade editable skins saved before joint frames were included.
  if (p.nodes.some(n => n.rig && !n.model?.joints)) return { ...p, nodes: p.nodes.map(n =>
    n.rig && !n.model?.joints ? { ...n, model: { ...n.model!, joints:rigJoints(n.rig) } } : n) };
  return p;
}

/** Split large models out of a project for SoftN's archive-local Three.js loader. */
export function archiveScene(project: GameProject) {
  const { code, language, ...scene } = validateProject(project);
  if(project.worldCells)throw new Error('Export from the editable project so every world cell is available.');
  delete scene.prefabs;
  delete scene.backend;
  delete scene.levels;
  delete scene.levelMenu;
  // They lie next to the scene in the archive. The running game needs none of it.
  delete scene.files;
  delete scene.preload;
  delete scene.manifest;
  const modelIds=new Map<string,string>();
  const mesh=bakeNavigationMesh(project) ?? project.navigation?.mesh;
  if(scene.navigation || mesh)scene.navigation={...scene.navigation,mesh,show:undefined};
  const assets: Record<string, string> = {};
  if (scene.environment?.rgbe) {
    // Resolve this inside the renderer. Large base64 strings need never
    // be parsed, validated or serialized again inside the ZIPP guest.
    assets['environment.rgbe'] = scene.environment.rgbe;
    scene.environment={...scene.environment,rgbe:''};
  }
  const nodes = scene.nodes.map(node => {
    if (!node.model && !node.modifiers && !node.shader?.graph && !node.prefab) return node;
    const copy = { ...node };
    delete copy.prefab;
    delete copy.modifiers;
    if (copy.shader?.graph) {
      copy.shader = { ...copy.shader };
      delete copy.shader.graph;
    }
    if (!node.model) return copy;
    if (!node.model.source) throw new Error('Missing model data for ' + node.name);
    const archiveId=modelIds.get(node.model.source);
    if(!archiveId) {
      assets['models/' + node.id + '.gltf'] = node.model.source;
      modelIds.set(node.model.source,node.id);
    }
    copy.model = { ...node.model, source: '', archiveId };
    delete copy.rig;
    return copy;
  });
  if (project.streaming && !project.worldCells) {
    const plan=splitWorld(project);
    const exported=new Map(nodes.map(n=>[n.id,n]));
    scene.worldCells=Array.from(plan.cells.values());
    for(const cell of scene.worldCells) {
      assets[cellPath(cell)]=encodeCell(cell.ids.map(id=>exported.get(id)!));
    }
    return {assets,scene:{...scene,nodes:plan.core.nodes.map(n=>exported.get(n.id)!)},code,language};
  }
  return { assets, scene: { ...scene, nodes }, code, language };
}
