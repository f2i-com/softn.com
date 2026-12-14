import { Bone, Euler, Matrix4, Quaternion, SkinnedMesh, Vector3 } from 'three';
import { disposeModel, parseModel } from './model';
import { solveConstraints } from './pose';
import { rigOrder, type Weights } from './rig';
import type { GameNode, Vec3 } from './project';

/** Rest vertices in model space, with bone indices in playback order. */
export interface RagdollSkin {
  vertices: Vec3[];
  weights: Weights[];
}

export function authored(node: GameNode, scaled = false) {
  const [x,y,z] = node.rotation.map(angle => angle * Math.PI / 180);
  return new Matrix4().compose(new Vector3(...node.position),
    new Quaternion().setFromEuler(new Euler(x,y,z)), scaled ? new Vector3(...node.scale) : new Vector3(1,1,1));
}

export function restFrames(owner: GameNode) {
  if (!owner.model?.joints?.length) throw new Error('Bind a skeleton before adding a skinned ragdoll.');
  const capture: Matrix4[] = [];
  const pose = solveConstraints(owner.model,[],[],0,authored(owner,true),undefined,{ capture });
  return { ...pose, frames:capture };
}

export function editableSkin(owner: GameNode): RagdollSkin | undefined {
  const rig = owner.rig;
  if (!rig) return;
  // The rig stores weights in authoring order. glTF and constraints use
  // traversal order, which changes when bones are reparented.
  const order = rigOrder(rig), playback = rig.bones.map((_,i) => order.indexOf(i));
  return { vertices:rig.mesh.vertices, weights:rig.weights.map(row => row.map(([i,w]) => [playback[i],w])) };
}

const maxSamples = 32768;

/** Resolve a glTF or GLB imported by Studio for a one-time fit. Uses the
 * same loader and embedded-resource policy as model import. No mesh data
 * needs to be retained in the project or decoded in the game worker. */
export async function readRagdollSkin(owner: GameNode): Promise<RagdollSkin | undefined> {
  if (owner.rig) return editableSkin(owner);
  if (!owner.model?.joints?.length || !owner.model.source) return;
  const { scene } = await parseModel(owner.model.source);
  try {
    const ids = new Map<Bone,number>(), meshes: SkinnedMesh[] = [];
    let count = 0;
    scene.updateMatrixWorld(true);
    scene.traverse(o => {
      if (o instanceof Bone) ids.set(o,ids.size);
      if (o instanceof SkinnedMesh && o.geometry.attributes.skinIndex && o.geometry.attributes.skinWeight) {
        meshes.push(o);
        count += o.geometry.attributes.position.count;
      }
    });
    if (ids.size !== owner.model.bones.length || !count) return;
    const vertices: Vec3[] = [], weights: Weights[] = [];
    // Bound work across the whole model, including multi-material meshes.
    const stride = Math.max(1, Math.ceil(count / maxSamples));
    let skip = 0;
    const point = new Vector3();
    for (const mesh of meshes) {
      const { position,skinIndex,skinWeight } = mesh.geometry.attributes;
      const indices = mesh.skeleton.bones.map(bone => ids.get(bone));
      let i = skip;
      for (; i < position.count; i += stride) {
        const row: Weights = [];
        for (let k=0; k<Math.min(4,skinIndex.itemSize,skinWeight.itemSize); k++) {
          const bone = indices[skinIndex.getComponent(i,k)], weight = skinWeight.getComponent(i,k);
          if (bone !== undefined && weight > 0 && weight <= 1) row.push([bone,weight]);
        }
        if (!row.length) continue;
        mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld);
        if (Number.isFinite(point.lengthSq())) {
          vertices.push(point.toArray());
          weights.push(row);
        }
      }
      skip = i - position.count;
    }
    return vertices.length ? { vertices,weights } : undefined;
  } finally { disposeModel(scene); }
}

export interface WeightedPoint { point: Vector3; weight: number }

export function skinClouds(owner: GameNode, skin?: RagdollSkin) {
  const clouds: WeightedPoint[][] = owner.model!.bones.map(() => []);
  if (!skin) return clouds;
  if (!Array.isArray(skin.vertices) || skin.vertices.length > maxSamples || !Array.isArray(skin.weights) ||
      skin.vertices.length !== skin.weights.length) throw new Error('Check ragdoll skin vertices and weights.');
  const matrix = authored(owner,true);
  for (let i=0; i<skin.vertices.length; i++) {
    const vertex = skin.vertices[i], row = skin.weights[i];
    if (!Array.isArray(vertex) || vertex.length !== 3 || !Array.from(vertex).every(Number.isFinite) ||
        !Array.isArray(row) || row.length > 4) throw new Error('Invalid ragdoll vertex.');
    const point = new Vector3(...vertex).applyMatrix4(matrix);
    for (const pair of row) {
      if (!Array.isArray(pair) || pair.length !== 2 || !Number.isInteger(pair[0]) || !clouds[pair[0]] ||
          !Number.isFinite(pair[1]) || pair[1] < 0 || pair[1] > 1) throw new Error('Invalid ragdoll vertex influence.');
      // Tiny weights from automatic skinning should not turn fingers or
      // accessories into large hulls. Favor the strongest assignments.
      if (pair[1] >= .2) clouds[pair[0]].push({ point,weight:pair[1] ** 2 });
    }
  }
  return clouds;
}

const up = new Vector3(0,1,0);
const clamp = (x:number,min:number,max:number) => Math.max(min,Math.min(max,x));

function quantile(cloud: WeightedPoint[], metric: (point: Vector3) => number, fraction: number) {
  const values = cloud.map(({ point,weight }) => ({ value:metric(point),weight })).sort((a,b) => a.value-b.value);
  let mass = values.reduce((sum,v) => sum + v.weight,0) * fraction;
  for (const v of values) {
    mass -= v.weight;
    if (mass <= 0) return v.value;
  }
  return values[values.length-1].value;
}

export function anatomy(name:string) {
  const key = name.toLowerCase().replace(/[^a-z]/g,'');
  if (/forearm|lowerarm|elbow/.test(key)) return 'elbow';
  if (/lowerleg|shin|calf|knee/.test(key)) return 'knee';
  if (/neck|head|helmet|skull/.test(key)) return 'head';
  if (/spine|hip|pelvis|chest|torso|waist|ribcage|jacket/.test(key)) return 'torso';
  if (/hand|palm|paw|foot|feet|boot|wrist|ankle/.test(key)) return 'extremity';
  if (/upperarm|shoulder|arm/.test(key)) return 'arm';
  if (/ear|sensor|tail|finger|thumb|toe/.test(key)) return 'tip';
  return 'limb';
}

export interface Segment {
  bone: number;
  direction: Vector3;
  center: Vector3;
  rotation: Quaternion;
  length: number;
  scale: Vec3;
  shape: 'box' | 'sphere' | 'capsule';
  samples: number;
  region: ReturnType<typeof anatomy>;
}

/** Fit in the bone frame. The long axis stays aligned with the skeleton.
 * Resolve roll by the weighted principal axis of the transverse section. */
export function segment(bone: number,name: string,head: Vector3,tail: Vector3,cloud: WeightedPoint[],
    size: number, ownerX: Vector3): Segment | undefined {
  const direction = tail.clone().sub(head);
  if (direction.length() < .01 && cloud.length >= 4) {
    const center = new Vector3();
    let total = 0;
    for (const v of cloud) { center.addScaledVector(v.point,v.weight); total += v.weight; }
    direction.copy(center.divideScalar(total)).sub(head).multiplyScalar(2);
  }
  const length = direction.length();
  if (!Number.isFinite(length) || length < .01 || length > 100) return;
  direction.normalize();
  const region = anatomy(name);
  const rotation = new Quaternion().setFromUnitVectors(up,direction);
  const center = head.clone().addScaledVector(direction,.5*length);
  const diameter = clamp(length*.46*size,.01,100);
  const result: Segment = { bone,direction,center,rotation,length,scale:[diameter,clamp(length*size,.01,100),diameter],
    shape:'capsule',samples:0,region };
  if (cloud.length < 4) return result;

  const frameX = ownerX.clone().projectOnPlane(direction);
  if (frameX.lengthSq() < 1e-8) frameX.set(1,0,0).applyQuaternion(rotation);
  frameX.normalize();
  const frameZ = frameX.clone().cross(direction);
  const local = cloud.map(({ point,weight }) => {
    const p = point.clone().sub(head);
    return { point:new Vector3(p.dot(frameX),p.dot(direction),p.dot(frameZ)),weight };
  });
  const mid = new Vector3(...([0,1,2] as const).map(i => quantile(local,p => p.getComponent(i),.5)));
  const median = quantile(local,p => p.distanceTo(mid),.5);
  const cutoff = Math.max(median * 3,length * 1.75);
  const kept = local.filter(v => v.point.distanceTo(mid) <= cutoff);
  if (kept.length < 4) return result;
  const mean = new Vector3();
  let total = 0;
  for (const v of kept) { mean.addScaledVector(v.point,v.weight); total += v.weight; }
  mean.divideScalar(total);
  let xx = 0, zz = 0, xz = 0;
  for (const { point,weight } of kept) {
    const x = point.x - mean.x, z = point.z - mean.z;
    xx += weight*x*x;
    zz += weight*z*z;
    xz += weight*x*z;
  }
  // Near-circular sections have no stable principal direction.
  const roll = Math.hypot(xx-zz,2*xz) < .08*(xx+zz) ? 0 : .5*Math.atan2(2*xz,xx-zz);
  const c = Math.cos(roll), s = Math.sin(roll);
  const xAxis = frameX.clone().multiplyScalar(c).addScaledVector(frameZ,s);
  const zAxis = xAxis.clone().cross(direction);
  for (const { point:p } of kept) p.set(c*p.x+s*p.z,p.y,c*p.z-s*p.x);
  const dimensions = new Vector3(), offset = new Vector3();
  for (let i=0;i<3;i++) {
    const get = (p:Vector3) => p.getComponent(i);
    const low = quantile(kept,get,.025), high = quantile(kept,get,.975);
    dimensions.setComponent(i,high-low);
    offset.setComponent(i,(high+low)*.5);
  }
  // A single painted ring cannot determine the axial extent of a limb.
  if (dimensions.y < length*.23) { dimensions.y = length; offset.y = length*.5; }
  if (dimensions.x < 1e-5 || dimensions.z < 1e-5 || dimensions.length() > 180) return result;
  const { x,y,z } = dimensions;
  let shape: Segment['shape'];
  if (region === 'head' && Math.max(x,y,z) < 1.85*Math.min(x,y,z)) shape = 'sphere';
  else if (region === 'torso' || region === 'extremity' || x > z*1.65 || z > x*1.65) shape = 'box';
  else if (Math.min(x,y,z) > .78*Math.max(x,y,z)) shape = 'sphere';
  else if (y < Math.max(x,z)) shape = 'box';
  else shape = 'capsule';
  const measure = (v:number) => clamp(v * size,.01,100);
  let scale: Vec3;
  if (shape === 'sphere') {
    const d = measure(2*quantile(kept,p => p.distanceTo(offset),.78));
    scale = [d,d,d];
  } else if (shape === 'capsule') {
    const d = Math.min(measure(y),measure(2*quantile(kept,p => Math.hypot(p.x-offset.x,p.z-offset.z),.9)));
    scale = [d,measure(y),d];
  } else scale = [measure(x),measure(y),measure(z)];
  center.copy(head).addScaledVector(xAxis,offset.x).addScaledVector(direction,offset.y).addScaledVector(zAxis,offset.z);
  rotation.setFromRotationMatrix(new Matrix4().makeBasis(xAxis,direction,zAxis));
  return { ...result,shape,scale,samples:kept.length };
}
