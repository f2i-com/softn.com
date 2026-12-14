import * as THREE from 'three';
import type { GameNode, Vec3 } from './project';
import { particleFragmentShader, particleVertexShader } from './particleShaders';
import { ParticleSurfaces, validateParticleCollisions, validateParticleLinks, type ParticleCollision } from './particleCollisions';
export { maxParticleColliders, particleResponses, validateParticleLinks, type ParticleCollision } from './particleCollisions';

export const maxParticlesPerEmitter=131072;
export const maxParticlesPerScene=524288;
export const particleShapes=['disc','glow','star','streak'] as const;
export const particleBlends=['alpha','additive'] as const;

export const particleStyles = ['Fireflies','Sparks','Snow','Spray','Vortex','Nebula','Fireworks','Rain'] as const;
export interface ParticleSettings {
  style:typeof particleStyles[number];
  color:string;
  count:number;
  size:number;
  lifetime:number;
  speed:number;
  gravity:number;
  spread:number;
  burst?:boolean;
  disabled?:boolean;
  /** Omit to derive a stable random sequence from the emitter ID. */
  seed?:number;
  /** Interpolated over normalized particle age, in linear color space. */
  endColor?:string;
  endSize?:number;
  /** Constant local-space drift in world units per second. */
  wind?:Vec3;
  turbulence?:number;
  /** Radians per second around the emitter's local Y axis. */
  vortex?:number;
  /** Linear damping rate in inverse seconds. */
  drag?:number;
  opacity?:number;
  brightness?:number;
  shape?:typeof particleShapes[number];
  blend?:typeof particleBlends[number];
  /** Sweep particle centers against up to four scene surfaces during GPU evaluation. */
  collisions?:ParticleCollision[];
}

export function createParticles(style:ParticleSettings['style']='Fireflies'):ParticleSettings {
  switch(style) {
    case 'Sparks': return {style,color:'#ff862d',count:100,size:.08,lifetime:1.1,speed:4,gravity:-6,spread:1.5};
    case 'Snow': return {style,color:'#f4faff',count:700,size:.08,lifetime:6,speed:1,gravity:-.15,spread:8};
    case 'Spray': return {style,color:'#90efff',count:240,size:.08,lifetime:1.5,speed:5,gravity:-7,spread:1};
    case 'Vortex': return {style,color:'#64f2ff',endColor:'#9843ff',count:4200,size:.095,endSize:.032,
      lifetime:3,speed:1.65,gravity:0,spread:1.2,vortex:4.5,turbulence:.095,opacity:.49,shape:'glow',blend:'additive'};
    case 'Nebula': return {style,color:'#ffbc85',endColor:'#6c8aff',count:18000,size:.045,endSize:.022,
      lifetime:12,speed:.12,gravity:0,spread:4,vortex:.12,turbulence:.04,opacity:.64,shape:'star',blend:'additive'};
    case 'Fireworks': return {style,color:'#ffffc4',endColor:'#ff4d4d',count:960,size:.13,endSize:.045,
      lifetime:2.2,speed:5.5,gravity:-3,spread:1,drag:.82,burst:true,shape:'streak',blend:'additive'};
    case 'Rain': return {style,color:'#bfe4ff',endColor:'#8badd3',count:5200,size:.21,endSize:.12,
      lifetime:1.4,speed:9,gravity:-1,spread:9,wind:[1,0,0],opacity:.5,shape:'streak',blend:'alpha'};
    default: return {style,color:'#ffdf78',count:55,size:.13,lifetime:4,speed:.35,gravity:0,spread:2.4};
  }
}

export function validateParticles(p: ParticleSettings) {
  const valid=(n:number,min:number,max:number)=>Number.isFinite(n)&&n>=min&&n<=max;
  if (!p || !particleStyles.includes(p.style) || typeof p.color!=='string' || !/^#[0-9a-f]{6}$/i.test(p.color) ||
      !Number.isInteger(p.count)|| !valid(p.count,1,maxParticlesPerEmitter) || !valid(p.size,.01,5) || !valid(p.lifetime,.1,60) ||
      !valid(p.speed,0,100)|| !valid(p.gravity,-100,100)|| !valid(p.spread,0,100) ||
      (p.endColor!==undefined && (typeof p.endColor!=='string' || !/^#[0-9a-f]{6}$/i.test(p.endColor))) ||
      (p.endSize!==undefined && !valid(p.endSize,0,5)) ||
      (p.seed!==undefined && (!Number.isInteger(p.seed) || !valid(p.seed,0,2147483647))) ||
      (p.wind!==undefined && (!Array.isArray(p.wind) || p.wind.length!==3 || ![0,1,2].every(i=>valid(p.wind![i],-100,100)))) ||
      (p.turbulence!==undefined && !valid(p.turbulence,0,20)) ||
      (p.vortex!==undefined && !valid(p.vortex,-20,20)) ||
      (p.drag!==undefined && !valid(p.drag,0,20)) ||
      (p.opacity!==undefined && !valid(p.opacity,0,1)) ||
      (p.brightness!==undefined && !valid(p.brightness,0,10)) ||
      (p.shape!==undefined && !particleShapes.includes(p.shape)) ||
      (p.blend!==undefined && !particleBlends.includes(p.blend)) ||
      [p.burst,p.disabled].some(b=>b!==undefined && typeof b!=='boolean')) throw new Error('Invalid particle emitter.');
  if(p.collisions!==undefined) validateParticleCollisions(p.collisions);
}

/** Stable per-object seed when an author leaves the seed on Auto. */
export function particleSeed(id:string) {
  let seed=1;
  for (let i=0;i<id.length;i++) seed=Math.imul(31,seed)+id.charCodeAt(i);
  return seed & 0x7fffffff;
}

export function particleAppearance(p:ParticleSettings) {
  const luminous=p.style==='Fireflies' || p.style==='Sparks' || p.style==='Vortex' ||
    p.style==='Nebula' || p.style==='Fireworks';
  const shape=p.shape ?? (p.style==='Rain' || p.style==='Fireworks' ? 'streak' :
    p.style==='Nebula' ? 'star' : luminous ? 'glow' : 'disc');
  return { shape,blend:p.blend ?? (luminous ? 'additive' : 'alpha') };
}

// Shader-generated points have no positions for Three to scan. A conservative
// radius handles both perspective and orthographic frustum tests on the host.
function reach(p:ParticleSettings) {
  const t=p.lifetime;
  const effects=(p.wind ? Math.hypot(...p.wind)*t : 0)+.5*Math.abs(p.gravity)*t*t+
    2*Math.sqrt(3)*(p.turbulence ?? 0)+Math.max(p.size,p.endSize ?? 0);
  switch(p.style) {
    case 'Fireflies':return effects+1.2*p.spread+Math.sqrt(3)*p.speed;
    case 'Nebula':return effects+1.1*p.spread;
    case 'Snow':case 'Rain':case 'Vortex':return effects+p.spread+p.speed*t+.5;
    case 'Fireworks':return effects+p.speed*t*Math.max(1,p.spread);
    default:return effects+t*Math.hypot(p.spread,p.speed);
  }
}
function boundedGeometry(settings:ParticleSettings) {
  const geometry=new THREE.BufferGeometry();
  const extent=Math.max(1,reach(settings));
  geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(),2**Math.ceil(Math.log2(extent)));
  geometry.setDrawRange(0,settings.count);
  return geometry;
}
function cloud(settings:ParticleSettings,id:string) {
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{
      clock:{value:0},emitterSeed:{value:0},tint:{value:new THREE.Color()},endTint:{value:new THREE.Color()},
      sizes:{value:new THREE.Vector3()},motion:{value:new THREE.Vector4()},
      dynamics:{value:new THREE.Vector4()},wind:{value:new THREE.Vector3()},
    },
    vertexShader:particleVertexShader,
    fragmentShader:particleFragmentShader,
  });
  const points=new THREE.Points(boundedGeometry(settings),material);
  points.name='Particles '+id;
  // Marks are visual only. Three's default Points.raycast expects CPU positions.
  points.raycast=()=>{};
  return points;
}

type Cloud=THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>;
function configure(points:Cloud,p:ParticleSettings,id:string,kinds?:Map<string,GameNode['kind']>) {
  const geometry=points.geometry;
  // The bridge keys geometry changes by draw range and attributes. When a
  // larger simulation needs a new bound, upload a fresh empty geometry once.
  if(geometry.boundingSphere!.radius<reach(p)) {
    points.geometry=boundedGeometry(p);
    geometry.dispose();
  } else geometry.setDrawRange(0,p.count);
  const {shape,blend}=particleAppearance(p);
  const {material}=points;
  const kind=particleStyles.indexOf(p.style),shapeId=particleShapes.indexOf(shape),burst=p.burst ? 1:0;
  const count=p.collisions?.length ?? 0;
  if(material.defines.KIND!==kind || material.defines.SHAPE!==shapeId || material.defines.BURST!==burst ||
      material.defines.COLLIDERS!==count) {
    material.defines={KIND:kind,SHAPE:shapeId,BURST:burst,COLLIDERS:count};
    material.needsUpdate=true;
  }
  material.blending=blend==='additive' ? THREE.AdditiveBlending : THREE.NormalBlending;
  const u=material.uniforms;
  u.emitterSeed.value=p.seed ?? particleSeed(id);
  u.tint.value.set(p.color);
  u.endTint.value.set(p.endColor ?? p.color);
  u.sizes.value.set(p.size,p.endSize ?? p.size,p.brightness ?? 1);
  u.motion.value.set(p.speed,p.gravity,p.spread,p.lifetime);
  u.dynamics.value.set(p.drag ?? 0,p.vortex ?? 0,p.turbulence ?? 0,p.opacity ?? 1);
  if(p.wind) u.wind.value.fromArray(p.wind);
  else u.wind.value.set(0,0,0);
  // Reflections can leave the original emitter's analytic bound.
  points.frustumCulled=!count;
  if(count) {
    const surfaces=new ParticleSurfaces(p.collisions!,kinds);
    u.contacts={value:surfaces.matrices};
    return surfaces;
  }
  delete u.contacts;
  return undefined;
}

interface Emitter {
  id:string;
  points:Cloud;
  surfaces?:ParticleSurfaces;
  settings:ParticleSettings;
  enabled:boolean;
  start:number;
}

export class ParticleSystem {
  private entries=new Map<string,Emitter>();
  private clouds:Emitter[]=[];
  private visiblePoints=0;
  constructor(private scene:THREE.Scene) {}

  sync(nodes:GameNode[]) {
    const keep=new Set<string>();
    let count=0;
    for(const node of nodes) if(node.particles) {
      validateParticles(node.particles);
      count+=node.particles.count;
      if(count>maxParticlesPerScene) throw new Error('Use at most '+maxParticlesPerScene+' particles per scene.');
      keep.add(node.id);
    }
    const kinds=validateParticleLinks(nodes);
    for (const [id,{points}] of this.entries) if(!keep.has(id)) {
      this.scene.remove(points);
      points.geometry.dispose();
      points.material.dispose();
      this.entries.delete(id);
    }
    for (const {id,particles:settings} of nodes) if(settings) {
      const entry=this.entries.get(id);
      if(!entry) {
        const points=cloud(settings,id);
        const surfaces=configure(points,settings,id,kinds);
        this.scene.add(points);
        this.entries.set(id,{id,settings,points,surfaces,start:0,enabled:!settings.disabled});
      } else if(entry.settings!==settings) {
        entry.surfaces=configure(entry.points,settings,id,kinds);
        entry.settings=settings;
        entry.start=0;
        entry.enabled=!settings.disabled;
      } else if(entry.surfaces) {
        // A linked box can change into a sphere without editing the source.
        entry.surfaces=configure(entry.points,settings,id,kinds);
      }
    }
    this.clouds=Array.from(this.entries.values());
    this.visiblePoints=0;
  }
  /** Enabled, visible, unexpired draws at the last update, before GPU clipping. */
  get liveCount(){return this.visiblePoints;}
  get active(){return this.entries.size>0;}
  reset() {
    for(const entry of this.clouds) {
      entry.start=0;
      entry.enabled=!entry.settings.disabled;
    }
  }
  enable(id:string,enabled:boolean,restart?:number){
    const entry=this.entries.get(id);
    if (!entry) return false;
    entry.enabled=enabled;
    if(restart!==undefined) entry.start=restart;
    return true;
  }
  update(seconds:number,objects:Map<string,THREE.Object3D>){
    let count=0;
    for(let i=0;i<this.clouds.length;i++) {
      const {id,points,settings,surfaces,start,enabled}=this.clouds[i];
      const source=objects.get(id);
      const time=Math.max(0,seconds-start);
      points.visible=enabled && !!source?.visible && settings.opacity!==0 && settings.brightness!==0 &&
        (!settings.burst || time<settings.lifetime);
      if(!source || !points.visible) continue;
      count+=settings.count;
      points.position.copy(source.position);
      points.quaternion.copy(source.quaternion);
      surfaces?.update(source,objects);
      points.material.uniforms.clock.value=time;
    }
    this.visiblePoints=count;
  }
}
