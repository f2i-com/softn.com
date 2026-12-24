import { FrameBudget } from './frame-budget';
import {forgetBounds} from './mesh-preparation';
import { TerrainStream } from './terrain-stream';
import { WeatherSystem, type WeatherSettings, type WeatherPreset } from './weather';
import { AnimationLOD } from './animation-lod';
import * as THREE from 'three';
import { SkinDriver } from './physics-skin';
import { safeMipmaps } from '../../container/src/mipmaps';
import { SceneColorPass } from '../../container/src/scene-color';
import { validLens, type GameLens } from '../../container/src/lens';
import { syncLights, type StageLight } from './lighting';
import { fixedSunBox, ShadowFollower } from './shadows';
import { Sightline } from './sightline';
import { plainPicture, skyLook, skyMoves } from './sky';
import { buildGroveModel } from './grove';
import { meshGeometry } from './modeling';
import { animationTime, createAnimation, modelObject, releaseModel, sampleModel, samplePose, solvePose, validateModel, type AnimationSettings } from './model';
import { sampleSkinClip } from './clip-skin';
import { MotionPlayer, MotionStack, type MotionEvent, type MotionRequest } from './motion';
import { ParticleSystem } from './particles';
import { InstanceBatches } from './instancing';
import { bufferBytes, MeshDisposals } from './unloading';
import { DetailLevels, type DetailStats } from './detail';
import { OcclusionCuller, type OcclusionStats } from './occlusion';
import { splitWorld, WorldStream, type CellStage, type StreamingStats, type WorldLoader } from './streaming';
import { createProject, validateProject } from './project';
export interface WorldStats extends StreamingStats, DetailStats, OcclusionStats {
  /** Detached meshes awaiting disposal, and polygon LOD jobs in progress. */
  unloading:number;
  simplifying:number;
}
export type { InstanceStats } from './instancing';
import { shaderMaterial, shaderSamplers } from './shader';
import type { PoseConstraint } from './pose';
import { Attachments } from './attach';
import { SpriteShelf, type TileMap } from './sprites';
import { dressMaterial, releaseSurfaces, surfaced, surfaceGeometry, surfaceRepeats } from './surface';
import { buildTerrain } from './terrain';
import type { GameNode, GameProject } from './project';

export function applyTransform(object: THREE.Object3D, node: GameNode) {
  const rad = Math.PI / 180;
  object.position.set(...node.position);
  object.rotation.set(node.rotation[0] * rad, node.rotation[1] * rad, node.rotation[2] * rad);
  object.scale.set(...node.scale);
  object.visible = !node.hidden;
  object.name = node.name;
  object.userData.nodeId = node.id;
}

export function createModel(node: GameNode, onChange?: () => void) {
  return instantiate(node,onChange);
}

type PrimitivePool = Map<string,THREE.BufferGeometry>;
function instantiate(node: GameNode, onChange?: () => void, pool?: PrimitivePool, streamed=false, prepared?:THREE.BufferGeometry, headless=false, sprites?:SpriteShelf) {
  const shape = () => {
    switch (node.kind) {
      // Bodies use the authored bind-pose bounds. Skeletons and clips are
      // sampled from node.model. The glTF draw meshes never enter physics.
      case 'gltf': return headless ? new THREE.Group() : modelObject(node, onChange);
      case 'box': return node.shader?.style === 'Water' ? new THREE.BoxGeometry(1, 1, 1, 32, 1, 32) : new THREE.BoxGeometry();
      case 'sprite': return headless || !sprites ? new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({color:node.color})) : sprites.sprite(node);
      case 'tiles': return headless || !sprites ? new THREE.Group() : sprites.tiles(node);
      case 'terrain': return buildTerrain(node);
      case 'sphere': return new THREE.SphereGeometry(0.5, 32, 20);
      case 'cone': return new THREE.ConeGeometry(0.5, 1, 24);
      case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
      case 'mesh': return prepared ?? meshGeometry(node.mesh!,undefined,!!node.softBody,node.softBody ? 0 : node.smooth);
      default: {
        const dressed = surfaced(node) && !headless, model = buildGroveModel(node.kind, node.color, dressed ? surfaceRepeats(node) : 0);
        if (dressed) dressMaterial(model.material,node,true);
        return model;
      }
    }
  };
  const key = node.kind === 'box' && node.shader?.style === 'Water' ? 'water' : node.kind;
  const source = pool?.get(key) ?? shape();
  if (pool && source instanceof THREE.BufferGeometry && node.kind !== 'mesh' && node.kind !== 'terrain') {
    pool.set(key,source);
  }
  const Material = node.coat ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const object = source instanceof THREE.BufferGeometry
    ? new THREE.Mesh(source, new Material({ color: node.color, side: THREE.DoubleSide }))
    : source;
  if (object instanceof THREE.Mesh && (source instanceof THREE.BufferGeometry || node.kind === 'terrain') && !headless) {
    const material = object.material as THREE.MeshPhysicalMaterial;
    const shape = object.geometry;
    if (node.coat && material.isMeshPhysicalMaterial) { material.clearcoat = node.coat; material.clearcoatRoughness = .06; }
    if (node.glow) { material.emissive.set(node.color); material.emissiveIntensity = node.glow; }
    if (surfaced(node)) {
      dressMaterial(material,node);
      object.geometry = surfaceGeometry(shape,node);
      if (node.glow) material.emissiveMap = material.map;
      if (object.geometry !== shape && !pool) shape.dispose();
    }
  }
  object.traverse(part => {
    if(streamed)part.userData.softnStreamed=true;
    if (!(part instanceof THREE.Mesh)) return;
    if (part.material instanceof THREE.MeshStandardMaterial && node.kind !== 'sprite' && node.kind !== 'tiles') {
      part.material.metalness = node.metalness;
      part.material.roughness = node.roughness;
      part.castShadow = part.receiveShadow = true;
      if (node.shader && !headless) {
        const base = part.material;
        part.material = shaderMaterial(node.shader, base);
        base.dispose();
      }
    }
  });
  applyTransform(object, node);
  return object;
}

export function disposeObject(root: THREE.Object3D) {
  releaseObject(root);
}

function sharedGeometry(pool:PrimitivePool|undefined,geometry:THREE.BufferGeometry) {
  if(geometry.userData.softnShared)return true;
  if(pool)for(const shared of pool.values())if(shared===geometry)return true;
  return false;
}

function releaseObject(root: THREE.Object3D, pool?: PrimitivePool) {
  root.traverse(part => {
    if (part.userData.softnStreamed) {
      (part as unknown as THREE.EventDispatcher<{dispose:object}>).dispatchEvent({type:'dispose'});
    }
    releaseModel(part);
    if (part instanceof THREE.Mesh || part instanceof THREE.Line || part instanceof THREE.Points) {
      if (!sharedGeometry(pool,part.geometry)) part.geometry.dispose();
      for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
        if (material.uniforms) for (const name of shaderSamplers) material.uniforms[name]?.value?.dispose?.();
        material.dispose();
      }
    }
    if (part instanceof THREE.DirectionalLight || part instanceof THREE.SpotLight || part instanceof THREE.PointLight) part.shadow.dispose();
  });
  root.removeFromParent();
}

/** Hosts with a constrained viewport may negotiate their own WebGL 2 context. */
export function createRenderer(canvas: HTMLCanvasElement, postProcessing=false,
  viewport?: { context: WebGL2RenderingContext; pixelRatio?: number }) {
  // Post-processing draws the scene to a texture. MSAA on the final
  // full-screen triangle pair only adds a resolve of the same image.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !postProcessing, alpha: true,
    ...(viewport && { context: viewport.context }) });
  // A packed game's renderer is a stand-in. The worker that draws for it does this itself.
  if(typeof __SOFTN_GAME_GUEST__==='undefined' || !__SOFTN_GAME_GUEST__)safeMipmaps(renderer.getContext());
  renderer.setPixelRatio(Math.min(viewport?.pixelRatio || window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  return renderer;
}

declare const __SOFTN_GAME_GUEST__: boolean;
const passes = new WeakMap<THREE.WebGLRenderer, SceneColorPass>();
const instanceBatches = new WeakMap<THREE.Scene, InstanceBatches>();
const levels = new WeakMap<THREE.Scene, DetailLevels>();
const cullers = new WeakMap<THREE.Scene, OcclusionCuller>();
const followers = new WeakMap<THREE.Scene, ShadowFollower>();

// The detached objects are not scene children or script-visible IDs. Detail
// and instance lookups can safely use their identities while we build the
// registrations. Keep draw batches, upload hints and wall counts private.
function cellRegistration(scene:THREE.Scene,nodes:GameNode[],parts:THREE.Object3D[],shared:boolean) {
  const objects=new Map<string,THREE.Object3D>();
  const instances=instanceBatches.get(scene),detail=levels.get(scene);
  const groups=instances?.registration(),walls=cullers.get(scene)?.registration();
  let mapped=0,grouped=!groups,projected=0,quiet=true;
  const prototype=THREE.Object3D.prototype;
  const observes=(o:THREE.Object3D,type:string)=>o.dispatchEvent!==prototype.dispatchEvent ||
    !!(o as {_listeners?:Record<string,unknown[]>})._listeners?.[type]?.length;
  return {
    step(until?:number) {
      const drain=until===Infinity;
      const end=drain ? Infinity : Math.min(performance.now()+2,until ?? Infinity);
      // Keep progress even when the deadline has passed. A second limit
      // bounds work when several operations share a single clock tick.
      if(mapped<nodes.length) {
        const stop=drain ? nodes.length : Math.min(nodes.length,mapped+128);
        while(mapped<stop) {
          const chunk=nodes.slice(mapped,mapped+8);
          for(const node of chunk) {
            const part=parts[mapped++];
            objects.set(node.id,part);
            if(part.parent || part.removeFromParent!==prototype.removeFromParent || observes(part,'added'))quiet=false;
          }
          groups?.collect(chunk,objects);
          detail?.add(chunk,objects);
          if(!drain && performance.now()>=end)return false;
        }
        if(!drain)return false;
      }
      if(!grouped) {
        grouped=groups!.step(end);
        if(!drain)return false;
      }
      // Visibility needs final group membership for delegated draws.
      // Unshared shapes can require separate vertex scans. Recheck the
      // deadline after each one. Leave room for cold bounds on first use.
      if(walls && projected<nodes.length) {
        const stop=drain ? nodes.length : Math.min(nodes.length,projected+(shared && projected ? 128 : 32));
        while(projected<stop) {
          const chunk=nodes.slice(projected,projected+(shared ? 8 : 1));
          walls.collect(chunk,objects);
          projected+=chunk.length;
          if(!drain && performance.now()>=end)return false;
        }
        if(!drain)return false;
      }
      return true;
    },
    quiet:()=>quiet && scene.add===prototype.add && scene.children.push===Array.prototype.push &&
      !observes(scene,'childadded'),
    publish() {
      groups?.publish();
      walls?.publish();
    },
    discard() {
      instances?.remove(nodes,objects);
      detail?.remove(nodes,objects);
    },
  };
}

export interface DrawTiming { cull:number; list:number; renderer:number }

/** Render opaque scene colour once for all screen-space materials. The ZIPP
 * bridge performs this inside the native renderer, without a pixel transfer. */
export function renderGameFrame(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera,
  prepareStreamed=true, timing?:DrawTiming) {
  const shadows=followers.get(scene);
  if(!shadows?.distance)return drawGameFrame(renderer,scene,camera,prepareStreamed,timing);
  shadows.begin(camera);
  try {drawGameFrame(renderer,scene,camera,prepareStreamed,timing);}
  finally {shadows.end();}
}

function drawGameFrame(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera,
  prepareStreamed:boolean, timing?:DrawTiming) {
  const batches=instanceBatches.get(scene), detail=levels.get(scene);
  const culler=cullers.get(scene);
  if(!timing && !batches && !detail && !culler)return draw(renderer,scene,camera);
  const children=scene.children;
  let unbatched=children;
  try {
    const start=timing ? performance.now() : 0;
    const host=renderer as {softnBackend?:string;softnWallCulling?:boolean;softnGPULOD?:boolean};
    const webgpu=host.softnBackend==='webgpu';
    if(culler && !renderer.clippingPlanes?.length && !renderer.xr?.isPresenting)
      culler.begin(scene,camera,renderer.shadowMap?.enabled!==false,
        webgpu && !!host.softnWallCulling && !!batches?.active && scene.userData.softnGPUCulling===true);
    else if(culler)culler.stats.occluders=culler.stats.occluded=0;
    const beforeList=timing && culler ? performance.now() : start;
    unbatched=scene.children;
    if(batches)detail?.prepare(camera);
    else detail?.begin(scene,camera);
    batches?.begin(scene,detail,webgpu,webgpu && prepareStreamed,
      !!host.softnGPULOD && scene.userData.softnGPUCulling===true);
    const beforeDraw=timing && (detail || batches) ? performance.now() : beforeList;
    draw(renderer,scene,camera);
    if(timing) {
      timing.renderer=performance.now()-beforeDraw;
      timing.list=beforeDraw-beforeList;
      timing.cull=beforeList-start;
    }
  } finally {
    batches?.end(scene,unbatched);
    detail?.end();
    culler?.end(scene,children);
  }
}

function draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
  if (typeof __SOFTN_GAME_GUEST__ !== 'undefined' && __SOFTN_GAME_GUEST__) {
    renderer.render(scene,camera);
    return;
  }
  let pass = passes.get(renderer);
  if (!pass) {
    pass = new SceneColorPass(THREE);
    passes.set(renderer,pass);
  }
  pass.render(renderer,scene,camera);
}

export function disposeGameRenderer(renderer: THREE.WebGLRenderer) {
  passes.get(renderer)?.dispose();
  passes.delete(renderer);
  renderer.dispose();
}

export function createGameCamera(pose?: GameProject['camera']) {
  return pose?.orthoHeight !== undefined
    ? Object.assign(new THREE.OrthographicCamera(-1,1,1,-1,0.05,500), { aspect:1 })
    : new THREE.PerspectiveCamera(pose?.fov ?? 32, 1, 0.05, 500);
}

const defaultEye = { x: 8, y: 8.5, z: 15 };

/** Heading used by the player. Pass the live eye if a script moved the camera. */
export function movementYaw(pose?: GameProject['camera'], eye?: { x: number; z: number }) {
  const x = eye?.x ?? pose?.position[0] ?? defaultEye.x;
  const z = eye?.z ?? pose?.position[2] ?? defaultEye.z;
  return Math.atan2(x - (pose?.target[0] ?? 0), z - (pose?.target[2] ?? 0));
}

/** How much a camera shows from bottom to top on a screen of this shape: degrees, or
 * world units for an orthographic one. A camera that follows the player shows at least
 * 45 degrees from side to side, or what a lens that is narrower than that shows on a
 * 4:3 screen. A fixed camera keeps the picture its author has composed. */
export function pictureHeight(pose: GameProject['camera'], aspect: number) {
  const { follow, orthoHeight, fov = 32 } = pose ?? {};
  if (!follow || !(aspect > 0)) return orthoHeight ?? fov;
  if (orthoHeight !== undefined) return orthoHeight * Math.max(1, 0.9 / aspect);
  const half = Math.tan(fov * Math.PI / 360);
  const needed = Math.min(Math.tan(Math.PI / 8), half * 4 / 3) / aspect;
  return needed <= half ? fov : Math.max(fov, Math.min(110, Math.atan(needed) * 360 / Math.PI));
}

export function frameCamera(camera: ReturnType<typeof createGameCamera>, aspect: number, pose?: GameProject['camera']) {
  camera.aspect = aspect;
  if (camera instanceof THREE.OrthographicCamera) {
    camera.top = (pose?.orthoHeight ? pictureHeight(pose, aspect) : 10) * 0.5;
    camera.bottom = -camera.top;
    camera.right = camera.top * aspect;
    camera.left = -camera.right;
  } else camera.fov = pictureHeight(pose, aspect);
  camera.up.set(...pose?.up ?? [0,1,0] as const).normalize();
  camera.updateProjectionMatrix();
  if (pose) {
    camera.position.set(...pose.position);
    camera.lookAt(...pose.target);
    return;
  }
  const distance = Math.max(19, 23 / aspect);
  camera.position.set(defaultEye.x, defaultEye.y, defaultEye.z).setLength(distance);
  camera.lookAt(0, 0.3, 0);
}

// Static colour expressions and planar mirrors don't need a shader clock.
// Full programs can use macros, so keep their clock even when the source
// doesn't reference the time uniform directly.
function animatedShader(shader:GameNode['shader']){
  return !!shader?.speed && shader.style!=='Toon' && shader.style!=='Mirror' &&
    (shader.style!=='Custom' || !!shader.expression?.includes('time'));
}

/** Shared scene graph for authoring and play. Preserve object identity on transform edits. */
export class GameScene {
  readonly scene = new THREE.Scene();
  private readonly attachments = new Attachments();
  /** The pictures of 2D sprites and the clip that each one plays. */
  readonly sprites = new SpriteShelf();
  private readonly particles = new ParticleSystem(this.scene);
  readonly camera: ReturnType<typeof createGameCamera>;
  readonly objects = new Map<string, THREE.Object3D>();
  protected readonly ragdolls = new Map<string,SkinDriver>();
  readonly lights = new Map<string, StageLight>();
  readonly sun = new THREE.DirectionalLight(0xffefd6);
  private readonly rim = new THREE.DirectionalLight(0xffdbb8, 1.1);
  private readonly sky = new THREE.HemisphereLight(0xfffaff, 0xc3bde5, 1.65);
  private readonly climate:WeatherSystem;
  private readonly landscape=new TerrainStream(this.scene);
  private readonly animationLOD=new AnimationLOD();
  private definitions = new Map<string, GameNode>();
  private overrides = new Map<string, { node: GameNode; start: number }>();
  private effectTime = 0;
  private effectNodes:GameNode[]=[];
  private cullPrimitives?:boolean;
  private initialLens?:GameLens;
  private readonly motions = new Map<string,MotionPlayer>();
  private markers:MotionEvent[]=[];
  private markerTime=-1;
  private primitives?: PrimitivePool;
  private stream?: WorldStream;
  private retired?: MeshDisposals;
  private anchor?: THREE.Object3D;
  readonly frameBudget?:FrameBudget;

  constructor(project: GameProject, private readonly onChange?: () => void, private readonly playMode = false,
    private readonly loadWorldCell?:WorldLoader, adaptive=false, deferWorld=false, readonly headless=false) {
    this.climate=new WeatherSystem(this.scene,this.sun,this.rim,this.sky,!headless);
    if(adaptive)this.frameBudget=new FrameBudget();
    const key = this.sun;
    key.position.set(-6, 10, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    fixedSunBox(key);
    if(!headless)followers.set(this.scene,new ShadowFollower(this.scene,key,this.lights));
    this.rim.position.set(3, 3, -5);
    this.scene.add(key, this.rim, this.sky);
    this.camera = createGameCamera(project.camera);
    frameCamera(this.camera, 1, project.camera);
    // Mounted games run their start hooks after physics setup. Avoid reads
    // at a temporary spawn which can occupy every available loader slot.
    this.syncScene(project,deferWorld);
  }

  sync(project: GameProject) {
    this.syncScene(project,false);
  }

  private syncScene(project:GameProject,deferWorld:boolean) {
    this.releaseInstances();
    const plan=this.playMode && project.streaming ? splitWorld(project) : undefined;
    if(plan)project=plan.core;
    this.clearRagdolls();
    const switchPool = !!project.sharePrimitives !== !!this.primitives;
    this.overrides.clear();
    this.sun.intensity = project.sun;
    this.sun.visible = project.sun > 0;
    this.rim.intensity = 1.1 * (project.fill ?? 1);
    this.sky.intensity = 1.65 * (project.fill ?? 1);
    syncLights(this.scene,this.lights,project);
    followers.get(this.scene)?.sync(project.shadows?.distance);
    this.scene.fog = project.fog?.density ? new THREE.FogExp2(project.fog.color,project.fog.density) : null;
    if(this.cullPrimitives)this.setPrimitiveCulling(false);
    this.cullPrimitives=undefined;
    const pictures=this.sprites.sync(project.sprites,project.flat?.light);
    delete this.scene.userData.softnFast;
    this.scene.userData.softnBloom = project.bloom ?? 0;
    this.initialLens=project.lens;
    this.scene.userData.softnLens=project.lens && {...project.lens};
    this.scene.userData.softnOcclusion = project.occlusion ?? 0;
    this.scene.userData.softnReflectionPlanes = project.reflectionPlanes;
    this.scene.userData.softnGPUCulling = project.gpuCulling!==false;
    const { environment } = project;
    this.skyShown = !!environment?.background && !!environment.sky;
    // Behind the drawn sky, for a host that cannot draw one.
    const background = this.skyShown ? environment!.sky!.horizon : project.background;
    this.scene.userData.softnEnvironment = environment && plainPicture(environment);
    this.scene.background = new THREE.Color(background);
    this.climate.sync(background === project.background ? project : { ...project, background });
    this.syncSky();
    const next = new Map(project.nodes.map(n => [n.id, n.model && !n.animation
      ? { ...n, animation: createAnimation(n.model) } : n]));
    for (const [id, object] of this.objects) {
      const before = this.definitions.get(id)!;
      const after = next.get(id);
      if (!after || switchPool || before.kind !== after.kind || before.mesh !== after.mesh ||
          !!before.softBody !== !!after.softBody || before.terrain !== after.terrain || before.model !== after.model || before.shader !== after.shader ||
          before.sprite !== after.sprite || before.tiles !== after.tiles || pictures && !!(after.sprite || after.tiles) ||
          before.smooth !== after.smooth || before.surface !== after.surface || before.glow !== after.glow || before.coat !== after.coat ||
          (surfaced(after) && before.scale.some((n,i) => n !== after.scale[i])) ||
          before.color !== after.color || before.roughness !== after.roughness || before.metalness !== after.metalness) {
        releaseObject(object,this.primitives);
        this.objects.delete(id);
      } else if (before !== after || after.attach !== undefined || [...this.motions.values()].some(m => m.tracked(id))) applyTransform(object, after);
    }
    if (switchPool) {
      this.releasePrimitives();
      if (project.sharePrimitives) this.primitives = new Map();
    }
    for (const node of project.nodes) {
      if (this.objects.has(node.id)) continue;
      const object = instantiate(node, this.onChange, this.primitives,false,undefined,this.headless,this.sprites);
      this.scene.add(object);
      this.objects.set(node.id, object);
    }
    this.definitions = next;
    this.sprites.track(project.nodes,this.objects);
    if (!this.headless && this.playMode && project.instancing !== false && (plan || project.nodes.length >= 4)) {
      const batches = new InstanceBatches(project, this.objects);
      if (plan || batches.active) instanceBatches.set(this.scene, batches);
    }
    if(!this.headless && this.playMode && (project.autoLOD ?? !!plan)) {
      const detail=new DetailLevels(project.lodBias ?? 1,this.frameBudget);
      detail.add(project.nodes,this.objects);
      levels.set(this.scene,detail);
    }
    if(!this.headless && this.playMode && (project.occlusionCulling ?? !!plan)) {
      cullers.set(this.scene,new OcclusionCuller(project,this.objects,instanceBatches.get(this.scene)));
    }
    if(plan) {
      if(project.worldCells && project.streaming!.incrementalUnload!==false)this.retired=new MeshDisposals();
      const player=project.nodes.find(n=>n.role==='player' && !n.hidden);
      this.anchor=project.streaming!.focus==='player' && player ? this.objects.get(player.id) : undefined;
      this.stream=new WorldStream(plan,(nodes,prepared)=>this.prepareCell(nodes,prepared),nodes=>this.detachCell(nodes),
        nodes=>{validateProject({...createProject(),nodes});},this.loadWorldCell,this.frameBudget);
      if(typeof __SOFTN_GAME_GUEST__!=='undefined' && __SOFTN_GAME_GUEST__ && project.worldCells)
        this.scene.userData.softnUpcomingGeometry=()=>this.frameBudget?.predict===false ? undefined : this.stream?.upcomingGeometry();
    }
    for (const node of project.nodes) {
      if (node.ragdoll) this.ragdolls.set(node.id,new SkinDriver(node,next,this.objects));
    }
    this.trackAttached(project);
    this.motions.clear();
    const stack=new MotionStack();
    this.markers=[];
    this.markerTime=-1;
    if (project.motion) this.motions.set('',new MotionPlayer(project.motion,project.nodes,this.objects,stack));
    for (const layer of project.motionLayers ?? []) {
      this.motions.set(layer.id,new MotionPlayer(layer.graph,project.nodes,this.objects,stack,layer.id));
    }
    this.effectNodes=Array.from(next.values()).filter(node=>node.model || animatedShader(node.shader));
    // PhysicsWorld samples its own CPU landscapeField. Tiles and foliage are visual only.
    if(!this.headless)this.landscape.sync(project,this.objects);
    this.animationLOD.sync(this.effectNodes,this.playMode && (project.animationLOD ?? project.autoLOD ?? !!plan),project.animationRates,project.lodBias);
    if(!this.headless)this.particles.sync(project.nodes);
    this.advanceEffects(0,undefined,!deferWorld);
  }

  private prepareCell(nodes:GameNode[],prepared?:Map<GameNode,THREE.BufferGeometry>):CellStage {
    const parts:THREE.Object3D[]=[];
    const streamed=!this.headless && typeof __SOFTN_GAME_GUEST__!=='undefined' && __SOFTN_GAME_GUEST__;
    let registration:ReturnType<typeof cellRegistration>|undefined;
    let counted=0,bytes=0,queued=0;
    return {
      register:streamed && nodes.length>=64 ? until=>{
        if(!registration && until===Infinity)return true;
        registration??=cellRegistration(this.scene,nodes,parts,!!this.primitives);
        return registration.step(until);
      } : undefined,
      build:(limit,until)=>{
        // Cheap shared primitives can be built in larger runs. Return to
        // play after roughly 2 ms even when individual meshes are expensive.
        const end=Math.min(nodes.length,limit);
        const deadline=limit===Infinity ? Infinity : Math.min(performance.now()+2,until ?? Infinity);
        while(parts.length<end) {
          const node=nodes[parts.length];
          parts.push(instantiate(node,this.onChange,this.primitives,streamed,prepared?.get(node),this.headless));
          if(deadline!==Infinity && performance.now()>=deadline)break;
        }
        return parts.length;
      },
      nextGeometry:()=>{
        // Primitive batches use a separate pool. Stage authored polygon
        // buffers whose identities survive the transition to a live cell.
        while(queued<parts.length) {
          const i=queued++;
          if(nodes[i].kind==='mesh' && parts[i].visible)return (parts[i] as THREE.Mesh).geometry;
        }
      },
      geometryBytes:()=>{
        // Only the speculative cache requests this. Shared primitive buffers
        // belong to the scene and remain allocated even without a return copy.
        while(counted<parts.length){
          const geometry=(parts[counted++] as THREE.Mesh).geometry;
          if(!geometry || sharedGeometry(this.primitives,geometry))continue;
          bytes+=bufferBytes(geometry);
        }
        return bytes;
      },
      discard:()=>{
        registration?.discard();
        registration=undefined;
        // A turn or teleport can cancel a whole speculative cell at once.
        // Keep small cancellations cheap, but spread large disposals out.
        const defer=parts.length>16;
        if(prepared) {
          for(const geometry of prepared.values())forgetBounds(geometry);
          for(let i=parts.length;i<nodes.length;i++)prepared.get(nodes[i])?.dispose();
          prepared.clear();
        }
        for(const part of parts)this.retireObject(part,defer);
        parts.length=0;
      },
      attach:()=>{
        // Addition callbacks may change geometry or material. Preserve the
        // observable Three.js path and classify those objects after callbacks.
        if(registration && !registration.quiet()) {
          registration.discard();
          registration=undefined;
        }
        try {this.attachCell(nodes,parts,registration);}
        finally {
          registration=undefined;
          if(prepared) {
            for(const geometry of prepared.values())forgetBounds(geometry);
            prepared.clear();
          }
        }
      },
    };
  }

  private attachCell(nodes:GameNode[],parts:THREE.Object3D[],registration?:ReturnType<typeof cellRegistration>) {
    for(let i=0;i<nodes.length;i++) {
      this.objects.set(nodes[i].id,parts[i]);
      this.definitions.set(nodes[i].id,nodes[i]);
    }
    // Ownership passes to the scene. Rollback must also remove any batch,
    // detail and occlusion registrations made before a later failure.
    parts.length=0;
    try {
      for(const node of nodes) {
        const part=this.objects.get(node.id)!;
        if(registration) {
          part.parent=this.scene;
          this.scene.children.push(part);
        } else this.scene.add(part);
      }
      if(this.cullPrimitives)this.applySides(nodes,true);
      if(registration)return registration.publish();
      instanceBatches.get(this.scene)?.add(nodes,this.objects);
      levels.get(this.scene)?.add(nodes,this.objects);
      cullers.get(this.scene)?.add(nodes,this.objects,true);
    } catch(error) {
      this.detachCell(nodes);
      throw error;
    }
  }

  private detachCell(nodes:GameNode[]) {
    instanceBatches.get(this.scene)?.remove(nodes,this.objects,this.retired);
    levels.get(this.scene)?.remove(nodes,this.objects);
    cullers.get(this.scene)?.remove(nodes);
    const detached=this.retired?.deferCell(this.scene,nodes,this.objects,g=>sharedGeometry(this.primitives,g));
    for(const node of nodes) {
      const object=this.objects.get(node.id);
      this.objects.delete(node.id);
      this.definitions.delete(node.id);
      if(!detached && object)this.retireObject(object,true);
    }
  }

  private retireObject(object:THREE.Object3D,defer:boolean) {
    if(defer && this.retired && object instanceof THREE.Mesh &&
        this.retired.defer(object,sharedGeometry(this.primitives,object.geometry)))return;
    releaseObject(object,this.primitives);
  }

  /** Refresh after a scripted camera teleport outside the regular step. */
  updateWorld(previewCamera?:THREE.Camera) {
    this.landscape.update(previewCamera ?? this.camera,this.effectTime,this.climate.wind);
    if(!this.stream)return;
    this.frameBudget?.openWorld(performance.now(),this.stream.activating);
    this.retired?.drain(false,this.frameBudget?.deadline);
    const focus=this.anchor ?? this.camera;
    this.stream.update(focus.position.x,focus.position.z);
    if(typeof __SOFTN_GAME_GUEST__!=='undefined' && __SOFTN_GAME_GUEST__)
      this.scene.userData.softnUpcomingModel=this.frameBudget?.predict===false ? undefined : this.stream.upcomingModel();
  }

  protected beginWorldActivation() { this.stream?.beginActivation(); }
  get activating() { return this.stream?.activating ?? false; }
  protected drainUnloadedMeshes() { this.retired?.drain(false,this.frameBudget?.deadline); }
  worldReady() { return this.stream?.ready() ?? Promise.resolve(); }
  retryWorld() { this.stream?.retry(); this.updateWorld(); }

  get worldStats():WorldStats {
    const s=this.stream?.stats, detail=levels.get(this.scene)?.stats, cull=cullers.get(this.scene)?.stats;
    return {
      cells:s?.cells ?? 0, loaded:s?.loaded ?? 0, objects:s?.objects ?? 0, pending:s?.pending ?? 0, errors:s?.errors ?? 0,
      cacheHits:s?.cacheHits ?? 0, cachedCells:s?.cachedCells ?? 0, cachedObjects:s?.cachedObjects ?? 0,
      unloading:this.retired?.pending ?? 0,simplifying:levels.get(this.scene)?.pending ?? 0,
      near:detail?.near ?? 0,medium:detail?.medium ?? 0,far:detail?.far ?? 0,trianglesSaved:detail?.trianglesSaved ?? 0,
      occluders:cull?.occluders ?? 0,occluded:cull?.occluded ?? 0,
    };
  }

  /** Apply only at play start and resolution changes. Editing always
   * uses authored settings. Do not touch custom meshes, skins or GLSL. */
  setPlayQuality(quality:'performance'|'full',cull=quality==='performance') {
    const fast=quality==='performance';
    this.setPrimitiveCulling(cull);
    if(this.scene.userData.softnFast===fast)return;
    this.scene.userData.softnFast=fast;
    const shadowSize=(light:StageLight,size:number)=>{
      const shadow=light.shadow;
      if(!light.castShadow || shadow.mapSize.width===size)return;
      // Larger texels need a larger offset, or flat ground shades itself.
      shadow.normalBias*=shadow.mapSize.width/size;
      shadow.mapSize.set(size,size);
      if(shadow.map){shadow.dispose();shadow.map=null;}
      shadow.needsUpdate=true;
    };
    shadowSize(this.sun,fast?512:2048);
    for(const light of this.lights.values())shadowSize(light,fast?512:1024);
  }

  // Sidedness selects a different shader program. Keep this decision
  // stable through automatic resolution changes to avoid recompilation.
  private setPrimitiveCulling(cull:boolean) {
    if(cull===this.cullPrimitives)return;
    this.cullPrimitives=cull;
    instanceBatches.get(this.scene)?.setCulling(cull);
    this.applySides(this.definitions.values(),cull);
  }

  private applySides(nodes:Iterable<GameNode>,cull:boolean) {
    for(const node of nodes){
      if(!['box','sphere','cone','cylinder'].includes(node.kind) ||
          node.shader && node.shader.style!=='Toon' && node.shader.style!=='Custom')continue;
      const object=this.objects.get(node.id);
      if(!(object instanceof THREE.Mesh) || Array.isArray(object.material))continue;
      const material=object.material;
      if(material.transparent)continue;
      // Leave enclosing surfaces, including simple sky domes, two-sided.
      const outside=this.camera.position.distanceToSquared(object.position)>object.scale.lengthSq()*.25;
      const side=cull && outside ? THREE.FrontSide : THREE.DoubleSide;
      if(material.side!==side){material.side=side;material.needsUpdate=true;}
    }
  }

  /** Whether time alone moves what casts shadows. Particles, sky, weather and
   * shaders change how a scene looks and leave its shadow maps as they are. */
  get castersMove() {
    for (const motion of this.motions.values()) if (motion.active) return true;
    return this.effectNodes.some(base => {
      const node = this.overrides.get(base.id)?.node ?? base;
      return !node.hidden && !!node.animation?.playing && !!node.animation.speed;
    });
  }

  get animated() {
    if (this.climate.active || this.landscape.animated || this.particles.active || this.sprites.moves) return true;
    if (this.skyShown && skyMoves(this.scene.userData.softnEnvironment?.sky)) return true;
    for (const motion of this.motions.values()) if (motion.active) return true;
    for (const base of this.effectNodes) {
      const node = this.overrides.get(base.id)?.node ?? base;
      if (node.hidden) continue;
      if (node.animation?.playing && node.animation.speed) return true;
      if (animatedShader(node.shader)) return true;
    }
    return false;
  }

  /** Set clip, playback, time or keys without mutating the saved project. */
  setAnimation(id: string, patch: Partial<AnimationSettings>) {
    const base = this.definitions.get(id);
    if (!base?.model) return false;
    const current = this.animationState(id)!;
    const animation = { ...current, ...patch };
    if (patch.clip !== undefined && patch.clip !== current.clip && patch.time === undefined) animation.time = 0;
    validateModel(base.model, animation);
    const node = { ...base, animation };
    this.overrides.set(id, { node, start: this.effectTime });
    sampleModel(this.objects.get(id)!, node, 0, this.objects,this.motionSkin(id),this.ragdolls.get(id)?.overlay());
    return true;
  }

  /** Patch one runtime constraint without changing the editable document. */
  setConstraint(id: string, index: number, patch: Partial<PoseConstraint>) {
    const list = this.animationState(id)?.constraints;
    if (!list?.[index]) return false;
    return this.setAnimation(id,{ constraints: list.map((c,i) => i === index ? { ...c,...patch } : c) });
  }

  /** Solve on demand so hooks can query a target moved in this update. */
  bonePosition(id: string, bone: number, tip = false) {
    const model = this.definitions.get(id)?.model;
    const obj = this.objects.get(id);
    const animation = this.animationState(id);
    if (!model?.joints?.[bone] || !obj || !animation) return;
    obj.updateWorldMatrix(true,false);
    const skin = this.motionSkin(id);
    const result = solvePose(model,animation,skin?.time ?? animation.time,obj.matrixWorld,this.objects,skin?.pose,
      this.ragdolls.get(id)?.overlay());
    return result && (tip ? result.tails : result.heads)[bone].toArray();
  }

  animationState(id: string) {
    const override = this.overrides.get(id);
    const node = override?.node ?? this.definitions.get(id);
    if (!node?.model) return;
    const settings = node.animation ?? createAnimation(node.model);
    return { ...settings, time: animationTime(node.model, settings, this.effectTime - (override?.start ?? 0)) };
  }

  private motionSkin(id: string) {
    const player=this.motions.values().next().value;
    const upper=player?.skin(id);
    const model=this.definitions.get(id)?.model;
    if (!upper || !model?.joints) return upper;
    const animation=this.animationState(id)!;
    const channels=model.clips[animation.clip]?.channels;
    const base=channels ? sampleSkinClip(channels,model.joints,animation.time) :
      animation.clip===-1 && animation.keys.length ? samplePose(animation.keys,animation.time) : undefined;
    return base?.length ? player!.skin(id,base) : upper;
  }

  protected animationFrames(id: string) {
    const model = this.definitions.get(id)!.model!;
    const animation = this.animationState(id)!;
    const object = this.objects.get(id)!;
    object.updateWorldMatrix(true,false);
    const motion = this.motionSkin(id);
    const capture: THREE.Matrix4[] = [];
    solvePose(model,animation,motion?.time ?? animation.time,object.matrixWorld,this.objects,motion?.pose,{ capture });
    return capture;
  }

  private clearRagdolls() {
    for (const driver of this.ragdolls.values()) driver.dispose();
    this.ragdolls.clear();
  }
  /** Omit layer to use the main graph. Each additional layer has a stable project ID. */
  playMotion(name?: string, fade = 0, layer = '') { return this.motions.get(layer)?.play(name,fade) ?? false; }
  travelMotion(name:string, layer = '') { return this.motions.get(layer)?.travel(name) ?? false; }
  setMotionInput(state:string,input:string,layer='') {return this.motions.get(layer)?.select(state,input) ?? false;}
  seekMotionInput(state:string,seconds:number,layer='') {return this.motions.get(layer)?.seekInput(state,seconds) ?? false;}
  requestMotion(name:string,action:MotionRequest|number='fire',layer='') {
    const player=this.motions.get(layer);
    if (!player) return false;
    if (typeof action==='number') {
      if (action===0) return true;
      if (!Number.isInteger(action) || action<1 || action>3) return false;
      action=(['fire','abort','fadeOut'] as const)[action-1];
    }
    return player.request(name,action);
  }
  pauseMotion(layer = '') { this.motions.get(layer)?.pause(); }
  seekMotion(seconds: number, layer = '') { return this.motions.get(layer)?.seek(seconds) ?? false; }
  motionState(layer = '') { return this.motions.get(layer)?.status(); }
  setMotionSpeed(speed:number, layer = '') { return this.motions.get(layer)?.setSpeed(speed) ?? false; }
  setMotionWeight(weight:number, layer = '') { return this.motions.get(layer)?.setWeight(weight) ?? false; }
  motionEvents():readonly MotionEvent[] { return this.markers; }
  hasMotion(name:string, layer = '') { return this.motions.get(layer)?.graph.clips.some(c => c.name === name) ?? false; }
  setMotionParameter(name: string, value: number, layer = '') { return this.motions.get(layer)?.parameter(name,value) ?? false; }
  protected updateMotion(seconds: number) {
    if (seconds===this.markerTime) return;
    this.markerTime=seconds;
    this.markers=[];
    for (const motion of this.motions.values()) {
      motion.update(seconds);
      if (this.markers.length<128) this.markers.push(...motion.events.slice(0,128-this.markers.length));
    }
  }

  private syncSky(seconds=this.effectTime) {
    const data=this.scene.userData, sky=data.softnEnvironment?.sky;
    if(!sky)delete data.softnSky;
    else skyLook(data.softnSky ??= new Float64Array(16),sky,this.sun,this.climate,seconds,this.skyShown);
  }
  private skyShown=false;

  /** Show a tile map while it is being painted. The project changes when the stroke ends. */
  showTiles(id:string,tiles:TileMap,[left,down]:[number,number]=[0,0]) {
    const node=this.definitions.get(id),object=this.objects.get(id);
    if(!node?.tiles || !object)return;
    this.sprites.fillTiles(object,node,tiles);
    object.position.set(-left*tiles.size,-down*tiles.size,0).multiply(object.scale).applyQuaternion(object.quaternion).add(new THREE.Vector3(...node.position));
  }

  /** A lamp under a gizmo must not move with the camera while it is drawn. */
  holdLight(light?:THREE.Object3D) {
    const shadows=followers.get(this.scene);
    if(shadows)shadows.still=light;
  }

  /** The editor keeps its shadow maps while the view turns. Larger steps of a
   * following shadow box let it keep them longer. */
  shadowStride(texels:number) {
    const shadows=followers.get(this.scene);
    if(shadows)shadows.stride=texels;
  }

  emit(id:string) { return this.particles.enable(id,true,this.effectTime); }
  setWeather(settings:WeatherSettings | WeatherPreset | null,seconds=0){return this.climate.set(settings,seconds);}
  weatherState(){return this.climate.state();}
  get landscapeStats(){return this.landscape.stats;}
  protected get groves(){return this.landscape.groves();}
  protected nodeOf(id:string){return this.definitions.get(id);}
  /** Draw a still picture of how `project` opens, with a camera set to its `openingCamera`. As in play,
   * a camera that follows leaves out what hides the player, and in first person the player's own model. */
  drawOpening({camera:pose,nodes}:GameProject,camera:ReturnType<typeof createGameCamera>,draw:()=>void) {
    const node=nodes.find(n=>n.role==='player' && !n.hidden),player=node && this.objects.get(node.id);
    if(!pose?.follow || !player)return draw();
    if(pose.follow.mode==='first-person') {
      player.visible=false;
      try{draw();}
      finally{player.visible=true;}
      return;
    }
    const sight=new Sightline(node,player,this.objects,id=>this.nodeOf(id)),{near}=camera;
    try {
      camera.near=Math.max(near,sight.still(camera,player,[...this.groves]));
      camera.updateProjectionMatrix();
      draw();
    } finally {
      sight.end();
      sight.reset();
      camera.near=near;
      camera.updateProjectionMatrix();
    }
  }
  get animationStats(){return this.animationLOD.stats;}
  get particleCount() { return this.particles.liveCount+this.climate.liveCount; }
  get instanceStats() { return instanceBatches.get(this.scene)?.stats ?? {instances:0, batches:0}; }
  setEmitterEnabled(id:string,enabled:boolean) { return this.particles.enable(id,enabled); }

  protected resetTransforms(project:GameProject) {
    for(const [id,node] of this.definitions)applyTransform(this.objects.get(id)!,node);
    this.trackAttached(project);
  }
  private trackAttached({nodes,motion,motionLayers=[]}:GameProject) {
    const keyed=new Set([motion,...motionLayers.map(l=>l.graph)].flatMap(graph=>graph?.clips.flatMap(c=>c.tracks.map(t=>t.node)) ?? []));
    this.attachments.track(nodes,this.objects,id=>keyed.has(id));
  }

  protected resetEffects(deferWorld=false) {
    this.climate.reset();
    this.animationLOD.reset();
    this.scene.userData.softnLens=this.initialLens && {...this.initialLens};
    this.particles.reset();
    this.overrides.clear();
    const stack=new MotionStack();
    this.markers=[];
    this.markerTime=-1;
    for (const [id,motion] of this.motions) {
      this.motions.set(id,new MotionPlayer(motion.graph,[...this.definitions.values()],this.objects,stack,id));
    }
    this.advanceEffects(0,undefined,!deferWorld);
  }

  /** Preview or animate a lens without changing the editable project. Pass null to bypass. */
  setLens(fields:GameLens|null) {
    if (fields!==null && !validLens(fields)) return false;
    this.scene.userData.softnLens=fields===null ? undefined : {...this.scene.userData.softnLens,...fields};
    return true;
  }

  /** Aim the focus plane at the object's current origin. Call each update for tracking. */
  focusOn(id:string) {
    const object=this.objects.get(id);
    if (!object) return false;
    const forward=new THREE.Vector3(0,0,-1).applyQuaternion(this.camera.quaternion);
    const focusDistance=forward.dot(object.position.clone().sub(this.camera.position));
    return focusDistance>0 && this.setLens({focusDistance:Math.max(.01,focusDistance)});
  }

  updateEffects(seconds: number,previewCamera?:THREE.Camera) {
    this.advanceEffects(seconds,previewCamera,true);
  }

  private advanceEffects(seconds:number,previewCamera:THREE.Camera|undefined,updateWorld:boolean) {
    this.effectTime = seconds;
    this.updateMotion(seconds);
    if(this.attachments.active)this.attachments.update();
    this.climate.update(seconds,this.camera);
    this.syncSky(seconds);
    if(updateWorld)this.updateWorld(previewCamera);
    if(this.headless)return;
    this.sprites.show(seconds);
    this.animationLOD.begin(this.camera,seconds);
    this.particles.update(seconds,this.objects);
    for (const node of this.effectNodes) {
      const object = this.objects.get(node.id)!;
      if (node.model && this.animationLOD.sample(node,object)) {
        const override = this.overrides.get(node.id);
        sampleModel(object, override?.node ?? node, seconds - (override?.start ?? 0), this.objects,this.motionSkin(node.id),
          this.ragdolls.get(node.id)?.overlay());
      }
      if (node.shader) {
        const time = seconds * node.shader.speed;
        object.traverse(part => {
          if (part instanceof THREE.Mesh && part.material.uniforms?.time) part.material.uniforms.time.value = time;
        });
      }
    }
  }

  private releasePrimitives() {
    this.primitives?.forEach(geometry => geometry.dispose());
    this.primitives = undefined;
  }

  private releaseInstances() {
    // Final teardown has no next frame. Flush before the scene's primitive
    // pool is released, then dispose the remaining live cells immediately.
    this.retired?.drain(true);
    this.retired=undefined;
    this.stream?.dispose();
    this.stream=undefined;
    delete this.scene.userData.softnUpcomingModel;
    delete this.scene.userData.softnUpcomingGeometry;
    this.anchor=undefined;
    levels.get(this.scene)?.dispose();
    levels.delete(this.scene);
    cullers.delete(this.scene);
    instanceBatches.get(this.scene)?.dispose();
    instanceBatches.delete(this.scene);
  }

  dispose() {
    this.releaseInstances();
    this.clearRagdolls();
    this.climate.dispose();
    this.landscape.dispose();
    this.animationLOD.sync([],false);
    this.particles.sync([]);
    this.effectNodes=[];
    releaseObject(this.scene,this.primitives);
    releaseSurfaces();
    this.sprites.dispose();
    this.releasePrimitives();
    this.objects.clear();
    this.lights.clear();
    this.overrides.clear();
    this.definitions.clear();
    this.motions.clear();
  }
}
