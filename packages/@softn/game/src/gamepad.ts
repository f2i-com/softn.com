/** The buttons of a gamepad by their place, in the order of the standard layout. */
export const gamepadButtons = ['south', 'east', 'west', 'north', 'left-shoulder', 'right-shoulder', 'left-trigger', 'right-trigger',
  'select', 'start', 'left-stick', 'right-stick', 'up', 'down', 'left', 'right'] as const;
export type GamepadButtonName = typeof gamepadButtons[number];

const ahead = ['w', 'arrowup'], back = ['s', 'arrowdown'];
const buttonKeys: Partial<Record<GamepadButtonName, readonly string[]>> = {
  south: [' '], west: ['e'], east: ['e'], 'left-shoulder': ['shift'], 'right-shoulder': ['shift'],
  up: ahead, down: back, left: ['a', 'arrowleft'], right: ['d', 'arrowright'],
};
/** The keys that a button presses for Logic and for scripts that read `game.keys`. The
 * triggers press them in a project that has a vehicle. */
export function gamepadKeys(button: GamepadButtonName, vehicle = false): readonly string[] {
  return buttonKeys[button] ?? (vehicle && button === 'right-trigger' ? ahead : vehicle && button === 'left-trigger' ? back : []);
}

/** The part of a browser's Gamepad that is read here. */
export interface GamepadReading {
  readonly mapping: string;
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  readonly axes: readonly number[];
}

const dead = 0.18, full = 0.95;
/** Leaned this far a stick is a key, and it stays one until it is well back. */
const keyFrom = 0.5, keyUntil = 0.35;
/** A stick at rest is never quite in the middle. Past the dead zone it begins at nothing, and
 * it is all the way over a little before its rim, which not every stick reaches. */
function lean(x = 0, y = 0) {
  const size = Math.hypot(x, y);
  if (!(size > dead)) return { x: 0, y: 0, size: 0 };
  const push = Math.min(1, (size - dead) / (full - dead)) / size;
  return { x: x * push, y: -y * push, size: size * push };
}
const squeeze = ({ value }: { value: number }) => Math.max(0, (value - 0.06) / 0.94);

/** Every gamepad of the person's as one. Read it once a frame, before the step. */
export class GamepadInput {
  /** From -1 to 1. Right and up are positive. */
  move = { x: 0, y: 0 };
  look = { x: 0, y: 0 };
  /** How far the triggers are pulled, from 0 to 1. */
  drive = 0;
  brake = 0;
  /** The keys it presses now. */
  readonly keys = new Set<string>();
  /** Somebody took it up in this reading: a button went down or a stick leaned over. A stick
   * that rests a little beside the middle does not count. */
  used = false;
  private leaning = false;
  private down = new Set<GamepadButtonName>();
  /** Pressed for something else, or before a restart: nothing to the game until let go of. */
  private readonly spent = new Set<GamepadButtonName>();
  private count = 0;

  /** `logic` are the keys that Logic waits for, and `vehicle` tells whether the triggers drive. */
  constructor(private readonly logic: ReadonlySet<string> = new Set(), private readonly vehicle = false) {}

  /** `pressed` hears of each button that has gone down. Its true keeps the button from the
   * game. Answers the others. */
  read(pads: readonly (GamepadReading | null | undefined)[], pressed?: (button: GamepadButtonName) => boolean): GamepadButtonName[] {
    const before = this.down, down = new Set<GamepadButtonName>();
    let left = lean(), right = left, drive = 0, brake = 0, count = 0;
    for (const pad of pads) {
      if (!pad) continue;
      count++;
      const { axes, buttons } = pad, standard = pad.mapping === 'standard';
      buttons.forEach((button, i) => {
        // Without the standard layout only the stick, the four buttons and Start are where one expects them.
        if (i < gamepadButtons.length && (standard || i < 4 || i === 9) && (button.pressed || button.value > 0.5)) down.add(gamepadButtons[i]);
      });
      const walk = lean(axes[0], axes[1]);
      if (walk.size > left.size) left = walk;
      if (!standard) continue;
      const turn = lean(axes[2], axes[3]);
      if (turn.size > right.size) right = turn;
      if (buttons[6]) brake = Math.max(brake, squeeze(buttons[6]));
      if (buttons[7]) drive = Math.max(drive, squeeze(buttons[7]));
    }
    this.used = false;
    if (!count && !this.count) return [];
    // A browser shows a gamepad at its first button, which may have been meant for a screen and not for the game.
    const appeared = count > this.count;
    this.count = count;
    // Before anybody hears of a button: the answer may be a restart, which spends all that are down.
    this.down = down;
    for (const button of this.spent) if (!down.has(button)) this.spent.delete(button);
    const fresh = [...down].filter(button => !before.has(button));
    const farthest = Math.max(left.size, right.size);
    this.used = fresh.length > 0 || !this.leaning && farthest > keyFrom;
    this.leaning = farthest > (this.leaning ? keyUntil : keyFrom);
    for (const button of fresh) if (pressed?.(button) || appeared) this.spent.add(button);
    const held = (button: GamepadButtonName) => down.has(button) && !this.spent.has(button);
    const x = Number(held('right')) - Number(held('left')), y = Number(held('up')) - Number(held('down'));
    this.move = x || y ? { x, y } : { x: left.x, y: left.y };
    // Slower than the lean near the middle, to aim by, and yet something from the first moment.
    const ease = Math.sqrt(right.size);
    this.look = { x: right.x * ease, y: right.y * ease };
    this.drive = this.spent.has('right-trigger') ? 0 : drive;
    this.brake = this.spent.has('left-trigger') ? 0 : brake;
    const was = new Set(this.keys);
    this.keys.clear();
    for (const button of down) if (held(button)) this.press(button);
    const over = (amount: number, button: GamepadButtonName) => {
      if (amount > (gamepadKeys(button).some(key => was.has(key)) ? keyUntil : keyFrom)) this.press(button);
    };
    over(this.move.x, 'right');
    over(-this.move.x, 'left');
    over(this.move.y, 'up');
    over(-this.move.y, 'down');
    return fresh.filter(held);
  }

  private press(button: GamepadButtonName) {
    const keys = gamepadKeys(button, this.vehicle);
    // Where Logic waits for W and for the arrow, one press must not count twice.
    const first = keys.find(key => this.logic.has(key));
    for (const key of keys) if (key === first || !this.logic.has(key)) this.keys.add(key);
  }

  /** Whether it is turning the view. */
  get turning() { return this.look.x !== 0 || this.look.y !== 0; }

  /** Let go of everything. A button that is down counts again once it has been released. */
  clear() {
    for (const button of this.down) this.spent.add(button);
    this.move = { x: 0, y: 0 };
    this.look = { x: 0, y: 0 };
    this.drive = this.brake = 0;
    this.keys.clear();
  }
}

/** The gamepads of this page. Null where there is no such thing, or the page may not read them. */
export function pageGamepads(): readonly (GamepadReading | null)[] | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
  try { return navigator.getGamepads(); }
  catch { return null; }
}
