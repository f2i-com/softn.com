import type { GameNode, Vec3 } from './project';
import type { JointSettings } from './physics';

/** Eleven editable bodies, ten joints. The chest owns the base ID, leaving
 * it available for a harness joint. Layer 2 excludes self collisions.
 * Use at least nine joint iterations for long chains in a stunt scene. */
export function createRagdoll(id = 'dummy', feet: Vec3 = [0,0,0], scale = 1): GameNode[] {
  if (!/^[\w-]{1,67}$/.test(id) || !Number.isFinite(scale) || scale < .1 || scale > 100 ||
      !Array.isArray(feet) || feet.length !== 3 || !Array.from(feet).every(n => Number.isFinite(n) && Math.abs(n) <= 9700)) {
    throw new Error('Choose a short ragdoll ID, a world position and scale from 0.1 to 100.');
  }
  const nodes: GameNode[] = [];
  const scaled = (v: Vec3): Vec3 => [scale * v[0], scale * v[1], scale * v[2]];
  const world = (v: Vec3): Vec3 => [feet[0] + scale * v[0], feet[1] + scale * v[1], feet[2] + scale * v[2]];
  function part(suffix: string, name: string, position: Vec3, size: Vec3, mass: number, color: string,
    target?: GameNode, anchor?: Vec3, constraint?: JointSettings) {
    const p = world(position);
    let joint: JointSettings | undefined;
    if (target && anchor && constraint) {
      const point = world(anchor);
      const offset = (v: Vec3): Vec3 => [point[0] - v[0], point[1] - v[1], point[2] - v[2]];
      joint = { ...constraint, target: target.id, anchor: offset(p), targetAnchor: offset(target.position) };
    }
    const kind = suffix === '-head' ? 'sphere' : target && suffix !== '-hips' ? 'cylinder' : 'box';
    const node: GameNode = { id: id + suffix, name, kind, position: p, scale: scaled(size), rotation: [0,0,0],
      role: 'scenery', roughness: .4, metalness: .18, color,
      body: { type: 'dynamic', shape: kind === 'cylinder' ? 'capsule' : kind,
        layer: 2, mask: 253, mass, angularDamping: .95, friction: .6, joint } };
    nodes.push(node);
    return node;
  }
  const cone = (swingLimit: number, twist: number): JointSettings =>
    ({ type: 'cone', axis: [0,1,0], swingLimit, limits: [-twist,twist] });
  const hinge = (min: number, max: number): JointSettings =>
    ({ type: 'hinge', axis: [1,0,0], limits: [min,max] });
  const shell = '#ff922e', dark = '#29324b', trim = '#fff1cf';
  const chest = part('', 'Chest', [0,1.59,0], [.64,.58,.34], 4, shell);
  part('-head', 'Helmet', [0,2.12,0], [.48,.48,.48], 1.3, trim, chest, [0,1.88,0], cone(36,50));
  const hips = part('-hips', 'Pelvis', [0,1.15,0], [.55,.29,.32], 2.8, dark, chest, [0,1.30,0], cone(32,35));
  for (const sign of [-1,1]) {
    const side = sign === -1 ? 'Left' : 'Right', key = '-' + side.toLowerCase();
    const x = .46 * sign, leg = .16 * sign;
    const arm = part(key + '-arm', side + ' upper arm', [x,1.57,0], [.24,.42,.24], 1, dark,
      chest, [.36 * sign,1.77,0], cone(105,70));
    part(key + '-hand', side + ' forearm', [x,1.14,0], [.22,.43,.22], .8, shell,
      arm, [x,1.36,0], hinge(-135,5));
    const thigh = part(key + '-thigh', side + ' thigh', [leg,.755,0], [.27,.49,.27], 1.7, shell,
      hips, [leg,1,0], cone(65,35));
    part(key + '-shin', side + ' shin', [leg,.25,0], [.25,.5,.25], 1.25, dark,
      thigh, [leg,.505,0], hinge(-5,135));
  }
  return nodes;
}
