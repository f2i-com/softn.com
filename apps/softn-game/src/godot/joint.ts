import { Box3, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { colliderCenter, validateBody, type GameNode, type JointSettings } from '@softn/game';
import { numeric, unquote, type Entry, type Props, type Warn } from './text';

// Resolve scene-local NodePaths after nested scenes have been expanded. A
// missing endpoint is a world anchor only when no path was supplied for it.
function endpoint(path: string, value: Props[string], bodies: Map<string, GameNode[]>) {
  if (!value || value === 'NodePath("")') return;
  const match = typeof value === 'string' && /^NodePath\(("[^"]*")\)$/.exec(value);
  if (!match) throw new Error('unsupported NodePath');
  const parts = path.split('/').filter(Boolean);
  for (const part of unquote(match[1]).split('/')) {
    if (part === '..') {
      if (!parts.length) throw new Error('path above scene root');
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  const objects = bodies.get(parts.join('/'));
  if (objects?.length !== 1 || !objects[0].body) throw new Error('missing or compound endpoint');
  return objects[0];
}

function inverseRotation(node: GameNode) {
  const [x,y,z] = node.rotation.map(MathUtils.degToRad);
  return new Quaternion().setFromEuler(new Euler(x,y,z)).invert();
}

// The SDK measures offsets in world units along local axes around the
// collider's bounds center. Mesh vertices may be offset from the origin.
function anchor(point: Vector3, node?: GameNode) {
  if (!node) return point.toArray();
  const offset = new Vector3();
  if (node.model?.center) offset.fromArray(node.model.center);
  if (node.mesh) {
    const bounds = new Box3();
    for (const v of node.mesh.vertices) bounds.expandByPoint(offset.fromArray(v));
    bounds.getCenter(offset);
  }
  offset.multiply(new Vector3(...node.scale));
  if (node.body?.colliders) {
    offset.set(0,0,0);
    if (node.body.type === 'dynamic' || node.role === 'player') offset.fromArray(colliderCenter(node.body.colliders));
  }
  return point.clone().sub(new Vector3(...node.position)).applyQuaternion(inverseRotation(node)).sub(offset).toArray();
}

export function attachJoint(path: string, { props: p, type, name }: Entry, world: Matrix4,
  bodies: Map<string, GameNode[]>, warn: Warn) {
  try {
    const a = endpoint(path, p.node_a, bodies), b = endpoint(path, p.node_b, bodies);
    const first = a?.body?.type === 'dynamic' && !a.body.joint;
    const owner = first ? a : b, target = first ? b : a;
    if (!owner?.body || owner.body.type !== 'dynamic' || owner.body.joint || target === owner) {
      throw new Error('requires a free dynamic body');
    }
    const point = new Vector3().setFromMatrixPosition(world);
    const joint: JointSettings = {
      type: type.startsWith('Hinge') ? 'hinge' : type.startsWith('Slider') ? 'slider' : 'pivot', target: target?.id,
      anchor: anchor(point, owner), targetAnchor: anchor(point, target),
      collide: p.exclude_nodes_from_collision === 'false' || p.collision_exclusion === 'false',
    };
    if (joint.type === 'slider') {
      // Godot measures local X travel of B relative to A. With a single
      // endpoint it treats that body as A, whichever property was filled.
      const axis = new Vector3(first || !target ? -1 : 1, 0, 0);
      joint.axis = axis.transformDirection(world).applyQuaternion(inverseRotation(owner)).toArray();
      const lo = numeric(p['linear_limit/lower_distance'], -1), hi = numeric(p['linear_limit/upper_distance'], 1);
      if (lo <= hi) {
        joint.limits = [MathUtils.clamp(lo, -10000, 10000), MathUtils.clamp(hi, -10000, 10000)];
        if (lo < -10000 || hi > 10000) warn('Slider stops were clamped to the Game Studio travel range.');
      }
      if (numeric(p['angular_limit/lower_angle']) || numeric(p['angular_limit/upper_angle'])) {
        warn('Game Studio sliders lock rotation. Angular slider limits were skipped.');
      }
      if (Object.keys(p).some(key => /^(linear|angular)_(limit|motion|ortho)\/(softness|restitution|damping)$/.test(key))) {
        warn('Custom slider softness, restitution and damping were replaced by Game Studio defaults.');
      }
    }
    if (joint.type === 'hinge') {
      if (owner.body.lockRotation) throw new Error('rotation is locked');
      const axis = new Vector3(0,0,first ? 1 : -1).transformDirection(world).applyQuaternion(inverseRotation(owner));
      joint.axis = axis.toArray();
      if (p['angular_limit/enable'] === 'true') {
        joint.limits = [MathUtils.radToDeg(numeric(p['angular_limit/lower'], -Math.PI/2)),
          MathUtils.radToDeg(numeric(p['angular_limit/upper'], Math.PI/2))];
        joint.limits = joint.limits.map(v => MathUtils.clamp(v, -180, 180)) as [number, number];
      }
      if (p['motor/enable'] === 'true') {
        joint.motorSpeed = MathUtils.clamp(numeric(p['motor/target_velocity'], 1), -50, 50);
        joint.maxTorque = MathUtils.clamp(numeric(p['motor/max_impulse'], 1) * 120, 0, 10000);
        warn('Hinge motor torque uses the Game Studio tick rate. Check travel direction, speed and limits in Play.');
      }
    }
    validateBody({ ...owner.body, joint });
    owner.body.joint = joint;
  } catch (error) { warn(name + ' joint skipped. ' + (error as Error).message); }
}
