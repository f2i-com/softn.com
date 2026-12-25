/**
 * An app's Web Audio on the page: the real contexts, nodes and buffers behind the stand-ins its
 * script has (guest-sound.ts).
 *
 * What arrives is asked by an app that is not to be trusted. Only what sound-nodes.ts names is
 * made, called or set, numbers are finite, and contexts, nodes and samples are counted. What
 * cannot be done is said once in the app's console and leaves the rest of its sound as it is.
 *
 * The app's sound is the page's to hold: it ends with the app's page, is silent while the app
 * is paused, follows softn.audio.setVolume(), and begins, as everywhere, with the person's
 * first click or key.
 */
import { bytesToBase64 as base64 } from './archive';
import { MAX_SOUND_CONTEXTS, MAX_SOUND_SAMPLES, SOUND_LISTENER, SOUND_NODES, SOUND_PARAM_CALLS, SOUND_RATES, type SoundBytes, type SoundOp } from './sound-nodes';

/** Nodes of one app at a time. A game that makes three for each shot lets go of them as they fall silent. */
const MAX_NODES = 16_384;
/** Renderings asked for or under way at a time. */
const MAX_RENDERINGS = 16;
/** Samples kept for one app, all its buffers together: half a gigabyte. */
const MAX_KEPT_SAMPLES = 128 * 1024 * 1024;
const MAX_WAVES = 4096;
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

interface Context {
  id: number;
  ctx: BaseAudioContext;
  /** The same, where it plays and does not render. */
  live: AudioContext | null;
  /** What the app has as its destination. */
  out: AudioNode;
  volume: GainNode | null;
  /** The app has not suspended it. */
  wanted: boolean;
  /** Who waits for it to run. */
  waiting: number[];
  /** Where its listener was put, for a browser whose listener has no parameters. */
  ear: Record<string, number>;
}

interface Script { size: number; channels: number; cursor: number; asked: number; on: boolean }
interface Made { node: AudioNode; kind: string; c: Context; script?: Script; /** Samples a delay line has room for. */ room?: number }

type Callable = Record<string, (...args: unknown[]) => unknown>;

const own = <T>(table: Readonly<Record<string, T>>, name: unknown): T | undefined =>
  typeof name === 'string' && Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined;
const real = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('not a finite number');
  return value;
};
const list = (value: unknown, most: number): number[] => {
  if (!Array.isArray(value) || value.length > most) throw new TypeError('not a list of numbers');
  return value.map(real);
};

export class SoundGraph {
  private readonly contexts = new Map<number, Context>();
  private readonly nodes = new Map<number, Made>();
  private readonly ears = new Map<number, Context>();
  private readonly waves = new Map<number, PeriodicWave>();
  private readonly buffers = new Map<number, AudioBuffer>();
  /** Elements that are here before the node they play through. */
  private readonly early = new Map<number, () => void>();
  private samples = 0;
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

      case 'state':
        this.change(this.contexts.get(real(args[0])), args[1], real(args[2]));
        return;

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
        // Nothing more can be asked of it. What it is joined to goes on through it till that ends.
        this.forget(id);
        this.waves.delete(id);
        this.samples -= sizeOf(this.buffers.get(id));
        this.buffers.delete(id);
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
        param?.setValueCurveAtTime(list(curve, 1_000_000), real(time), real(duration));
        return;
      }

      case 'rate': {
        const param = this.param(real(args[0]), String(args[1]));
        if (param && (args[2] === 'a-rate' || args[2] === 'k-rate')) param.automationRate = args[2];
        return;
      }

      case 'set': {
        const made = this.nodes.get(real(args[0]));
        if (!made) return;
        const [, name, value] = args;
        const rule = own(SOUND_NODES[made.kind]?.attrs ?? {}, name);
        const right = rule && (rule[0] === 'w' ? rule.indexOf(value as string, 1) > 0 : rule[0] === 'b' ? typeof value === 'boolean' : typeof value === 'number' && Number.isFinite(value));
        if (!right) throw new TypeError(`${String(name)} of a ${made.kind}Node cannot be ${String(value)}`);
        (made.node as unknown as Record<string, unknown>)[String(name)] = value;
        return;
      }

      case 'mix': {
        const node = this.nodes.get(real(args[0]))?.node;
        if (!node) return;
        if (args[1] === 'channelCount') node.channelCount = real(args[2]);
        else if (args[1] === 'channelCountMode') node.channelCountMode = args[2] as ChannelCountMode;
        else if (args[1] === 'channelInterpretation') node.channelInterpretation = args[2] as ChannelInterpretation;
        return;
      }

      case 'link': {
        const [from, to] = [this.nodes.get(real(args[0])), this.nodes.get(real(args[1]))];
        if (from && to) from.node.connect(to.node, real(args[2]), real(args[3]));
        return;
      }

      case 'feed': {
        const from = this.nodes.get(real(args[0]));
        const param = this.param(real(args[1]), String(args[2]));
        if (from && param) from.node.connect(param, real(args[3]));
        return;
      }

      case 'unfeed': {
        const from = this.nodes.get(real(args[0]));
        const param = this.param(real(args[1]), String(args[2]));
        const output = real(args[3]);
        if (!from || !param) return;
        if (output < 0) from.node.disconnect(param);
        else from.node.disconnect(param, output);
        return;
      }

      case 'cut': {
        const made = this.nodes.get(real(args[0]));
        if (!made) return;
        const [output, input] = [args[2], args[3]].map((one) => (one === undefined ? -1 : real(one)));
        const to = args[1] ? this.nodes.get(real(args[1])) : undefined;
        if (args[1] && !to) return;
        if (!to) {
          if (output < 0) made.node.disconnect();
          else made.node.disconnect(output);
        } else if (output < 0) made.node.disconnect(to.node);
        else if (input < 0) made.node.disconnect(to.node, output);
        else made.node.disconnect(to.node, output, input);
        return;
      }

      case 'start': {
        const id = real(args[0]);
        const made = this.nodes.get(id);
        try {
          if (made && SOUND_NODES[made.kind]?.starts) (made.node as unknown as Callable).start(...args.slice(1, made.kind === 'AudioBufferSource' ? 4 : 2).map(real));
          else this.say('e', id, true);
        } catch (error) {
          // It never sounds, and the app's side keeps it till it has ended.
          this.forget(id);
          this.say('e', id, true);
          throw error;
        }
        return;
      }

      case 'stop': {
        const made = this.nodes.get(real(args[0]));
        if (made && SOUND_NODES[made.kind]?.starts) (made.node as AudioScheduledSourceNode).stop(real(args[1]));
        return;
      }

      case 'buffer': {
        const made = this.nodes.get(real(args[0]));
        if (made?.kind === 'AudioBufferSource' || made?.kind === 'Convolver') {
          (made.node as AudioBufferSourceNode | ConvolverNode).buffer = this.buffers.get(real(args[1])) ?? null;
        }
        return;
      }

      case 'shape': {
        const made = this.nodes.get(real(args[0]));
        if (made?.kind === 'WaveShaper') (made.node as WaveShaperNode).curve = args[1] ? new Float32Array(list(args[1], 1_000_000)) : null;
        return;
      }

      case 'wave': {
        const c = this.contexts.get(real(args[0]));
        if (!c) return;
        if (this.waves.size >= MAX_WAVES) throw new Error(`more than ${MAX_WAVES} waves at a time are not made`);
        this.waves.set(real(args[1]), c.ctx.createPeriodicWave(list(args[2], 65_536), list(args[3], 65_536), { disableNormalization: args[4] === 1 }));
        return;
      }

      case 'wear': {
        const made = this.nodes.get(real(args[0]));
        const wave = this.waves.get(real(args[1]));
        if (made?.kind === 'Oscillator' && wave) (made.node as OscillatorNode).setPeriodicWave(wave);
        return;
      }

      case 'look':
        this.look(real(args[0]), Array.isArray(args[1]) ? args[1] : []);
        return;

      case 'fill': {
        const made = this.nodes.get(real(args[0]));
        if (!made?.script) return;
        if (!made.c.live) throw new Error('a ScriptProcessorNode is silent in an OfflineAudioContext here');
        Object.assign(made.script, { on: true, asked: 0 });
        this.blocks ??= setInterval(() => this.wantBlocks(), BLOCKS_MS);
        this.wantBlocks();
        return;
      }
    }
  }

  // ---- Contexts ----

  private open(what: string, args: unknown[]): void {
    const [id, end, ear] = args.slice(0, 3).map(real);
    const rate = (value: unknown): number => Math.max(SOUND_RATES[0], Math.min(SOUND_RATES[1], real(value)));
    const all = [...this.contexts.values()];
    let c: Context;
    if (what === 'offline') {
      const [channels, length] = [real(args[3]), real(args[4])];
      if (channels * length > MAX_SOUND_SAMPLES) throw new RangeError('a rendering this long is not made');
      if (all.filter((one) => !one.live).length >= MAX_RENDERINGS) throw new Error(`more than ${MAX_RENDERINGS} renderings at a time are not made`);
      const ctx = new OfflineAudioContext(channels, length, rate(args[5]));
      c = { id, ctx, live: null, out: ctx.destination, volume: null, wanted: false, waiting: [], ear: {} };
    } else {
      if (all.filter((one) => one.live).length >= MAX_SOUND_CONTEXTS || this.closing >= MAX_SOUND_CONTEXTS) throw new Error(`more than ${MAX_SOUND_CONTEXTS} contexts at a time are not made`);
      const hint = args[4];
      const latencyHint = typeof hint === 'number' && Number.isFinite(hint) ? hint : hint === 'balanced' || hint === 'playback' ? hint : 'interactive';
      const live = new AudioContext({ sampleRate: rate(args[3]), latencyHint });
      const volume = live.createGain();
      volume.gain.value = this.options.silent ? 0 : this.volume;
      volume.connect(live.destination);
      c = { id, ctx: live, live, out: volume, volume, wanted: true, waiting: [], ear: {} };
      live.onstatechange = () => this.sees(c);
    }
    this.contexts.set(id, c);
    this.nodes.set(end, { node: c.out, kind: 'AudioDestination', c });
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

  private change(c: Context | undefined, to: unknown, ask: number): void {
    if (!c?.live) return;
    const { live } = c;
    if (to === 'resume') {
      c.wanted = true;
      if (c.waiting.length < 4096) c.waiting.push(ask);
      if (live.state === 'running') this.sees(c);
      else this.go(c);
      return;
    }
    c.wanted = false;
    this.arm();
    const done = (): void => { this.sayClock(c); this.say('r', [ask]); };
    if (to === 'close') {
      this.drop(c, done);
    } else void live.suspend().then(done, done);
  }

  /** Everything of a context's let go of. */
  private drop(c: Context, done?: () => void): void {
    this.contexts.delete(c.id);
    for (const [id, made] of this.nodes) if (made.c === c) this.forget(id);
    for (const [id, one] of this.ears) if (one === c) this.ears.delete(id);
    if (c.live && c.live.state !== 'closed') {
      this.closing++;
      const over = (): void => { this.closing--; done?.(); };
      void c.live.close().then(over, over);
    } else done?.();
    this.arm();
  }

  private render(c: Context | undefined, ask: number, keep: boolean): void {
    if (!c || c.live) return;
    this.oneByOne(ask, keep, async () => {
      try {
        return await (c.ctx as OfflineAudioContext).startRendering();
      } finally {
        this.drop(c);
      }
    });
  }

  // ---- Buffers ----

  /** Samples and files, which come beside the turn that uses them and before it. */
  bytes(data: SoundBytes): void {
    try {
      if (data.what === 'buffer') {
        const buffer = new AudioBuffer({ numberOfChannels: data.channels, length: data.length, sampleRate: data.rate });
        this.count(data.id, buffer);
      } else if (data.what === 'samples') {
        this.buffers.get(data.id)?.copyToChannel(data.samples, data.channel, data.at);
      } else if (data.what === 'block') {
        this.block(data.id, data.channels);
      } else {
        const { id, rate, keep, bytes } = data;
        this.oneByOne(id, keep, async () => {
          if (bytes.byteLength === 0) throw new Error('nothing to read');
          // Read by a context that renders: it wants no speaker, and answers at the rate of the one that asked.
          return new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.buffer);
        }, 'Unable to decode audio data');
      }
    } catch (error) {
      this.complain(error);
    }
  }

  private count(id: number, buffer: AudioBuffer): void {
    const size = sizeOf(buffer);
    if (size > MAX_SOUND_SAMPLES * 2 || this.samples + size > MAX_KEPT_SAMPLES) throw new RangeError('the app keeps more sound than there is room for');
    this.samples += size;
    this.buffers.set(id, buffer);
  }

  private oneByOne(ask: number, keep: boolean, make: () => Promise<AudioBuffer>, wrong?: string): void {
    const { page } = this;
    this.work = this.work.then(async () => {
      if (page !== this.page) return;
      try {
        const buffer = await make();
        if (page !== this.page) return;
        this.count(ask, buffer);
        if (keep) this.options.keep?.(ask, Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch).slice()));
        this.say('d', [ask, buffer.numberOfChannels, buffer.length, buffer.sampleRate]);
      } catch (error) {
        if (page === this.page) this.say('r', [ask, 'EncodingError', wrong && !(error instanceof RangeError) ? wrong : error instanceof Error ? error.message : String(error)]);
      }
    });
  }

  // ---- Nodes ----

  private forget(id: number): void {
    this.samples -= this.nodes.get(id)?.room ?? 0;
    this.nodes.delete(id);
  }

  private make(args: unknown[], nodeById: (id: number) => unknown): void {
    const c = this.contexts.get(real(args[0]));
    const id = real(args[1]);
    const kind = String(args[2]);
    const spec = own(SOUND_NODES, kind);
    if (!c || !spec) return;
    if (this.nodes.size >= MAX_NODES) throw new Error(`more than ${MAX_NODES} nodes at a time are not made: keep those that are used again`);
    const how = Array.isArray(args[3]) ? args[3] : [];
    if (kind === 'MediaElementAudioSource') {
      // Stands for the element: a sound of `new Audio()` has a new one each time it is played.
      this.nodes.set(id, { node: c.ctx.createGain(), kind, c });
      const el = how[0] ? nodeById(real(how[0])) : null;
      if (el instanceof HTMLMediaElement) this.plug(id, el);
      else if (typeof how[1] === 'string' && how[1]) this.options.playing?.(how[1], id);
      this.early.get(id)?.();
      this.early.delete(id);
      return;
    }
    if (kind === 'ScriptProcessor') {
      const [size, channels] = list(how, 2);
      this.nodes.set(id, { node: c.ctx.createGain(), kind, c, script: { size, channels, cursor: 0, asked: 0, on: false } });
      return;
    }
    const given = how.slice(0, 2).map((one) => (Array.isArray(one) ? list(one, 20) : real(one)));
    const room = kind === 'Delay' ? Math.ceil(real(given[0]) * c.ctx.sampleRate) * 2 : 0;
    if (this.samples + room > MAX_KEPT_SAMPLES) throw new RangeError('the app keeps more sound than there is room for');
    const node = (c.ctx as unknown as Callable)[spec.make as string](...given) as AudioNode;
    this.samples += room;
    this.nodes.set(id, { node, kind, c, room });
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
    const made = this.nodes.get(id);
    if (!made) {
      if (this.early.size < 64) this.early.set(id, () => this.plug(id, el, through));
      return;
    }
    if (made.kind !== 'MediaElementAudioSource' || !made.c.live) return;
    try {
      const source = made.c.live.createMediaElementSource(el);
      source.connect(made.node);
      through?.(() => source.disconnect());
    } catch (error) {
      this.complain(error);
    }
  }

  private param(id: number, name: string): AudioParam | null {
    const made = this.nodes.get(id);
    const ear = made ? null : this.ears.get(id);
    if (!own(made ? SOUND_NODES[made.kind]?.params ?? {} : SOUND_LISTENER, name)) return null;
    const holder = made ? made.node : ear?.ctx.listener;
    const param = (holder as unknown as Record<string, unknown> | undefined)?.[name];
    return param && typeof param === 'object' ? (param as AudioParam) : null;
  }

  private schedule(id: number, name: string, call: string, numbers: number[]): void {
    const param = this.param(id, name);
    if (!param) {
      this.place(id, name, call, numbers);
      return;
    }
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
    const made = this.nodes.get(id);
    const seen: Record<string, unknown> = {};
    if (++this.looks > MAX_LOOKS) { this.say('a', [id, seen]); return; }
    if (made?.kind === 'DynamicsCompressor') seen.less = (made.node as DynamicsCompressorNode).reduction;
    if (made?.kind === 'Analyser') {
      const node = made.node as AnalyserNode;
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
    const made = this.nodes.get(id);
    const script = made?.script;
    if (!script?.on || !made?.c.live) return;
    script.asked = Math.max(0, script.asked - 1);
    const { live } = made.c;
    const buffer = new AudioBuffer({ numberOfChannels: script.channels, length: script.size, sampleRate: live.sampleRate });
    channels.slice(0, script.channels).forEach((data, ch) => buffer.copyToChannel(data, ch));
    const source = live.createBufferSource();
    source.buffer = buffer;
    source.connect(made.node);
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
    this.samples = 0;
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

function sizeOf(buffer: AudioBuffer | undefined): number {
  return buffer ? buffer.length * buffer.numberOfChannels : 0;
}
