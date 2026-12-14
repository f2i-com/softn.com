import * as THREE from 'three';
import type { GameNode, Vec3 } from './project';

export const maxParticleColliders=4;
export const particleResponses=['bounce','stick','kill'] as const;
export type ParticleCollision=(
  /** Plane equation dot(normalized normal, world position) = height. The positive side is free. */
  {type:'plane';normal?:Vec3;height?:number} |
  /** Current transform of a scene box or sphere, including nonuniform scale. */
  {type:'object';target:string}
) & {
  response?:typeof particleResponses[number];
  /** Fraction of incoming normal speed retained. Default .55. */
  bounce?:number;
  /** Fraction of tangential speed removed on impact. Default .1. */
  friction?:number;
};

export function validateParticleCollisions(list:ParticleCollision[]) {
  if(!Array.isArray(list) || list.length>maxParticleColliders)
    throw new Error('Use at most four particle collision surfaces.');
  const unit=(v?:number)=>v===undefined || (Number.isFinite(v) && v>=0 && v<=1);
  const targets=new Set<string>();
  for(const c of list) {
    if(!c || !unit(c.bounce) || !unit(c.friction) ||
      (c.response!==undefined && !particleResponses.includes(c.response)))
      throw new Error('Check the particle collision response.');
    if(c.type==='object') {
      if(typeof c.target!=='string' || !/^[\w-]{1,80}$/.test(c.target) || targets.has(c.target))
        throw new Error('Choose a distinct object for each particle collision.');
      targets.add(c.target);
    } else if(c.type==='plane') {
      const n=c.normal;
      if((c.height!==undefined && (!Number.isFinite(c.height) || Math.abs(c.height)>10000)) ||
        (n!==undefined && (!Array.isArray(n) || n.length!==3 || ![0,1,2].every(i=>Number.isFinite(n[i]) &&
          Math.abs(n[i])<=10000) || Math.hypot(...n)<1e-6)))
        throw new Error('Choose a valid particle plane height and a nonzero normal.');
    } else throw new Error('Unknown particle collision surface.');
  }
}

/** Returns the linked shapes so the runtime does not need to inspect meshes each frame. */
export function validateParticleLinks(nodes:GameNode[]) {
  let shapes:Map<string,GameNode['kind']>|undefined;
  for(const n of nodes) if(n.particles?.collisions) {
    for(const c of n.particles.collisions) if(c.type==='object') {
      shapes ??= new Map(nodes.map(node=>[node.id,node.kind]));
      const kind=shapes.get(c.target);
      if(c.target===n.id || (kind!=='box' && kind!=='sphere'))
        throw new Error('Particle collisions need a different box or sphere in the scene.');
    }
  }
  return shapes;
}

const unitScale=new THREE.Vector3(1,1,1);

/** A rigid emitter frame and one packed transform per surface. The upper
 * 3x4 maps emitter-local points to unit primitive coordinates. The spare
 * fourth row holds shape, response, restitution and friction. This lets
 * the ZIPP renderer diff one small uniform even for moving surfaces. */
export class ParticleSurfaces {
  readonly matrices:THREE.Matrix4[];
  private readonly emitter=new THREE.Matrix4();
  private readonly inverseRotation=new THREE.Quaternion();
  private readonly axis=new THREE.Vector3();
  private readonly shapes:number[];
  constructor(private readonly contacts:ParticleCollision[],kinds?:Map<string,GameNode['kind']>) {
    this.matrices=contacts.map(()=>new THREE.Matrix4());
    this.shapes=contacts.map(c=>c.type==='plane' ? 1 : kinds?.get(c.target)==='box' ? 2 : 3);
  }

  update(source:THREE.Object3D,objects:Map<string,THREE.Object3D>) {
    this.emitter.compose(source.position,source.quaternion,unitScale);
    this.inverseRotation.copy(source.quaternion).invert();
    for(let i=0;i<this.contacts.length;i++) {
      const c=this.contacts[i],frame=this.matrices[i];
      const e=frame.elements;
      if(c.type==='object') {
        const target=objects.get(c.target);
        if(!target || Math.abs(target.scale.x*target.scale.y*target.scale.z)<1e-12) {
          e[3]=0;
          continue;
        }
        frame.compose(target.position,target.quaternion,target.scale).invert().multiply(this.emitter);
      } else {
        const n=this.axis;
        if(c.normal) n.fromArray(c.normal).normalize();
        else n.set(0,1,0);
        const distance=n.dot(source.position)-(c.height ?? 0);
        n.applyQuaternion(this.inverseRotation);
        frame.set(n.x,n.y,n.z,distance,0,0,0,0,0,0,0,0,0,0,0,0);
      }
      e[3]=this.shapes[i];
      e[7]=particleResponses.indexOf(c.response ?? 'bounce');
      e[11]=c.bounce ?? .55;
      e[15]=c.friction ?? .1;
    }
  }
}
