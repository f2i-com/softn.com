import { Euler, Quaternion, Vector3, type Object3D } from 'three';
import type { CameraPose, GameNode, GameProject, Vec3 } from './project';
import { flatOpening } from './flat';
import { landscapeField } from './terrain-field';

export const followModes = ['behind', 'side', 'above', 'first-person'] as const;
export type FollowMode = typeof followModes[number];

/** Keep the game camera on the player. Without it the camera is the fixed pose. */
export interface CameraFollow {
  mode: FollowMode;
  /** World units from the player, measured along the ground. First person ignores it. */
  distance: number;
  /** World units above the player's origin. In first person this is the eye. */
  height: number;
  /** Seconds by which the camera trails the player. Zero holds it rigid. */
  smoothing: number;
  /** Side and above only. Degrees around the player, where 0 looks along -Z. */
  angle?: number;
  /** Move closer when a body or the ground is in between. Needs a physics scene. */
  avoidWalls?: boolean;
}

const fields = ['mode', 'distance', 'height', 'smoothing', 'angle', 'avoidWalls'];
const within = (n: unknown, min: number, max: number) => typeof n === 'number' && n >= min && n <= max;

export const followDefaults: Record<FollowMode, CameraFollow> = {
  // Low enough for the upper third of the picture to be sky.
  behind: { mode: 'behind', distance: 7, height: 2, smoothing: 0.15 },
  side: { mode: 'side', distance: 12, height: 2.5, smoothing: 0.15 },
  above: { mode: 'above', distance: 5, height: 14, smoothing: 0.15 },
  'first-person': { mode: 'first-person', distance: 0, height: 0.8, smoothing: 0.05 },
};

export function validFollow(value: unknown): value is CameraFollow {
  const f = value as CameraFollow;
  return !!f && typeof f === 'object' && Object.keys(f).every(key => fields.includes(key)) &&
    followModes.includes(f.mode) && within(f.distance, 0, 500) && within(f.height, -100, 500) &&
    within(f.smoothing, 0, 2) && (f.angle === undefined || within(f.angle, -360, 360)) &&
    (f.avoidWalls === undefined || typeof f.avoidWalls === 'boolean') &&
    (f.mode === 'first-person' || f.distance + Math.abs(f.height) >= 0.1);
}

export function validateFollow(camera: CameraPose) {
  if (camera.follow === undefined) return;
  if (!validFollow(camera.follow)) {
    throw new Error('Choose how the camera follows the player, with a distance and height up to 500 and smoothing up to 2 seconds.');
  }
  if (camera.follow.mode === 'first-person' && camera.orthoHeight !== undefined) {
    throw new Error('A first person camera needs the Perspective projection.');
  }
}

/** The camera looks past the origin, at the upper half of the model. */
function aimHeight(node: GameNode) {
  const scale = node.scale[1];
  const size = node.model?.size[1];
  const aim = size ? ((node.model!.center?.[1] ?? 0) + size / 4) * scale : (node.kind === 'fox' ? 0.6 : 0.3) * scale;
  return Math.min(20, Math.max(0, aim));
}

const front = new Vector3();
const spin = new Quaternion();
const euler = new Euler(0, 0, 0, 'YXZ');
/** The way a model faces on the ground. Its front is +Z, as in the movement code. */
function heading(rotation: Quaternion) {
  front.set(0, 0, 1).applyQuaternion(rotation);
  return Math.atan2(front.x, front.z);
}

/** Yaw is where the camera stands around the player, 0 at +Z. Away from it is yaw + PI. */
function placeEye(follow: CameraFollow, at: Vector3, yaw: number, lift: number, aim: number, eye: Vector3) {
  if (follow.mode === 'first-person') {
    eye.set(at.x, at.y + follow.height, at.z);
    return lift;
  }
  if (lift) {
    // Swing around the point the camera looks at.
    const far = Math.hypot(follow.distance, follow.height - aim);
    const climb = Math.atan2(follow.height - aim, follow.distance) - lift;
    eye.set(at.x + Math.sin(yaw) * Math.cos(climb) * far, at.y + aim + Math.sin(climb) * far, at.z + Math.cos(yaw) * Math.cos(climb) * far);
    return -climb;
  }
  eye.set(at.x + Math.sin(yaw) * follow.distance, at.y + follow.height, at.z + Math.cos(yaw) * follow.distance);
  return -Math.atan2(follow.height - aim, follow.distance);
}

const fixedYaw = (follow: CameraFollow) => (follow.angle ?? 0) * Math.PI / 180;
const turns = (follow: CameraFollow) => follow.mode === 'behind' || follow.mode === 'first-person';

/** The pose a game opens with. The editor shows it as the game camera. */
export function openingCamera(project: Pick<GameProject, 'camera' | 'nodes' | 'landscape' | 'flat'>): CameraPose | undefined {
  const { camera } = project, flat = flatOpening(project);
  if (camera && flat) {
    const { position: [, , far], target: [, , near] } = camera;
    return { ...camera, follow: undefined, position: [...flat, far], target: [...flat, near] };
  }
  const player = camera?.follow && project.nodes.find(n => n.role === 'player' && !n.hidden);
  if (!camera?.follow || !player) return camera;
  const { follow } = camera;
  const [x, y, z] = player.rotation.map(n => n * Math.PI / 180);
  const yaw = turns(follow) ? heading(spin.setFromEuler(new Euler(x, y, z))) - Math.PI : fixedYaw(follow);
  const eye = new Vector3();
  const at = new Vector3(...player.position), aim = aimHeight(player), { landscape } = project;
  let pitch = placeEye(follow, at, yaw, 0, aim, eye);
  if (landscape && follow.mode !== 'first-person') {
    const field = landscapeField(landscape);
    const lift = overLand((x, z) => field.height(x, z), eye, at);
    eye.y += lift;
    if (lift) pitch = lookingAt(eye, at, at.y + aim);
  }
  const target = new Vector3(0, 0, -Math.max(1, Math.hypot(follow.distance, follow.height)))
    .applyEuler(euler.set(pitch, yaw, 0)).add(eye);
  // Looking straight down leaves no up direction in the view, so say which way is away.
  const up: Vec3 | undefined = follow.distance ? undefined : follow.mode === 'above' ? [-Math.sin(yaw), 0, -Math.cos(yaw)] : undefined;
  return { ...camera, position: eye.toArray(), target: target.toArray(), up };
}

type View = { position: Vector3; quaternion: Quaternion };
type Ray = (from: Vec3, direction: Vec3, distance: number) => number | undefined;
/** The height of the land at a place. */
export type Land = (x: number, z: number) => number;

/** How much higher the eye has to be to stay out of the land and to see the player's knees
 * over the hill in between. Three looks are enough for what land does within a few units. */
function overLand(land: Land, eye: Vector3, player: Vector3) {
  const knees = player.y + 0.3;
  let up = Math.max(eye.y, land(eye.x, eye.z) + 0.8);
  for (const part of [0.25, 0.5, 0.75]) {
    const at = land(player.x + (eye.x - player.x) * part, player.z + (eye.z - player.z) * part);
    up = Math.max(up, knees + (at + 0.1 - knees) / part);
  }
  return up - eye.y;
}
const lookingAt = (eye: Vector3, at: Vector3, height: number) => -Math.atan2(eye.y - height, Math.hypot(eye.x - at.x, eye.z - at.z));

/** Radians a second with the turn keys in first person. */
const keyTurn = 2.2;

/** Follows in simulation time. Every formula is the exact answer for a steady
 * player, so 30 and 120 steps a second give the same path. */
export class FollowCamera {
  yaw = 0;
  /** Looking up or down from the usual angle, in radians. */
  pitch = 0;
  private readonly aim: number;
  /** The trailing copy of the player's position, and the player one step ago. */
  private readonly at = new Vector3();
  private readonly before = new Vector3();
  private readonly eye = new Vector3();
  private readonly wrote = { position: new Vector3(), quaternion: new Quaternion() };
  private reach = Infinity;
  private lift = 0;
  private steered = false;
  private taken = false;

  /** With `look` the player steers the view, and walking no longer turns it. */
  constructor(node: GameNode, readonly settings: CameraFollow, look = false, private readonly land?: Land) {
    this.aim = aimHeight(node);
    this.free = look && turns(settings);
  }
  private free: boolean;

  /** Look around by an angle to the right and upwards. A view that follows by itself is
   * taken over with `take`, and is the player's to steer from then on. */
  turn(player: Object3D, right: number, up: number, take = false) {
    if (!right && !up) return;
    this.free ||= take && turns(this.settings);
    if (!this.free) return;
    this.yaw -= right;
    // Never over the top, and from behind not deep under the ground either.
    const rest = this.firstPerson ? 0 : -Math.atan2(this.settings.height - this.aim, this.settings.distance);
    const [low, high] = this.firstPerson ? [-1.5, 1.5] : [-1.4, 0.2];
    this.pitch = Math.min(high - rest, Math.max(low - rest, this.pitch + up));
    if (this.firstPerson) player.rotation.y = this.yaw + Math.PI;
  }

  /** False once a script has placed the camera itself. It keeps it until a restart. */
  get active() { return !this.taken; }
  get firstPerson() { return this.settings.mode === 'first-person'; }

  /** Behind the player at once, without easing. For a start, a restart and a new level. */
  snap(camera: View, player: Object3D) {
    this.taken = this.steered = false;
    this.reach = Infinity;
    this.pitch = 0;
    this.yaw = turns(this.settings) ? heading(player.quaternion) - Math.PI : fixedYaw(this.settings);
    this.at.copy(player.position);
    this.before.copy(player.position);
    this.write(camera, 0);
  }

  /** Notice a camera that somebody else has moved since the last write. */
  yields(camera: View) {
    if (!this.wrote.position.equals(camera.position) || !this.wrote.quaternion.equals(camera.quaternion)) this.taken = true;
    return this.taken;
  }

  private get turnRate() { return 1 / (0.5 + this.settings.smoothing); }

  /** Turn the player to the pressed direction and the view with it. Answers the
   * direction of this step, and how much of its length is covered on the arc.
   * In first person `turn` are the keys that turn the view, and `x` steps aside. */
  steer(player: Object3D, x: number, z: number, seconds: number, turn = 0) {
    this.steered = true;
    if (this.firstPerson) {
      const start = this.yaw;
      this.yaw -= turn * keyTurn * seconds;
      player.rotation.y = this.yaw + Math.PI;
      return x || z ? arc(Math.atan2(x, z), start, this.yaw) : undefined;
    }
    if (this.free) {
      const angle = Math.atan2(x, z) + this.yaw;
      player.rotation.y = angle;
      return { angle, part: 1 };
    }
    const angle = Math.atan2(x, z);
    const start = this.yaw;
    // Straight ahead and straight back leave the view alone, sideways turns it most.
    if (this.settings.mode === 'behind') this.yaw -= Math.sin(angle) * this.turnRate * seconds;
    player.rotation.y = angle + this.yaw;
    return arc(angle, start, this.yaw);
  }

  /** After physics, scripts and logic have had their say about the player. */
  update(camera: View, player: Object3D, seconds: number, ray?: Ray) {
    if (this.yields(camera)) return;
    if (!this.steered && turns(this.settings) && !(this.free && !this.firstPerson)) {
      const away = heading(player.quaternion) - Math.PI;
      if (this.firstPerson) this.yaw = away;
      else {
        const off = Math.atan2(Math.sin(away - this.yaw), Math.cos(away - this.yaw));
        this.yaw = away - 2 * Math.atan(Math.tan(off / 2) * Math.exp(-this.turnRate * seconds));
      }
    }
    this.steered = false;
    this.trail(player.position, seconds);
    this.write(camera, seconds, ray);
  }

  /** A first order lag behind a player who moved steadily during the step. */
  private trail(to: Vector3, seconds: number) {
    const lag = this.settings.smoothing;
    const keep = lag > 0 && seconds > 0 ? Math.exp(-seconds / lag) : 0;
    for (const axis of ['x', 'y', 'z'] as const) {
      const drift = seconds > 0 ? (to[axis] - this.before[axis]) / seconds * lag : 0;
      // An eye beside the body would see it from outside.
      if (keep === 0 || this.firstPerson && axis !== 'y') this.at[axis] = to[axis];
      else this.at[axis] = to[axis] - drift + (this.at[axis] - this.before[axis] + drift) * keep;
    }
    this.before.copy(to);
  }

  private write(camera: View, seconds: number, ray?: Ray) {
    let pitch = placeEye(this.settings, this.at, this.yaw, this.pitch, this.aim, this.eye);
    if (this.land && !this.firstPerson) {
      // A crest passes in one step. The eye takes a moment, but never under the land.
      const lift = overLand(this.land, this.eye, this.at), low = this.land(this.eye.x, this.eye.z) + 0.5 - this.eye.y;
      this.lift = Math.max(0, low, seconds > 0 ? lift + (this.lift - lift) * Math.exp(-seconds / 0.1) : lift);
      this.eye.y += this.lift;
      if (this.lift) pitch = lookingAt(this.eye, this.at, this.at.y + this.aim);
    }
    if (this.settings.avoidWalls && ray && !this.firstPerson) this.clear(seconds, ray);
    camera.position.copy(this.eye);
    camera.quaternion.setFromEuler(euler.set(pitch, this.yaw, 0));
    this.wrote.position.copy(camera.position);
    this.wrote.quaternion.copy(camera.quaternion);
  }

  /** In front of a wall at once, and back out gently when it has passed. */
  private clear(seconds: number, ray: Ray) {
    const from: Vec3 = [this.at.x, this.at.y + this.aim, this.at.z];
    const line = this.eye.clone().sub(front.set(...from));
    const full = line.length();
    if (full < 0.01) return;
    line.divideScalar(full);
    const hit = ray(from, line.toArray(), full + 0.25);
    const room = hit === undefined ? full : Math.max(0.3, hit - 0.25);
    this.reach = Math.min(full, room < this.reach ? room : room - (room - this.reach) * Math.exp(-seconds / 0.25));
    this.eye.set(...from).addScaledVector(line, this.reach);
  }
}

function arc(angle: number, start: number, end: number) {
  const half = (end - start) / 2;
  return { angle: angle + (start + end) / 2, part: half ? Math.sin(half) / half : 1 };
}
