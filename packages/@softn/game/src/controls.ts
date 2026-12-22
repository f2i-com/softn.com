import { GamepadInput } from './gamepad';

/** How the player moves and looks, besides the keys that always work. */
export interface GameControls {
  /** Turn the view by dragging with a mouse or a finger. With `lock` a click holds the
   * mouse and every movement turns the view, until Escape. A finger drags with either.
   * Works with the behind and first person cameras. */
  look?: 'drag' | 'lock';
  /** 0.1 to 5, where 1 turns a third of a degree for each pixel of a drag. A gamepad's
   * right stick and the mouse that is held follow it too. */
  sensitivity?: number;
  /** Moving up looks down. */
  invert?: boolean;
  /** A stick for the thumb in place of the arrow buttons on a touch screen. */
  stick?: boolean;
  /** False leaves gamepads alone. Otherwise one that is connected plays along. */
  gamepad?: boolean;
}
const fields = ['look', 'sensitivity', 'invert', 'stick', 'gamepad'];

export function validateControls(value: unknown): asserts value is GameControls {
  const c = value as GameControls;
  if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some(key => !fields.includes(key)) ||
      (c.look !== undefined && c.look !== 'drag' && c.look !== 'lock') ||
      (c.sensitivity !== undefined && !(typeof c.sensitivity === 'number' && c.sensitivity >= 0.1 && c.sensitivity <= 5)) ||
      [c.invert, c.stick, c.gamepad].some(v => v !== undefined && typeof v !== 'boolean')) {
    throw new Error('Check the controls. Look with drag or lock, and use a sensitivity from 0.1 to 5.');
  }
}

export const playerActions = {
  left: ['a', 'arrowleft'], right: ['d', 'arrowright'], forward: ['w', 'arrowup'], backward: ['s', 'arrowdown'],
  jump: [' '], use: ['e'],
} as const;
export type PlayerAction = keyof typeof playerActions;
const actionKeys = Object.entries(playerActions).flatMap(([action, keys]) => keys.map(key => [key, action as PlayerAction] as const));
const radiansPerPixel = Math.PI / 540;
/** Radians a second with a gamepad's stick all the way over. Up and down go slower: there is
 * less to see there, and a level view is easily lost. */
const stickTurn = 2.8, stickTilt = 0.6 * stickTurn;

/** What a player has in hand. A mouse goes with the keys. */
export type InputDevice = 'keys' | 'touch' | 'gamepad';
/** What a hint can give the key or the button of. */
export type InputName = PlayerAction | 'move' | 'look' | 'drive' | 'brake' | 'restart';
/** The buttons of a gamepad as they are printed on the two most common kinds. */
const names: Record<InputDevice, Record<InputName, string>> = {
  keys: { left: 'A', right: 'D', forward: 'W', backward: 'S', jump: 'Space', use: 'E',
    move: 'WASD / Arrows', look: 'Mouse', drive: 'W', brake: 'Space', restart: 'R' },
  touch: { left: '←', right: '→', forward: '↑', backward: '↓', jump: 'Jump', use: 'Use',
    move: 'Arrows', look: 'Drag', drive: '↑', brake: 'Jump', restart: 'Restart' },
  gamepad: { left: 'Left stick ←', right: 'Left stick →', forward: 'Left stick ↑', backward: 'Left stick ↓', jump: 'A / Cross', use: 'X / Square',
    move: 'Left stick', look: 'Right stick', drive: 'RT / R2', brake: 'LT / L2', restart: 'Start' },
};

/** Keys, a stick, a pointer and a gamepad as one thing to read. `game.input` in a script. */
export class PlayerInput {
  /** This step's walking, -1 to 1. Right is positive X and forward is positive Y. */
  moveX = 0;
  moveY = 0;
  /** This step's turning in radians. Right and up are positive. */
  lookX = 0;
  lookY = 0;
  /** For a vehicle. Forward is 1 and backward -1, with W and S, a stick or the right trigger. */
  drive = 0;
  /** From 0 to 1, with Space or the left trigger. */
  brake = 0;
  /** What the player used last, on a page that plays. Always the keys in a headless session and in a replay. */
  device: InputDevice = 'keys';
  /** @internal The keys that turn a first person view in this step, -1 to 1. */
  turn = 0;
  /** @internal */
  readonly pad: GamepadInput;
  /** The keys of a gamepad that are in `keys` for the length of a step. */
  private readonly lent = new Set<string>();
  private tilt = { x: 0, y: 0 };
  private turned = { x: 0, y: 0 };
  private before = new Set<PlayerAction>();
  private now = new Set<PlayerAction>();

  /** A drag while the game is `idle`, in a pause for example, does not add up for later. */
  constructor(private readonly keys: Set<string>, private readonly settings: GameControls = {},
    private readonly idle?: () => boolean, logic?: ReadonlySet<string>, vehicle = false) {
    this.pad = new GamepadInput(logic, vehicle);
  }

  /** Lean a stick, from -1 to 1 each way. It stays until the next call. */
  stick(x: number, y: number) {
    const size = Math.max(1, Math.hypot(x, y));
    this.tilt = Number.isFinite(size) ? { x: x / size, y: y / size } : { x: 0, y: 0 };
  }
  /** Turn by a movement in pixels, as pointer events report it. */
  look(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || this.idle?.()) return;
    const { sensitivity = 1, invert } = this.settings, scale = radiansPerPixel * sensitivity;
    this.turned.x += x * scale;
    this.turned.y += y * scale * (invert ? 1 : -1);
  }
  /** The key or the button that does this on what the player used last, for a hint: `Space`, `Jump` or `A / Cross`. */
  nameOf(action: InputName) {
    const name = names[this.device][action];
    // The stick for the thumb is there in place of the arrows.
    return this.device !== 'touch' || !this.settings.stick ? name : action === 'move' ? 'Stick' : /^[←-↓]$/.test(name) ? 'Stick ' + name : name;
  }
  held(action: PlayerAction) { return this.now.has(action); }
  /** True for the one step in which the action began. */
  pressed(action: PlayerAction) { return this.now.has(action) && !this.before.has(action); }

  /** @internal Put the keys of a gamepad with the others for a step, and take them back after it. */
  lend() {
    for (const key of this.pad.keys) if (!this.keys.has(key)) { this.lent.add(key); this.keys.add(key); }
  }
  /** @internal */
  takeBack() {
    if (!this.lent.size) return;
    for (const key of this.lent) this.keys.delete(key);
    this.lent.clear();
  }

  /** @internal Read everything once for a step. `turning` are the keys for left and right that
   * turn a first person view. The others step aside. */
  sample(seconds = 0, turning?: 'arrows' | 'all') {
    [this.before, this.now] = [this.now, this.before];
    this.now.clear();
    let arrows = 0;
    if (this.keys.size) for (const [key, action] of actionKeys) {
      if (!this.keys.has(key) || this.lent.has(key)) continue;
      if (turning === 'arrows' && (key === 'arrowleft' || key === 'arrowright')) arrows += action === 'right' ? 1 : -1;
      else this.now.add(action);
    }
    // A held key is a full step. The stick counts while no direction key is down.
    const x = Number(this.held('right')) - Number(this.held('left')), y = Number(this.held('forward')) - Number(this.held('backward'));
    const { move, look, drive, brake } = this.pad, tilt = move.x || move.y ? move : this.tilt;
    const side = x || y ? x : tilt.x;
    // A gamepad has another stick to turn with, so this one never does.
    const turns = turning === 'all' && (x !== 0 || y !== 0 || tilt !== move);
    this.turn = turns ? side : arrows;
    this.moveX = turns ? 0 : side;
    this.moveY = x || y ? y : tilt.y;
    this.lookX = this.turned.x;
    this.lookY = this.turned.y;
    this.turned.x = this.turned.y = 0;
    if (look.x || look.y) {
      const { sensitivity = 1, invert } = this.settings, scale = sensitivity * seconds;
      this.lookX += look.x * stickTurn * scale;
      this.lookY += look.y * stickTilt * scale * (invert ? -1 : 1);
    }
    if (this.lent.size) for (const [key, action] of actionKeys) if (this.lent.has(key)) this.now.add(action);
    this.drive = drive || brake ? drive : this.moveY;
    this.brake = Math.max(brake, Number(this.held('jump')));
  }
  /** @internal */
  clear() {
    this.tilt = { x: 0, y: 0 };
    this.turned = { x: 0, y: 0 };
    this.moveX = this.moveY = this.lookX = this.lookY = this.drive = this.brake = this.turn = 0;
    this.pad.clear();
    this.lent.clear();
    this.now.clear();
    this.before.clear();
  }
}
