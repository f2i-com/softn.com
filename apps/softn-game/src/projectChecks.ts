import { createGameCamera, frameCamera, openingCamera, primitives, type GameNode, type GameProject, type GraphNode, type PolygonMesh, type Primitive } from '@softn/game';
import * as THREE from 'three';

export interface PlayProblem {
  id: 'player' | 'reach' | 'view' | 'gaps';
  text: string;
  /** The objects it is about. */
  nodes: GameNode[];
  /** The play area that takes them in. */
  radius?: number;
}
/** How near the player has to come to pick something up. */
const reach = .6;
const away = ({ position: [x, , z] }: GameNode) => Math.hypot(x, z);
const listed = (nodes: GameNode[]) => nodes.length > 3 ? nodes.slice(0, 2).map(n => n.name).join(', ') + ' and ' + (nodes.length - 2) + ' more' :
  nodes.map(n => n.name).join(nodes.length === 2 ? ' and ' : ', ');

/** The height of the ground that bodies land on although nothing is drawn there. Undefined without one. */
export function flatGroundHeight({ physics, landscape, nodes }: GameProject) {
  if (landscape || physics?.floor === null || !physics && !nodes.some(n => !n.hidden && (n.body || n.terrain || n.softBody))) return;
  const height = physics?.floor ?? 0;
  // Terrain takes its place, and a valley in it may lie lower.
  return nodes.some(({ terrain, hidden, position, scale }) => terrain && !hidden &&
    position[1] + scale[1] * terrain.heights.reduce((a, b) => Math.min(a, b)) < height) ? undefined : height;
}

const unit = new THREE.Box3(new THREE.Vector3(-.5, -.5, -.5), new THREE.Vector3(.5, .5, .5));
const shapes = new WeakMap<PolygonMesh, THREE.Box3>();
/** The box around a primitive or a mesh. Models are scenery to walk past, not to walk on. */
function boxOf({ kind, mesh, position, rotation, scale }: GameNode) {
  let shape = mesh ? shapes.get(mesh) : primitives.includes(kind as Primitive) ? unit : undefined;
  if (mesh && !shape) shapes.set(mesh, shape = new THREE.Box3().setFromArray(mesh.vertices.flat()));
  if (!shape) return;
  const [x, y, z] = rotation.map(THREE.MathUtils.degToRad);
  return shape.clone().applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)), new THREE.Vector3(...scale)));
}
type Side = 'x' | 'z';
/** How far apart two boxes are along one axis, and the middle of what lies between. */
function between({ min, max }: THREE.Box3, other: THREE.Box3, side: Side) {
  const [low, high] = [Math.max(min[side], other.min[side]), Math.min(max[side], other.max[side])];
  return { apart: Math.max(0, low - high), middle: (low + high) / 2 };
}

/** Two platforms with nothing drawn between them, where the player does not fall and nobody sees why. */
function bridgedGap(project: GameProject, shown: GameNode[], player: GameNode) {
  if (project.landscape || project.streaming || project.physics?.floor === null || shown.some(n => n.terrain || n.kind === 'island')) return;
  const boxes = shown.flatMap(node => {
    const box = node === player || node.role === 'pickup' ? undefined : boxOf(node);
    return box ? [{ node, box }] : [];
  });
  const platforms = boxes.filter(({ node: { role, body }, box: { min, max } }) =>
    (body ? body.type !== 'dynamic' && !body.sensor && !body.fluid : role === 'solid') && Math.min(max.x - min.x, max.z - min.z) >= .8);
  const [x, y, z] = player.position, ground = flatGroundHeight(project);
  // The player has to start on one of them. Elsewhere the flat ground is where it is meant to walk.
  const start = platforms.find(({ box: { min, max } }) => x > min.x && x < max.x && z > min.z && z < max.z && y > max.y - .1 && y < max.y + 1.5);
  if (!start || ground !== undefined && start.box.max.y < ground - .05) return;
  const next = platforms.find(({ node, box }) => {
    if (node === start.node || Math.abs(box.max.y - start.box.max.y) > 4) return false;
    const across = between(start.box, box, 'x'), along = between(start.box, box, 'z'), apart = Math.hypot(across.apart, along.apart);
    return apart > .4 && apart < 8 && !boxes.some(({ box: { min, max } }) => min.y < start.box.max.y &&
      across.middle >= min.x && across.middle <= max.x && along.middle >= min.z && along.middle <= max.z);
  });
  return next && [start.node, next.node];
}

/** Something in the project can bring it nearer. */
function moves({ graph, motion, motionLayers = [] }: GameProject, { id, body, navigation }: GameNode) {
  return !!body?.velocity?.some(v => v !== 0) || navigation?.type === 'agent' ||
    !!graph?.nodes.some(n => (n.kind === 'move' || n.kind === 'impulse') && n.target === id) ||
    [motion, ...motionLayers.map(l => l.graph)].some(g => g?.clips.some(clip => clip.tracks.some(t => t.node === id)));
}

/** What the player has to come to and cannot, for the play area ends before it. */
function outOfReach(project: GameProject) {
  const rules = project.graph?.nodes ?? [];
  return project.nodes.filter(node => {
    const { id, role, hidden, interaction } = node;
    if (role === 'player') return false;
    // A hidden object can mark a place too, and Logic can show one before it is used.
    const from = rules.flatMap(n => n.kind === 'enter' && n.target === id ? [n.radius] : []);
    if (interaction && (!hidden || rules.some(n => n.kind === 'interact' && n.target === id))) from.push(interaction.radius);
    if (role === 'pickup' && !hidden) from.push(reach);
    return from.length > 0 && away(node) > project.radius + Math.min(...from) && !moves(project, node);
  });
}

const aboutPlayer: GraphNode['kind'][] = ['collect', 'enter', 'interact', 'fall', 'jump', 'speed'];
const needsPlayer = ({ camera, graph }: GameProject) => !!camera?.follow ||
  !!graph?.nodes.some(node => aboutPlayer.includes(node.kind) || 'target' in node && node.target === '$player');

/**
 * What makes a game hard to play as it is, for the author to know and not to obey.
 * Nothing here reads the script further than whether it moves things itself.
 */
export function playProblems(project: GameProject): PlayProblem[] {
  const problems: PlayProblem[] = [], shown = project.nodes.filter(n => !n.hidden), { code = '' } = project;
  const player = shown.find(n => n.role === 'player');
  const pickups = shown.filter(n => n.role === 'pickup');
  const drawsItself = /\b(?:scene|camera|objects|manualPlayer)\b/.test(code);
  if (!player && pickups.length) {
    problems.push({ id: 'player', nodes: pickups, text: 'Nobody can pick up ' + listed(pickups) + '. Give an object the Player role.' });
  } else if (!player && shown.length && !drawsItself && (needsPlayer(project) ||
      // Logic, motion or a button of the Display can be the whole game.
      !project.graph?.nodes.length && !project.motion && !project.hud?.items.some(item => item.kind === 'button'))) {
    problems.push({ id: 'player', nodes: [], text: 'No object has the Player role, so there is nobody to steer.' });
  }
  const gap = player && !project.flat && !drawsItself && bridgedGap(project, shown, player);
  if (gap) {
    problems.push({ id: 'gaps', nodes: gap, text: 'The player cannot fall between ' + listed(gap) + '. The ground there is a flat plane.' });
  }
  // A script that sets places can bring them within reach.
  if (player && !project.flat && !/\bposition\b|\bmanualPlayer\b/.test(code)) {
    const far = outOfReach(project);
    if (far.length) {
      const radius = Math.max(...far.map(away)) + .5;
      problems.push({ id: 'reach', nodes: far, radius: radius <= 500 ? Math.ceil(radius * 2) / 2 : undefined,
        text: listed(far) + (far.length === 1 ? ' is' : ' are') + ' outside the play area, where the player cannot go.' });
    }
  }
  // Without anything to stand on, the player of a game seen from the side falls out of the picture at once.
  if (player && project.flat?.view === 'side' && project.flat.gravity !== 0 && !drawsItself && !shown.some(n =>
      n.role === 'solid' || ['solid', 'platform'].includes(n.flat?.touch ?? '') || n.tiles && Object.values(n.tiles.key).some(k => k.touch === 'solid' || k.touch === 'platform'))) {
    problems.push({ id: 'gaps', nodes: [player], text: 'Nothing in this scene is solid, so ' + player.name + ' falls. Add a level or make an object solid.' });
  }
  if (!drawsItself && !project.landscape && !project.streaming) {
    const pose = openingCamera(project), camera = createGameCamera(pose);
    frameCamera(camera, 16 / 9, pose);
    camera.updateMatrixWorld();
    const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const ball = new THREE.Sphere();
    const seen = shown.some(node => {
      // Generous, for a warning must not be wrong.
      const size = node.model ? Math.hypot(...node.model.size) : node.kind === 'island' ? 12 : node.terrain ? node.terrain.size * 1.5 :
        node.mesh ? 2 * Math.max(1, ...node.mesh.vertices.map(v => Math.hypot(...v))) : 6;
      ball.set(new THREE.Vector3(...node.position), size * Math.max(...node.scale.map(Math.abs)));
      return view.intersectsSphere(ball);
    });
    if (!seen) {
      problems.push({ id: 'view', nodes: [], text: shown.length ? 'The game camera sees none of your objects. Move it, or reset it in the camera menu.' :
        'The scene is empty. Add an object to see something.' });
    }
  }
  return problems;
}
