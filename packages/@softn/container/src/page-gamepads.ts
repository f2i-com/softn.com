/**
 * The person's gamepads, for an app that asks for them.
 *
 * A browser gives a page the pads themselves: their maker, model and serial text, and their
 * state at any time. An app is told less. It is told which of the four places has a pad, its
 * buttons and its sticks, and only while the person is using it (page-input.ts decides);
 * otherwise nothing is read, and what it holds reads as let go. A pad is "Gamepad" to it,
 * whatever it is, with no pose, hand, touch surface or light. One of the standard layout has
 * that layout's buttons and sticks and no more: an eighteenth button is some makers' own. Of
 * any other an app is told how many it has, without which it could not be played with.
 */

/** A place of getGamepads() as the app is told it: standard mapping, can rumble, buttons pressed and touched (a bit each), their values, the axes. */
export type PadTold = [standard: 0 | 1, rumbles: 0 | 1, pressed: number, touched: number, values: number[], axes: number[]];
type Places = Array<PadTold | null>;

const PLACES = 4;
const MAX_BUTTONS = 32;
const MAX_AXES = 16;
/** What the standard layout names. */
const STANDARD_BUTTONS = 17;
const STANDARD_AXES = 4;
/** The longest a pad rumbles for one asking, its delay with it. */
const MAX_RUMBLE_MS = 5000;
/** Past this an axis says something other than where a stick is: a hat at rest reads 3.29 on some pads, and is at rest. */
const AXIS_REACH = 1.1;

/** What a browser has beside a Gamepad's own type: the actuator is not in every lib.dom. */
interface Actuator {
  playEffect?: (type: string, params: Record<string, number>) => Promise<unknown>;
  reset?: () => Promise<unknown>;
}

const thousandths = (value: number): number => Math.round(value * 1000) / 1000 || 0;
const within = (value: unknown, most: number): number => (typeof value === 'number' && value > 0 ? Math.min(value, most) : 0);

function axisOf(value: unknown): number {
  if (typeof value !== 'number' || !(Math.abs(value) <= AXIS_REACH)) return 0;
  return thousandths(Math.max(-1, Math.min(1, value)));
}

function actuatorOf(pad: Gamepad | null | undefined): Actuator | null {
  const actuator = (pad as { vibrationActuator?: Actuator | null } | null | undefined)?.vibrationActuator;
  return actuator && typeof actuator.playEffect === 'function' ? actuator : null;
}

function told(pad: Gamepad): PadTold {
  const standard = pad.mapping === 'standard';
  let pressed = 0;
  let touched = 0;
  const values = Array.from({ length: standard ? STANDARD_BUTTONS : Math.min(pad.buttons.length, MAX_BUTTONS) }, (_, at) => {
    const button = pad.buttons[at];
    if (button?.pressed) pressed |= 1 << at;
    if (button?.touched) touched |= 1 << at;
    return thousandths(within(button?.value, 1));
  });
  const axes = Array.from({ length: standard ? STANDARD_AXES : Math.min(pad.axes.length, MAX_AXES) }, (_, at) => axisOf(pad.axes[at]));
  return [standard ? 1 : 0, actuatorOf(pad) ? 1 : 0, pressed >>> 0, touched >>> 0, values, axes];
}

/** The same pad with nothing pressed and its sticks centred. */
const letGo = (pad: PadTold | null): PadTold | null => pad && [pad[0], pad[1], 0, 0, pad[4].map(() => 0), pad[5].map(() => 0)];

const alike = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((n, at) => n === b[at]);
const samePad = (a: PadTold | null, b: PadTold | null): boolean =>
  a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && alike(a[4], b[4]) && alike(a[5], b[5]));

export class PageGamepads {
  private wanted = false;
  private frame = 0;
  /** What the pads are now, what the app was last told, and the buttons pressed since that it has not been told of. */
  private now: Places = [null, null, null, null];
  private sent: Places = [null, null, null, null];
  private readonly missed = [0, 0, 0, 0];
  /** Which pad each place holds, by what the browser calls it: another put in its place is another to the app. Never told. */
  private readonly names: string[] = ['', '', '', ''];
  /** The app has not answered for what it was last told: the rest waits, so nothing piles up behind a slow frame. */
  private waiting = false;
  private readonly rumbling = new Set<number>();
  private over = false;

  constructor(
    private readonly view: Window,
    /** Whether the person is using the app now. */
    private readonly inUse: () => boolean,
    private readonly tell: (type: string, props: Record<string, unknown>, answered?: () => void) => void
  ) {}

  /** The app asks for the pads (getGamepads, or a listener for one being connected): from now on they are read for it. */
  want(): void {
    if (this.wanted || this.over || typeof this.view.navigator?.getGamepads !== 'function') return;
    this.wanted = true;
    this.view.addEventListener('gamepadconnected', this.look);
    this.view.addEventListener('gamepaddisconnected', this.look);
    this.look();
  }

  /** The person began or stopped using the app, or a pad came or went. */
  readonly look = (): void => {
    if (!this.wanted || this.over) return;
    if (!this.inUse()) {
      this.view.cancelAnimationFrame?.(this.frame);
      this.frame = 0;
      this.stopRumble();
      this.now = this.sent.map(letGo);
      this.missed.fill(0);
      this.flush();
      return;
    }
    const pads = this.read();
    let any = false;
    for (let at = 0; at < PLACES; at++) {
      const pad = pads[at];
      const name = pad ? `${pad.id}\n${pad.mapping}\n${pad.buttons.length}\n${pad.axes.length}` : '';
      // Another pad in the same place: the app hears the first one go before the next comes.
      const swapped = pad !== null && this.sent[at] !== null && this.names[at] !== name;
      this.now[at] = pad && !swapped ? told(pad) : null;
      this.names[at] = swapped ? '' : name;
      // Pressed and let go again while the app was busy: it is told of the press all the same.
      if (this.waiting) this.missed[at] = this.now[at] ? this.missed[at] | (this.now[at]![2] & ~(this.sent[at]?.[2] ?? 0)) : 0;
      any ||= pad !== null;
    }
    this.flush();
    // Once a frame while there is a pad to read; with none, the browser says when one comes.
    if (any && this.frame === 0) {
      this.frame = this.view.requestAnimationFrame(() => {
        this.frame = 0;
        this.look();
      });
    }
  };

  /** Play a rumble on the pad in a place, or stop it: only while the person is using the app, and never past MAX_RUMBLE_MS. */
  rumble(token: unknown, place: number, effect: { delay?: unknown; duration?: unknown; strong?: unknown; weak?: unknown } | null): void {
    const answer = (result: unknown): void => {
      if (!this.over) this.tell('softn:gamepad-effect', { t: token, r: result === 'complete' ? 'complete' : 'preempted' });
    };
    const actuator = this.wanted && this.inUse() ? actuatorOf(this.read()[place]) : null;
    if (!actuator) return answer('preempted');
    if (!effect) {
      this.rumbling.delete(place);
      Promise.resolve(actuator.reset?.()).then(() => answer('complete'), () => answer('preempted'));
      return;
    }
    const startDelay = within(effect.delay, MAX_RUMBLE_MS);
    this.rumbling.add(place);
    try {
      actuator
        .playEffect!('dual-rumble', { startDelay, duration: within(effect.duration, MAX_RUMBLE_MS - startDelay), strongMagnitude: within(effect.strong, 1), weakMagnitude: within(effect.weak, 1) })
        .then(answer, () => answer('preempted'));
    } catch {
      answer('preempted');
    }
  }

  dispose(): void {
    if (this.over) return;
    this.stopRumble();
    this.over = true;
    this.view.cancelAnimationFrame?.(this.frame);
    this.view.removeEventListener('gamepadconnected', this.look);
    this.view.removeEventListener('gamepaddisconnected', this.look);
  }

  /** The page's pads by place. A page that is not allowed gamepads has none. */
  private read(): Array<Gamepad | null> {
    const places: Array<Gamepad | null> = [null, null, null, null];
    try {
      for (const pad of Array.from(this.view.navigator.getGamepads() ?? [])) {
        if (pad && pad.connected !== false && pad.index >= 0 && pad.index < PLACES) places[pad.index] = pad;
      }
    } catch {
      // Refused by the page's permissions policy.
    }
    return places;
  }

  private stopRumble(): void {
    if (this.rumbling.size === 0) return;
    const pads = this.read();
    for (const place of this.rumbling) {
      try {
        void Promise.resolve(actuatorOf(pads[place])?.reset?.()).catch(() => undefined);
      } catch {
        // Gone already.
      }
    }
    this.rumbling.clear();
  }

  /** Tell the app what changed since it was last told, once it has answered for that. */
  private flush(): void {
    if (this.waiting || this.over) return;
    const next = this.now.map((pad, at): PadTold | null => {
      const missed = this.missed[at];
      this.missed[at] = 0;
      if (!pad || !missed) return pad;
      return [pad[0], pad[1], (pad[2] | missed) >>> 0, pad[3], pad[4].map((value, button) => (missed & (1 << button) && !(pad[2] & (1 << button)) ? 1 : value)), pad[5]];
    });
    const changed = next.flatMap((pad, at) => (samePad(pad, this.sent[at]) ? [] : [[at, pad]]));
    if (changed.length === 0) return;
    this.sent = next;
    this.waiting = true;
    this.tell('softn:gamepads', { p: changed }, () => {
      this.waiting = false;
      this.flush();
    });
  }
}
