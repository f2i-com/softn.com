/**
 * An app's Web Audio on the page: the real contexts, nodes and buffers behind the stand-ins its
 * script has (guest-sound.ts).
 *
 * What arrives is asked by an app that is not to be trusted. Only what sound-nodes.ts names is
 * made, called or set, numbers are finite, and a number stands for one thing only. All that
 * takes room is counted before it is made and until it is gone: what the app has let go of
 * too, as long as something still plays through it. What cannot be done is said once in the
 * app's console and leaves the rest of its sound as it is.
 *
 * The app's sound is the page's to hold: it ends with the app's page, is silent while the app
 * is paused, follows softn.audio.setVolume(), and begins, as everywhere, with the person's
 * first click or key.
 */
import { bytesToBase64 as base64 } from './archive';
import { playsThrough } from './page-media';
import { MAX_FILE_SAMPLES, MAX_SOUND_CONTEXTS, MAX_SOUND_SAMPLES, SOUND_LISTENER, SOUND_NODES, SOUND_PARAM_CALLS, SOUND_RATES, type SoundBytes, type SoundOp } from './sound-nodes';

/** Nodes of one app at a time. A game that makes three for each shot lets go of them as they fall silent. */
const MAX_NODES = 16_384;
/** Contexts that render, not done or let go of yet: they do it one after another, and each has its room only then. */
const MAX_RENDERINGS = 256;
/** Samples kept for one app, all its buffers together, with what its nodes take beside: half a gigabyte. */
const MAX_KEPT_SAMPLES = 128 * 1024 * 1024;
const FULL = 'the app keeps more sound than there is room for';
/** The least a buffer counts, in samples: there may be very many of one. */
const LEAST_BUFFER = 512;
/** Ways from node to node, all together and from one. */
const MAX_JOINS = 65_536;
const MAX_JOINS_OF_ONE = 1024;
/** What is scheduled of a parameter, in samples, and how much of it there may be: Firefox goes through all of it for each more. */
const EVENT = 64;
const MAX_EVENTS = 65_536;
/** Bytes of sound files waiting to be read. */
const MAX_WAITING = 128 * 1024 * 1024;
/** Contexts on their way to being closed. */
const MAX_CLOSING = 24;
/** What a node takes beside its sound, in samples, as measured in Chromium. */
const TAKES: Readonly<Record<string, number>> = { Analyser: 160_000, Panner: 25_000, DynamicsCompressor: 10_000, WaveShaper: 2000 };
/** What a convolver takes for each sample of the sound it is given. */
const CONVOLVED = 40;
/** Channels a delay line has: a browser makes it as wide as what comes. */
const DELAYED = 2;
/** The tables a browser makes of a wave, by the rate it is for. */
const wavesTake = (rate: number): number => 64 * (rate <= 24_000 ? 2048 : rate <= 88_200 ? 4096 : 16_384);
/** How many nodes are looked at for one turn: each is worked out on the page's own thread. */
const MAX_LOOKS = 64;
/** How often a running clock is told, in ms. */
const CLOCK_MS = 1000;
/** How long several sounds that end together may wait to be told of in one. */
const ENDED_MS = 8;
/** How often a ScriptProcessor is looked after, and how far ahead its blocks are asked for, in seconds. */
const BLOCKS_MS = 20;
const BLOCKS_AHEAD = 0.08;
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

export interface SoundGraphOptions {
  /** Says something to the app's side: what has come to be since the last time. */
  tell: (news: Record<string, unknown[]>) => void;
  /** Samples the app reads itself, for its Worker: given before what says that they are there. */
  keep?: (id: number, channels: Array<Float32Array<ArrayBuffer>>) => void;
  warn?: (text: string) => void;
  /** Has a sound that plays already (`new Audio()`) go through a node of the graph from now on. */
  playing?: (handle: string, id: number) => void;
  /** Nobody listens: everything is done, and nothing is heard. */
  silent?: boolean;
}

/** What is scheduled of a parameter: since it was last looked at, what there was before, when each is over, the first of all, and the latest by its name. */
interface Plan { before: number; since: number; over: number; last: number; first: number; same: string }
/** What has room taken for it, by what for. */
interface Roomy { room: Map<string, number>; plans: Map<string, Plan> }
/** A way from a node to another or to a parameter, by a name of its own. */
interface Join { from: Made; way: string; to: Made | null }
/** A buffer or a wave, there till the app and all that sounds with it have let go of it. */
interface Stock<T> { it: T; size: number; held: number; gone: boolean }

interface Context extends Roomy {
  id: number;
  ctx: BaseAudioContext;
  /** The same, where it plays and does not render. */
  live: AudioContext | null;
  /** What the app has as its destination. */
  out: AudioNode;
  volume: GainNode | null;
  /** The app has not suspended it. */
  wanted: boolean;
  /** On its way to being suspended: Firefox says for as long that it runs. */
  stopping: number;
  /** Samples of what it renders, till that is asked for. */
  renders: number;
  /** Who waits for it to run. */
  waiting: number[];
  /** Where its listener was put, for a browser whose listener has no parameters. */
  ear: Record<string, number>;
}

interface Script { size: number; channels: number; cursor: number; asked: number; on: boolean }
interface Made extends Roomy {
  node: AudioNode; kind: string; c: Context; script?: Script;
  /** Where its sound goes (to no node: a listener), and what comes to it. */
  joins: Map<string, Join>;
  led: Set<Join>;
  /** The buffer or the wave it sounds with. */
  stock: Stock<unknown> | null;
  started: boolean;
  /** The app has let go of it: it stays while something plays through it. */
  gone: boolean;
}
const made = (node: AudioNode, kind: string, c: Context, script?: Script): Made => ({ node, kind, c, script, joins: new Map(), led: new Set(), stock: null, started: false, gone: false, room: new Map(), plans: new Map() });

type Callable = Record<string, (...args: unknown[]) => unknown>;

const own = <T>(table: Readonly<Record<string, T>>, name: unknown): T | undefined =>
  typeof name === 'string' && Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined;
const real = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('not a finite number');
  return value;
};
const whole = (value: unknown): number => {
  if (!Number.isInteger(value) || (value as number) < 1) throw new RangeError('not a number of anything');
  return value as number;
};
const list = (value: unknown, most: number): number[] => {
  if (!Array.isArray(value) || value.length > most) throw new TypeError('not a list of numbers');
  return value.map(real);
};

export class SoundGraph {
  private readonly contexts = new Map<number, Context>();
  private readonly nodes = new Map<number, Made>();
  private readonly ears = new Map<number, Context>();
  private readonly waves = new Map<number, Stock<PeriodicWave>>();
  private readonly buffers = new Map<number, Stock<AudioBuffer>>();
  /** Elements that are here before the node they play through. */
  private readonly early = new Map<number, () => void>();
  private samples = 0;
  private joined = 0;
  /** Nodes let go of and still there, and how many there may be before they are looked through. */
  private ghosts = 0;
  private sweepAt = 256;
  /** Looked through for want of room in this turn already. */
  private swept = false;
  /** Samples convolvers were given in this turn: a browser works them out at once. */
  private convolving = 0;
  /** Bytes of files not read yet. */
  private waiting = 0;
  /** Files and renderings under way, of pages gone as well. */
  private busy = 0;
  /** Files are read and renderings made one after another: each may take as much memory as its sound is long. */
  private work: Promise<void> = Promise.resolve();
  /** Counted up when the app's page goes: what was under way for it is for nobody. */
  private page = 0;
  private news: Record<string, unknown[]> = {};
  private telling = false;
  private later: ReturnType<typeof setTimeout> | null = null;
  private clock: ReturnType<typeof setInterval> | null = null;
  private blocks: ReturnType<typeof setInterval> | null = null;
  private armed = false;
  private looks = 0;
  /** Contexts on their way to being closed, which a browser takes a moment for. */
  private closing = 0;
  private volume = 1;
  private paused = false;
  private readonly complained = new Set<string>();

  constructor(private readonly options: SoundGraphOptions) {}

  /** What the app's script asked for in a turn, in its order. */
  take(ops: readonly SoundOp[], nodeById: (id: number) => unknown): void {
    this.looks = 0;
    this.swept = false;
    this.convolving = 0;
    for (const [, what, ...args] of ops) {
      try {
        this.run(what, args, nodeById);
      } catch (error) {
        this.complain(error);
      }
    }
  }

  private complain(error: unknown): void {
    const text = `Web Audio: ${error instanceof Error ? error.message : String(error)}`;
    if (this.complained.has(text) || this.complained.size >= 20) return;
    this.complained.add(text);
    this.options.warn?.(text);
  }

  private run(what: string, args: unknown[], nodeById: (id: number) => unknown): void {
    switch (what) {
      case 'context':
      case 'offline':
        this.open(what, args);
        return;

      case 'state': {
        const c = this.contexts.get(real(args[0]));
        const ask = real(args[2]);
        if (c?.live) this.change(c, args[1], ask);
        else this.refuse(ask);
        return;
      }

      case 'render':
        this.render(this.contexts.get(real(args[0])), real(args[1]), args[2] === 1);
        return;

      case 'node':
        this.make(args, nodeById);
        return;

      case 'gone': {
        const id = real(args[0]);
        const c = this.contexts.get(id);
        if (c) this.drop(c);
        for (const stocks of [this.waves, this.buffers] as Array<Map<number, Stock<unknown>>>) {
          const stock = stocks.get(id);
          if (!stock) continue;
          stocks.delete(id);
          stock.gone = true;
          if (stock.held === 0) this.samples -= stock.size;
        }
        const one = this.nodes.get(id);
        if (!one || one.gone) return;
        if (SOUND_NODES[one.kind]?.starts) {
          // One that sounds is kept by the app's side till it has ended. Let go of all the same, it is over.
          if (one.started) { (one.node as AudioScheduledSourceNode).stop(); one.node.disconnect(); }
          this.forget(id);
          return;
        }
        // Something may go on through it.
        one.gone = true;
        if (++this.ghosts >= this.sweepAt) this.sweep();
        return;
      }

      case 'param': {
        const [id, name, call, ...numbers] = args;
        const many = own(SOUND_PARAM_CALLS, call);
        if (many === undefined) throw new TypeError(`an AudioParam has no "${String(call)}"`);
        this.schedule(real(id), String(name), call as string, numbers.slice(0, many).map(real));
        return;
      }

      case 'curve': {
        const [id, name, curve, time, duration] = args;
        const param = this.param(real(id), String(name));
        const of = this.nodes.get(real(id)) ?? this.ears.get(real(id));
        if (!param || !of) return;
        const values = list(curve, 1_000_000);
        this.plan(of, String(name), 'curve', real(time), real(time) + real(duration), EVENT + values.length);
        param.setValueCurveAtTime(values, real(time), real(duration));
        return;
      }

      case 'rate': {
        const param = this.param(real(args[0]), String(args[1]));
        if (param && (args[2] === 'a-rate' || args[2] === 'k-rate')) param.automationRate = args[2];
        return;
      }

      case 'set': {
        const one = this.nodes.get(real(args[0]));
        if (!one) return;
        const [, name, value] = args;
        const rule = own(SOUND_NODES[one.kind]?.attrs ?? {}, name);
        const right = rule && (rule[0] === 'w' ? rule.indexOf(value as string, 1) > 0 : rule[0] === 'b' ? typeof value === 'boolean' : typeof value === 'number' && Number.isFinite(value));
        if (!right) throw new TypeError(`${String(name)} of a ${one.kind}Node cannot be ${String(value)}`);
        (one.node as unknown as Record<string, unknown>)[String(name)] = value;
        return;
      }

      case 'mix': {
        const one = this.nodes.get(real(args[0]));
        if (!one) return;
        const { node } = one;
        if (args[1] === 'channelCount') {
          const many = real(args[2]);
          const line = one.room.get('itself') ?? 0;
          if (one.kind === 'Delay') this.instead(one, 'itself', (line / Math.max(DELAYED, node.channelCount)) * Math.max(DELAYED, many), () => { node.channelCount = many; });
          else node.channelCount = many;
        } else if (args[1] === 'channelCountMode') node.channelCountMode = one.kind === 'Delay' && args[2] === 'max' ? 'clamped-max' : args[2] as ChannelCountMode;
        else if (args[1] === 'channelInterpretation') node.channelInterpretation = args[2] as ChannelInterpretation;
        return;
      }

      case 'link': {
        const [from, to] = [this.nodes.get(real(args[0])), this.nodes.get(real(args[1]))];
        if (from && to) this.join(from, `${real(args[1])}//${real(args[2])}/${real(args[3])}`, to, () => from.node.connect(to.node, real(args[2]), real(args[3])));
        return;
      }

      case 'feed': {
        const from = this.nodes.get(real(args[0]));
        const param = this.param(real(args[1]), String(args[2]));
        if (from && param) this.join(from, `${real(args[1])}/${String(args[2])}/${real(args[3])}/`, this.nodes.get(real(args[1])) ?? null, () => from.node.connect(param, real(args[3])));
        return;
      }

      case 'unfeed': {
        const from = this.nodes.get(real(args[0]));
        const param = this.param(real(args[1]), String(args[2]));
        const output = real(args[3]);
        if (!from || !param) return;
        if (output < 0) from.node.disconnect(param);
        else from.node.disconnect(param, output);
        this.part(from, real(args[1]), String(args[2]), output, -1);
        return;
      }

      case 'cut': {
        const one = this.nodes.get(real(args[0]));
        if (!one) return;
        const [output, input] = [args[2], args[3]].map((one) => (one === undefined ? -1 : real(one)));
        const to = args[1] ? this.nodes.get(real(args[1])) : undefined;
        if (args[1] && !to) return;
        if (!to) {
          if (output < 0) one.node.disconnect();
          else one.node.disconnect(output);
        } else if (output < 0) one.node.disconnect(to.node);
        else if (input < 0) one.node.disconnect(to.node, output);
        else one.node.disconnect(to.node, output, input);
        this.part(one, to ? real(args[1]) : null, to ? '' : null, output, input);
        return;
      }

      case 'start': {
        const id = real(args[0]);
        const one = this.nodes.get(id);
        try {
          if (one && SOUND_NODES[one.kind]?.starts) {
            (one.node as unknown as Callable).start(...args.slice(1, one.kind === 'AudioBufferSource' ? 4 : 2).map(real));
            one.started = true;
          } else this.say('e', id, true);
        } catch (error) {
          // It sounds already, and goes on.
          if (one?.started) throw error;
          // It never sounds, and the app's side keeps it till it has ended.
          this.forget(id);
          this.say('e', id, true);
          throw error;
        }
        return;
      }

      case 'stop': {
        const one = this.nodes.get(real(args[0]));
        if (one && SOUND_NODES[one.kind]?.starts) (one.node as AudioScheduledSourceNode).stop(real(args[1]));
        return;
      }

      case 'buffer': {
        const one = this.nodes.get(real(args[0]));
        if (one?.kind !== 'AudioBufferSource' && one?.kind !== 'Convolver') return;
        const stock = this.buffers.get(real(args[1])) ?? null;
        const put = (): void => { (one.node as AudioBufferSourceNode | ConvolverNode).buffer = stock?.it ?? null; };
        if (one.kind === 'Convolver') {
          const size = stock ? stock.it.length * stock.it.numberOfChannels : 0;
          // As much in one turn as there is room for in all.
          if (this.convolving > 0 && (this.convolving + size) * CONVOLVED > MAX_KEPT_SAMPLES) throw new RangeError(FULL);
          this.convolving += size;
          this.instead(one, 'convolved', size * CONVOLVED, put);
        } else put();
        this.hold(one, stock);
        return;
      }

      case 'shape': {
        const one = this.nodes.get(real(args[0]));
        if (one?.kind !== 'WaveShaper') return;
        const curve = args[1] ? new Float32Array(list(args[1], 1_000_000)) : null;
        this.instead(one, 'curve', curve?.length ?? 0, () => { (one.node as WaveShaperNode).curve = curve; });
        return;
      }

      case 'wave': {
        const c = this.contexts.get(real(args[0]));
        if (!c) return;
        this.fresh(real(args[1]));
        const size = wavesTake(c.ctx.sampleRate);
        this.admit(size);
        this.waves.set(real(args[1]), { it: c.ctx.createPeriodicWave(list(args[2], 65_536), list(args[3], 65_536), { disableNormalization: args[4] === 1 }), size, held: 0, gone: false });
        this.samples += size;
        return;
      }

      case 'wear': {
        const one = this.nodes.get(real(args[0]));
        const wave = this.waves.get(real(args[1]));
        if (one?.kind !== 'Oscillator' || !wave) return;
        (one.node as OscillatorNode).setPeriodicWave(wave.it);
        this.hold(one, wave);
        return;
      }

      case 'look':
        this.look(real(args[0]), Array.isArray(args[1]) ? args[1] : []);
        return;

      case 'fill': {
        const one = this.nodes.get(real(args[0]));
        if (!one?.script) return;
        if (!one.c.live) throw new Error('a ScriptProcessorNode is silent in an OfflineAudioContext here');
        Object.assign(one.script, { on: true, asked: 0 });
        this.blocks ??= setInterval(() => this.wantBlocks(), BLOCKS_MS);
        this.wantBlocks();
        return;
      }
    }
  }

  // ---- What there is room for ----

  /** A number stands for one thing: what it stood for before could not be held to account any more. */
  private fresh(...ids: number[]): void {
    const taken = [this.contexts, this.nodes, this.ears, this.waves, this.buffers] as Array<Map<number, unknown>>;
    if (ids.some((id, at) => ids.indexOf(id) !== at || taken.some((map) => map.has(id)))) throw new Error('a number that stands for something already');
  }

  /** Whether there is room for so much more, once what is over is gone. */
  private admit(size: number): void {
    if (this.samples + size > MAX_KEPT_SAMPLES) this.lookForRoom();
    if (!(this.samples + size <= MAX_KEPT_SAMPLES)) throw new RangeError(FULL);
  }

  /** Room for one thing of a node's or a context's, in place of what it had for it. */
  private room(of: Roomy, what: string, size: number): void {
    const more = size - (of.room.get(what) ?? 0);
    if (more > 0) this.admit(more);
    this.samples += more;
    of.room.set(what, size);
  }

  /** The same for what is put in the place of another, which stays where the browser does not take it. */
  private instead(of: Roomy, what: string, size: number, put: () => void): void {
    const before = of.room.get(what) ?? 0;
    this.room(of, what, size);
    try {
      put();
    } catch (error) {
      this.room(of, what, before);
      throw error;
    }
  }

  private free(of: Roomy): void {
    for (const size of of.room.values()) this.samples -= size;
    of.room.clear();
    of.plans.clear();
  }

  /** Something more is scheduled of a parameter till a time. A browser keeps it till then, and says not when it is gone. */
  private plan(of: Roomy & { c?: Context; ctx?: BaseAudioContext }, name: string, call: string, at: number, till: number, size: number): void {
    const now = (of.c?.ctx ?? of.ctx)?.currentTime ?? 0;
    const plan = of.plans.get(name) ?? { before: 0, since: 0, over: 0, last: 0, first: Infinity, same: '' };
    if (call === 'cancelScheduledValues') {
      // All of it goes: an app that waits for its first click may do so for each picture.
      if (at > plan.first) return;
      of.plans.delete(name);
      this.room(of, `plan of ${name}`, 0);
      return;
    }
    const [from, same] = [call === 'value' ? now : at, `${call} ${call === 'value' ? now : at}`];
    // One of the same kind for the same moment takes the place of the other.
    if (plan.same === same && call !== 'curve') return;
    if (now > plan.over) Object.assign(plan, { before: now > plan.last ? 0 : plan.since, since: 0, over: plan.last });
    const all = plan.before + plan.since + size;
    if (all > MAX_EVENTS * EVENT) throw new RangeError('more is scheduled of a parameter than there is room for');
    this.room(of, `plan of ${name}`, all);
    Object.assign(plan, { since: plan.since + size, last: Math.max(plan.last, till, from), first: Math.min(plan.first, from), same });
    of.plans.set(name, plan);
  }

  /** The buffer or the wave a node sounds with from now on. */
  private hold(one: Made, stock: Stock<unknown> | null): void {
    if (stock) stock.held++;
    const { stock: before } = one;
    one.stock = stock;
    if (before && --before.held === 0 && before.gone) this.samples -= before.size;
  }

  private join(from: Made, way: string, to: Made | null, connect: () => void): void {
    const known = from.joins.has(way);
    if (!known && this.joined >= MAX_JOINS) this.lookForRoom();
    if (!known && this.joined >= MAX_JOINS) throw new Error(`more than ${MAX_JOINS} connections at a time are not made`);
    if (!known && from.joins.size >= MAX_JOINS_OF_ONE) throw new Error(`more than ${MAX_JOINS_OF_ONE} connections of one node at a time are not made`);
    connect();
    if (known) return;
    const join = { from, way, to };
    from.joins.set(way, join);
    to?.led.add(join);
    this.joined++;
  }

  private unjoin(join: Join): void {
    if (!join.from.joins.delete(join.way)) return;
    join.to?.led.delete(join);
    this.joined--;
  }

  /** The ways that are cut: to one node or parameter or (null) to all, from one output or from each. */
  private part(from: Made, id: number | null, param: string | null, output: number, input: number): void {
    const { led } = (id !== null && this.nodes.get(id)) || {};
    for (const join of led && led.size < from.joins.size ? led : from.joins.values()) {
      const [to, name, out, into] = join.way.split('/');
      if (join.from !== from || (id !== null && Number(to) !== id) || (param !== null && name !== param) || (output >= 0 && Number(out) !== output) || (input >= 0 && Number(into) !== input)) continue;
      this.unjoin(join);
    }
  }

  /** Once a turn: an app at its bounds asks again and again. */
  private lookForRoom(): void {
    if (this.swept || this.ghosts === 0) return;
    this.swept = true;
    this.sweep();
  }

  /** Lets go of the nodes the app has let go of and which nothing it has, or that sounds, leads to. */
  private sweep(): void {
    const heard = new Set<Made>();
    for (const one of this.nodes.values()) if (!one.gone) heard.add(one);
    // What is added while it is gone through is gone through too.
    for (const one of heard) for (const { to } of one.joins.values()) if (to) heard.add(to);
    this.ghosts = 0;
    for (const [id, one] of this.nodes) {
      if (!heard.has(one)) this.forget(id);
      else if (one.gone) this.ghosts++;
    }
    this.sweepAt = Math.max(256, this.ghosts * 2);
  }

  // ---- Contexts ----

  /** A context that is closed, or was never made, is asked for something. */
  private refuse(ask: number): void {
    this.say('r', [ask, 'InvalidStateError', 'The AudioContext is closed.']);
  }

  private open(what: string, args: unknown[]): void {
    const [id, end, ear] = args.slice(0, 3).map(real);
    this.fresh(id, end, ear);
    const rate = (value: unknown): number => Math.max(SOUND_RATES[0], Math.min(SOUND_RATES[1], real(value)));
    const all = [...this.contexts.values()];
    let c: Context;
    if (what === 'offline') {
      const [channels, length] = [whole(args[3]), whole(args[4])];
      if (channels * length > MAX_SOUND_SAMPLES) throw new RangeError('a rendering this long is not made');
      if (all.filter((one) => !one.live).length >= MAX_RENDERINGS) throw new Error(`more than ${MAX_RENDERINGS} renderings at a time are not made`);
      const ctx = new OfflineAudioContext(channels, length, rate(args[5]));
      c = { id, ctx, live: null, out: ctx.destination, volume: null, wanted: false, stopping: 0, renders: channels * length, waiting: [], ear: {}, room: new Map(), plans: new Map() };
    } else {
      if (all.filter((one) => one.live).length >= MAX_SOUND_CONTEXTS || this.closing >= MAX_CLOSING) {
        this.say('s', [id, 'closed', 0, Date.now(), 0, 0]);
        throw new Error(`more than ${MAX_SOUND_CONTEXTS} contexts at a time are not made`);
      }
      const hint = args[4];
      const latencyHint = typeof hint === 'number' && Number.isFinite(hint) ? hint : hint === 'balanced' || hint === 'playback' ? hint : 'interactive';
      const live = new AudioContext({ sampleRate: rate(args[3]), latencyHint });
      const volume = live.createGain();
      volume.gain.value = this.options.silent ? 0 : this.volume;
      volume.connect(live.destination);
      c = { id, ctx: live, live, out: volume, volume, wanted: true, stopping: 0, renders: 0, waiting: [], ear: {}, room: new Map(), plans: new Map() };
      live.onstatechange = () => this.sees(c);
    }
    this.contexts.set(id, c);
    this.nodes.set(end, made(c.out, 'AudioDestination', c));
    this.ears.set(ear, c);
    if (c.live) this.go(c);
  }

  /** Has a context run, where the app is on screen and the browser lets it: else with the next click or key. */
  private go(c: Context): void {
    if (!c.live || c.live.state === 'closed' || !c.wanted || this.paused) {
      if (this.paused && c.live?.state === 'running') void c.live.suspend().catch(() => undefined);
      return;
    }
    void c.live.resume().then(() => this.sees(c), () => undefined);
    this.arm();
  }

  private readonly gesture = (): void => {
    for (const c of this.contexts.values()) if (c.live && c.live.state !== 'running') this.go(c);
    this.arm();
  };

  /** Listens for the person while a context waits for them, and no longer. */
  private arm(): void {
    const waits = [...this.contexts.values()].some((c) => c.live && c.wanted && c.live.state !== 'running' && c.live.state !== 'closed');
    if (waits === this.armed || typeof window === 'undefined') return;
    this.armed = waits;
    for (const type of GESTURES) {
      if (waits) window.addEventListener(type, this.gesture, { capture: true, passive: true });
      else window.removeEventListener(type, this.gesture, true);
    }
  }

  /** What a context has come to be, told to the app. That the page holds it while the app is paused is not. */
  private sees(c: Context): void {
    if (this.contexts.get(c.id) !== c || !c.live) return;
    if (this.paused && c.live.state !== 'closed') {
      if (c.live.state === 'running') void c.live.suspend().catch(() => undefined);
      return;
    }
    this.sayClock(c);
    if (c.live.state === 'running') {
      for (const ask of c.waiting.splice(0)) this.say('r', [ask]);
      this.clock ??= setInterval(() => this.tick(), CLOCK_MS);
    }
    this.arm();
  }

  private sayClock(c: Context): void {
    const live = c.live as AudioContext;
    // An iPhone says "interrupted" for a call: an app asks whether it is "suspended".
    const state = live.state === 'running' || live.state === 'closed' ? live.state : 'suspended';
    this.say('s', [c.id, state, live.currentTime, Date.now(), live.baseLatency || 0, live.outputLatency || 0]);
  }

  private tick(): void {
    const running = [...this.contexts.values()].filter((c) => c.live?.state === 'running');
    if (running.length > 0 && !this.paused) for (const c of running) this.sayClock(c);
    else if (this.clock !== null) {
      clearInterval(this.clock);
      this.clock = null;
    }
  }

  private change(c: Context, to: unknown, ask: number): void {
    const live = c.live as AudioContext;
    const { page } = this;
    if (to === 'resume') {
      c.wanted = true;
      if (c.waiting.length < 4096) c.waiting.push(ask);
      else this.refuse(ask);
      if (live.state === 'running' && c.stopping === 0) this.sees(c);
      else this.go(c);
      return;
    }
    c.wanted = false;
    this.arm();
    const done = (): void => {
      if (page !== this.page) return;
      this.sayClock(c);
      this.say('r', [ask]);
    };
    if (to === 'close') {
      this.drop(c, done);
    } else {
      c.stopping++;
      const over = (): void => { c.stopping--; done(); };
      void live.suspend().then(over, over);
    }
  }

  /** Everything of a context's let go of. */
  private drop(c: Context, done?: () => void): void {
    this.contexts.delete(c.id);
    for (const ask of c.waiting.splice(0)) this.refuse(ask);
    for (const [id, one] of this.nodes) if (one.c === c) this.forget(id);
    this.free(c);
    for (const [id, one] of this.ears) if (one === c) this.ears.delete(id);
    if (c.live && c.live.state !== 'closed') {
      this.closing++;
      const over = (): void => { this.closing--; done?.(); };
      void c.live.close().then(over, over);
    } else done?.();
    this.arm();
  }

  private render(c: Context | undefined, ask: number, keep: boolean): void {
    if (!c?.renders) { this.refuse(ask); return; }
    const size = c.renders;
    c.renders = 0;
    const ctx = c.ctx as OfflineAudioContext;
    const { page } = this;
    this.oneByOne(ask, keep, async () => {
      try {
        this.admit(size);
        return await new Promise<AudioBuffer>((done, fail) => {
          // It cannot be stopped, but held at places: there it is looked at whether anybody waits for it still.
          const long = ctx.length / ctx.sampleRate;
          const step = Math.max(2, long / 256);
          for (let at = step; at < long && typeof ctx.suspend === 'function'; at += step) {
            void ctx.suspend(at).then(() => (page === this.page ? ctx.resume() : fail(new Error('given up'))), () => undefined);
          }
          ctx.startRendering().then(done, fail);
        });
      } finally {
        if (page === this.page) this.drop(c);
      }
    });
  }

  // ---- Buffers ----

  /** Samples and files, which come beside the turn that uses them and before it. */
  bytes(data: SoundBytes): void {
    try {
      if (data.what === 'buffer') {
        const [channels, length] = [whole(data.channels), whole(data.length)];
        if (channels * length > MAX_SOUND_SAMPLES) throw new RangeError(FULL);
        this.fresh(data.id);
        this.admit(channels * length);
        this.count(data.id, new AudioBuffer({ numberOfChannels: channels, length, sampleRate: real(data.rate) }));
      } else if (data.what === 'samples') {
        this.buffers.get(data.id)?.it.copyToChannel(data.samples, data.channel, data.at);
      } else if (data.what === 'block') {
        this.block(data.id, data.channels);
      } else {
        const { id, rate, keep, bytes, samples, pieces } = data;
        const { byteLength } = bytes;
        // What it holds was counted before it came (sound-length.ts): once a browser reads it, nothing stops that.
        const wrong = samples === null ? 'Unable to decode audio data' : samples > MAX_FILE_SAMPLES || this.waiting + byteLength > MAX_WAITING ? FULL : null;
        if (wrong) { this.say('r', [id, 'EncodingError', wrong]); return; }
        this.waiting += byteLength;
        const { page } = this;
        this.oneByOne(id, keep, async () => {
          this.waiting -= byteLength;
          // Read by a context that renders: it wants no speaker, and answers at the rate of the one that asked.
          const read = (file: Uint8Array<ArrayBuffer>): Promise<AudioBuffer> => new OfflineAudioContext(1, 1, rate).decodeAudioData(file.buffer);
          // One whose length only its reader can tell is read in pieces first, none of which holds too much.
          let sum = 0;
          for (const piece of pieces) {
            const part = await read(piece);
            sum += part.length * part.numberOfChannels;
            if (sum > MAX_FILE_SAMPLES || page !== this.page) throw new RangeError(FULL);
          }
          return read(bytes);
        }, 'Unable to decode audio data');
      }
    } catch (error) {
      this.complain(error);
    }
  }

  private count(id: number, buffer: AudioBuffer): void {
    const size = Math.max(LEAST_BUFFER, buffer.length * buffer.numberOfChannels);
    if (size > MAX_SOUND_SAMPLES * 2) throw new RangeError(FULL);
    this.fresh(id);
    this.admit(size);
    this.samples += size;
    this.buffers.set(id, { it: buffer, size, held: 0, gone: false });
  }

  private oneByOne(ask: number, keep: boolean, make: () => Promise<AudioBuffer>, wrong?: string): void {
    const { page } = this;
    this.work = this.work.then(async () => {
      if (page !== this.page) return;
      this.busy++;
      try {
        const buffer = await make();
        if (page !== this.page) return;
        this.count(ask, buffer);
        if (keep) this.options.keep?.(ask, Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch).slice()));
        this.say('d', [ask, buffer.numberOfChannels, buffer.length, buffer.sampleRate]);
      } catch (error) {
        if (page === this.page) this.say('r', [ask, 'EncodingError', wrong && !(error instanceof RangeError) ? wrong : error instanceof Error ? error.message : String(error)]);
      } finally {
        this.busy--;
      }
    });
  }

  // ---- Nodes ----

  private forget(id: number): void {
    const one = this.nodes.get(id);
    if (!one) return;
    this.nodes.delete(id);
    this.free(one);
    this.hold(one, null);
    for (const join of [...one.joins.values(), ...one.led]) this.unjoin(join);
  }

  private make(args: unknown[], nodeById: (id: number) => unknown): void {
    const c = this.contexts.get(real(args[0]));
    const id = real(args[1]);
    const kind = String(args[2]);
    const spec = own(SOUND_NODES, kind);
    if (!c || !spec) return;
    this.fresh(id);
    if (this.nodes.size >= MAX_NODES) this.lookForRoom();
    if (this.nodes.size >= MAX_NODES) throw new Error(`more than ${MAX_NODES} nodes at a time are not made: keep those that are used again`);
    const how = Array.isArray(args[3]) ? args[3] : [];
    if (kind === 'MediaElementAudioSource') {
      // Stands for the element: a sound of `new Audio()` has a new one each time it is played.
      this.nodes.set(id, made(c.ctx.createGain(), kind, c));
      const el = how[0] ? nodeById(real(how[0])) : null;
      if (el instanceof HTMLMediaElement) {
        this.plug(id, el);
        playsThrough(el);
      }
      else if (typeof how[1] === 'string' && how[1]) this.options.playing?.(how[1], id);
      this.early.get(id)?.();
      this.early.delete(id);
      return;
    }
    if (kind === 'ScriptProcessor') {
      const [size, channels] = list(how, 2);
      if (![256, 512, 1024, 2048, 4096, 8192, 16_384].includes(size) || !Number.isInteger(channels) || channels < 1 || channels > 32) throw new RangeError('no size for a ScriptProcessorNode');
      const one = made(c.ctx.createGain(), kind, c, { size, channels, cursor: 0, asked: 0, on: false });
      this.room(one, 'blocks', size * channels * 8);
      this.nodes.set(id, one);
      return;
    }
    const given = how.slice(0, 2).map((one) => (Array.isArray(one) ? list(one, 20) : real(one)));
    const takes = kind === 'Delay' ? Math.ceil(real(given[0]) * c.ctx.sampleRate) * DELAYED : TAKES[kind] ?? 0;
    if (!(takes >= 0)) throw new RangeError(FULL);
    this.admit(takes);
    const node = (c.ctx as unknown as Callable)[spec.make as string](...given) as AudioNode;
    if (kind === 'Delay') {
      node.channelCount = DELAYED;
      node.channelCountMode = 'clamped-max';
    }
    const one = made(node, kind, c);
    this.room(one, 'itself', takes);
    this.nodes.set(id, one);
    if (!spec.starts) return;
    (node as AudioScheduledSourceNode).onended = () => {
      if (this.nodes.get(id)?.node !== node) return;
      // It plays once: nothing more can be asked of it.
      this.forget(id);
      this.say('e', id, true);
    };
  }

  /**
   * Has an element play through a node of the app's in place of by itself: now, or when the
   * turn that makes the node is here, as a sound is asked for beside the turn and before it.
   * `through` is given what ends that.
   */
  plug(id: number, el: HTMLMediaElement, through?: (end: () => void) => void): void {
    const one = this.nodes.get(id);
    if (!one) {
      if (this.early.size < 64) this.early.set(id, () => this.plug(id, el, through));
      return;
    }
    if (one.kind !== 'MediaElementAudioSource' || !one.c.live) return;
    try {
      const source = one.c.live.createMediaElementSource(el);
      source.connect(one.node);
      through?.(() => source.disconnect());
    } catch (error) {
      this.complain(error);
    }
  }

  private param(id: number, name: string): AudioParam | null {
    const one = this.nodes.get(id);
    const ear = one ? null : this.ears.get(id);
    if (!own(one ? SOUND_NODES[one.kind]?.params ?? {} : SOUND_LISTENER, name)) return null;
    const holder = one ? one.node : ear?.ctx.listener;
    const param = (holder as unknown as Record<string, unknown> | undefined)?.[name];
    return param && typeof param === 'object' ? (param as AudioParam) : null;
  }

  private schedule(id: number, name: string, call: string, numbers: number[]): void {
    const param = this.param(id, name);
    if (!param) {
      this.place(id, name, call, numbers);
      return;
    }
    const of = this.nodes.get(id) ?? this.ears.get(id);
    // Setting it schedules it too, for now.
    const at = numbers[call.startsWith('cancel') || call === 'value' ? 0 : 1];
    if (of) this.plan(of, name, call, at, call === 'value' ? 0 : at, EVENT);
    if (call === 'value') param.value = numbers[0];
    else if (call !== 'cancelAndHoldAtTime') (param as unknown as Callable)[call](...numbers);
    else if (typeof (param as unknown as Callable).cancelAndHoldAtTime === 'function') (param as unknown as Callable).cancelAndHoldAtTime(numbers[0]);
    else {
      // Firefox has it not: what is over the moment goes, and the way there ends at what it has come to.
      param.cancelScheduledValues(numbers[0]);
      param.linearRampToValueAtTime(numbers[1], numbers[0]);
    }
  }

  /** For a browser whose listener has no parameters: put there at once, as such a page does it itself. */
  private place(id: number, name: string, call: string, numbers: number[]): void {
    const c = this.ears.get(id);
    if (!c || !own(SOUND_LISTENER, name) || call === 'cancelScheduledValues') return;
    c.ear[name] = call === 'cancelAndHoldAtTime' ? numbers[1] : numbers[0];
    const at = (one: string): number => c.ear[one] ?? SOUND_LISTENER[one][0];
    if (name.startsWith('position')) c.ctx.listener.setPosition(at('positionX'), at('positionY'), at('positionZ'));
    else c.ctx.listener.setOrientation(at('forwardX'), at('forwardY'), at('forwardZ'), at('upX'), at('upY'), at('upZ'));
  }

  /** What is heard at a node now. */
  private look(id: number, wanted: unknown[]): void {
    const one = this.nodes.get(id);
    const seen: Record<string, unknown> = {};
    if (++this.looks > MAX_LOOKS) { this.say('a', [id, seen]); return; }
    if (one?.kind === 'DynamicsCompressor') seen.less = (one.node as DynamicsCompressorNode).reduction;
    if (one?.kind === 'Analyser') {
      const node = one.node as AnalyserNode;
      if (wanted.includes('tones')) { const data = new Uint8Array(node.frequencyBinCount); node.getByteFrequencyData(data); seen.tones = base64(data); }
      if (wanted.includes('wave')) { const data = new Uint8Array(node.fftSize); node.getByteTimeDomainData(data); seen.wave = base64(data); }
      if (wanted.includes('tonesFine')) { const data = new Float32Array(node.frequencyBinCount); node.getFloatFrequencyData(data); seen.tonesFine = base64(new Uint8Array(data.buffer)); }
      if (wanted.includes('waveFine')) { const data = new Float32Array(node.fftSize); node.getFloatTimeDomainData(data); seen.waveFine = base64(new Uint8Array(data.buffer)); }
    }
    this.say('a', [id, seen]);
  }

  // ---- Blocks an app's script fills ----

  private wantBlocks(): void {
    let any = false;
    for (const [id, { script, c }] of this.nodes) {
      if (!script?.on || !c.live) continue;
      any = true;
      if (c.live.state !== 'running' || this.paused) continue;
      const long = script.size / c.live.sampleRate;
      const now = c.live.currentTime;
      // Too late with the last: from here on, a little ahead.
      if (script.cursor < now) script.cursor = now + BLOCKS_AHEAD / 4;
      const next = script.cursor + script.asked * long;
      const many = Math.min(16, Math.ceil((now + Math.max(BLOCKS_AHEAD, 2 * long) - next) / long));
      if (many <= 0 || script.asked > 32) continue;
      script.asked += many;
      this.say('p', [id, next, many]);
    }
    if (!any && this.blocks !== null) {
      clearInterval(this.blocks);
      this.blocks = null;
    }
  }

  private block(id: number, channels: Array<Float32Array<ArrayBuffer>>): void {
    const one = this.nodes.get(id);
    const script = one?.script;
    // One that nobody asked for would only wait, and any number could.
    if (!script?.on || !one?.c.live || script.asked < 1) return;
    script.asked--;
    const { live } = one.c;
    if (script.cursor - live.currentTime > BLOCKS_AHEAD + (4 * script.size) / live.sampleRate) return;
    const buffer = new AudioBuffer({ numberOfChannels: script.channels, length: script.size, sampleRate: live.sampleRate });
    channels.slice(0, script.channels).forEach((data, ch) => buffer.copyToChannel(data, ch));
    const source = live.createBufferSource();
    source.buffer = buffer;
    source.connect(one.node);
    if (script.cursor < live.currentTime) script.cursor = live.currentTime;
    source.start(script.cursor);
    script.cursor += script.size / live.sampleRate;
  }

  // ---- The page's own say ----

  setVolume(volume: number): void {
    this.volume = volume;
    for (const c of this.contexts.values()) if (!this.options.silent) c.volume?.gain.setTargetAtTime(volume, c.ctx.currentTime, 0.01);
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    for (const c of this.contexts.values()) this.go(c);
  }

  /** The app's page is gone, and all it sounded with. */
  silence(): void {
    this.page++;
    for (const c of [...this.contexts.values()]) this.drop(c);
    for (const map of [this.nodes, this.ears, this.waves, this.buffers, this.early]) map.clear();
    this.samples = this.joined = this.ghosts = this.waiting = 0;
    this.sweepAt = 256;
    // What is under way for it is given up at the next place to do so. The next page does not wait for that, unless there is much of it.
    if (this.busy < 4) this.work = Promise.resolve();
    for (const timer of [this.clock, this.blocks]) if (timer !== null) clearInterval(timer);
    if (this.later !== null) clearTimeout(this.later);
    this.clock = this.blocks = this.later = null;
    this.news = {};
    this.complained.clear();
  }

  private say(key: string, item: unknown, wait = false): void {
    (this.news[key] ??= []).push(item);
    if (wait) this.later ??= setTimeout(() => this.flush(), ENDED_MS);
    else if (!this.telling) {
      this.telling = true;
      queueMicrotask(() => this.flush());
    }
  }

  private flush(): void {
    this.telling = false;
    if (this.later !== null) clearTimeout(this.later);
    this.later = null;
    const { news } = this;
    this.news = {};
    if (Object.keys(news).length > 0) this.options.tell(news);
  }
}
