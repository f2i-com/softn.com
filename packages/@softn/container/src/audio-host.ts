/**
 * Sandboxed Host Audio & Gapless Web Audio PCM Stream Engine.
 *
 * Implements:
 * 1. `softn.audio.*` (`play`, `pause`, `resume`, `stop`, `stopAll`, `setVolume`, `setGain`, `setRate`, `whenEnded`) with:
 *    - Zero-network VFS blob URL resolution for bundled `.wav` / `.mp3` / `.ogg` / `.m4a` assets
 *    - Strictly allowlisted `data:audio/*` support for synthesized WAV/audio data URLs
 *    - Egress-checked remote audio (requires `net` + `allowed_hosts`, never targets embedding host)
 *    - Master volume scaling across active tracks, 32-sound concurrency cap, 256-entry finished ring
 *    - Automatic first-gesture autoplay unlock for looping soundtracks (`NotAllowedError`)
 *    - Container pause/resume (`setPaused`) and page/mount teardown (`silence` / `dispose`)
 * 2. Gapless `<AudioStream>` Web Audio PCM scheduler (`i16` / `f32` base64 or float array blocks)
 *    with audio-clock cursor scheduling, admission caps, gain/mute control, and clean teardown.
 * 3. The app's own Web Audio (`AudioContext`), a graph of its own (sound-graph.ts), under the same volume,
 *    pause and end as the rest.
 */
import { SoundGraph, type SoundGraphOptions } from './sound-graph';

const MAX_CONCURRENT_SOUNDS = 32;
const MAX_FINISHED_OUTCOMES = 256;
const MAX_WATCHERS_PER_SOUND = 32;
const MAX_STREAMS = 4;
const MAX_BLOCK_SECONDS = 2;
const MAX_QUEUED_SECONDS = 4;
const MAX_STREAM_B64_CHARS = 4 * 1024 * 1024;

const SAFE_DATA_AUDIO_RE =
  /^data:(?:audio\/(?:wav|wave|x-wav|mpeg|mp3|ogg|webm|mp4|aac|flac|opus)|application\/ogg)(?:;[^,]*)?,/i;

const B64_LOOKUP = (() => {
  const table = new Int8Array(256).fill(-1);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < chars.length; i++) table[chars.charCodeAt(i)] = i;
  table['-'.charCodeAt(0)] = 62;
  table['_'.charCodeAt(0)] = 63;
  return table;
})();

function decodeBase64ToUint8(source: string): Uint8Array {
  const out = new Uint8Array(((source.length * 3) >>> 2) + 3);
  let written = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    if (code === 61) break;
    const val = code < 256 ? B64_LOOKUP[code] : -1;
    if (val < 0) continue;
    acc = (acc << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[written++] = (acc >>> bits) & 0xff;
    }
  }
  return out.subarray(0, written);
}

export interface AudioPlayOptions {
  volume?: number;
  loop?: boolean;
  rate?: number;
  /** The node of the app's Web Audio it plays through, in place of by itself. */
  into?: number;
}

export interface AudioPlayResult {
  played: boolean;
  handle?: string;
  blocked?: boolean;
  pending?: boolean;
  reason?: string;
}

export interface AudioEndOutcome {
  handle: string;
  status: 'ended' | 'stopped' | 'error';
  durationMs?: number;
  reason?: string;
  known?: boolean;
}

export interface AudioStreamOpenOptions {
  sampleRate?: number;
  channels?: number;
  format?: string;
  bufferMs?: number;
  muted?: boolean;
  volume?: number;
}

export interface AudioStreamOpenResult {
  ok: boolean;
  error?: string;
  sampleRate?: number;
  channels?: number;
  bufferMs?: number;
  baseLatency?: number;
  state?: string;
}

export interface AudioStreamUpdateOptions {
  muted?: boolean;
  volume?: number;
  resume?: boolean;
}

export interface AudioStreamBlock {
  rate?: number;
  sampleRate?: number;
  channels?: number;
  format?: string;
  frames?: number;
  samples?: number[];
  pcm?: string;
  data?: string;
}

export interface HostAudioControllerOptions {
  resolveVfsBlobUrl?: (path: string) => string | null;
  resolveRuntimeBlobUrl?: (blobId: string) => string | null;
  checkExternalUrl?: (url: string) => { allowed: boolean; normalizedUrl?: string; reason?: string };
  /** How the app's Web Audio speaks to its side. */
  graph?: Omit<SoundGraphOptions, 'playing'>;
}

interface PlayingSound {
  el: HTMLAudioElement;
  volume: number;
  remote: boolean;
  watchers: Array<(outcome: AudioEndOutcome) => void>;
  unlocker?: () => void;
  pausedByHost?: boolean;
  /** Paused by the app, which goes on with it itself. */
  held?: boolean;
  /** It plays through the app's Web Audio, which has the volume of everything after it. The function ends that. */
  through?: () => void;
}

interface ActiveAudioStream {
  id: string;
  ctx: AudioContext;
  gain: GainNode;
  channels: number;
  format: string;
  bufferMs: number;
  muted: boolean;
  volume: number;
  cursor: number;
  nodes: Set<AudioBufferSourceNode>;
  unlock: (() => void) | null;
}

export class HostAudioController {
  private readonly resolveVfsBlobUrl: (path: string) => string | null;
  private readonly resolveRuntimeBlobUrl: (blobId: string) => string | null;
  private readonly checkExternalUrl: (url: string) => { allowed: boolean; normalizedUrl?: string; reason?: string };
  private readonly playing = new Map<string, PlayingSound>();
  private readonly finished = new Map<string, AudioEndOutcome>();
  private readonly unlockers = new Set<() => void>();
  private readonly streams = new Map<string, ActiveAudioStream>();
  /** The app's Web Audio. */
  readonly graph: SoundGraph;
  private masterVolume = 1;
  /** Nobody listens: everything plays, and nothing is heard. */
  private readonly silent: boolean;
  private seq = 0;
  private paused = false;
  private disposed = false;

  constructor(options: HostAudioControllerOptions = {}) {
    this.resolveVfsBlobUrl = options.resolveVfsBlobUrl ?? (() => null);
    this.resolveRuntimeBlobUrl = options.resolveRuntimeBlobUrl ?? (() => null);
    this.checkExternalUrl = options.checkExternalUrl ?? (() => ({ allowed: false, reason: 'Network audio blocked' }));
    this.silent = options.graph?.silent === true;
    this.graph = new SoundGraph({
      tell: () => undefined,
      ...options.graph,
      playing: (handle, id) => {
        const sound = this.playing.get(handle);
        if (sound) this.goThrough(sound, id);
      },
    });
  }

  private resolveAudioSource(rawSrc: unknown): { url: string; remote: boolean; reason?: string } {
    let s = String(rawSrc ?? '').trim();
    if (!s) return { url: '', remote: false, reason: 'empty audio source' };
    if (/^data:/i.test(s)) {
      if (SAFE_DATA_AUDIO_RE.test(s)) {
        return { url: s, remote: false };
      }
      return { url: '', remote: false, reason: 'Unsupported or unsafe data: audio MIME type' };
    }
    // Resolve container runtime blobs (`blob:https://app.softn.local/<id>`), while rejecting arbitrary host blob: URLs.
    const runtimeBlobMatch = s.match(/^blob:https:\/\/app\.softn\.local\/([A-Za-z0-9_-]+)$/i);
    if (runtimeBlobMatch) {
      const resolved = this.resolveRuntimeBlobUrl(runtimeBlobMatch[1]);
      if (resolved) return { url: resolved, remote: false };
      return { url: '', remote: false, reason: `Unknown runtime audio blob: ${s}` };
    }
    if (/^blob:/i.test(s)) {
      return {
        url: '',
        remote: false,
        reason: 'Direct blob: audio URLs are not permitted; pass a VFS path or data:audio/ URI',
      };
    }
    // Strip container virtual origin (`https://app.softn.local/...`) before external checks so
    // `new Audio(new URL('./sfx/click.mp3', import.meta.url).href)` resolves against the bundle VFS.
    if (/^https:\/\/app\.softn\.local(?:\/|$)/i.test(s)) {
      s = s.replace(/^https:\/\/app\.softn\.local\/?/i, '').split(/[?#]/)[0];
      if (!s) return { url: '', remote: false, reason: 'empty audio source' };
    } else if (/^https?:\/\//i.test(s) || s.startsWith('//')) {
      const normalized = s.startsWith('//') ? `https:${s}` : s;
      const decision = this.checkExternalUrl(normalized);
      if (!decision?.allowed) {
        return { url: '', remote: true, reason: decision?.reason || 'Remote audio blocked by sandbox policy' };
      }
      return { url: decision.normalizedUrl || normalized, remote: true };
    }

    // Bundle-relative VFS path (e.g. "assets/sfx/fire.wav", "/assets/audio/song.mp3", or "sfx/fire.wav")
    const stripped = s.replace(/^\.?\//, '');
    const candidates: string[] = [s];
    if (stripped && stripped !== s) candidates.push(stripped);
    if (stripped && !stripped.startsWith('assets/')) candidates.push(`assets/${stripped}`);
    for (const cand of candidates) {
      const blob = this.resolveVfsBlobUrl(cand);
      if (blob) return { url: blob, remote: false };
    }
    return { url: '', remote: false, reason: `no such sound: ${s}` };
  }

  async play(rawSrc: unknown, opts: AudioPlayOptions = {}): Promise<AudioPlayResult> {
    if (this.disposed) return { played: false, reason: 'container disposed' };
    if (typeof Audio === 'undefined') return { played: false, reason: 'no audio support' };

    const { url, remote, reason } = this.resolveAudioSource(rawSrc);
    if (!url) return { played: false, reason: reason || `no such sound: ${String(rawSrc ?? '')}` };

    if (this.playing.size >= MAX_CONCURRENT_SOUNDS) {
      let evicted = false;
      for (const [oldHandle, entry] of this.playing) {
        if (!entry.el.loop) {
          try {
            entry.el.pause();
            entry.el.src = '';
          } catch {
            /* ignore */
          }
          this.finish(oldHandle, { handle: oldHandle, status: 'stopped' });
          evicted = true;
          break;
        }
      }
      if (!evicted) {
        return { played: false, reason: `too many concurrent sounds playing (max ${MAX_CONCURRENT_SOUNDS})` };
      }
    }

    const el = new Audio();
    if (remote) el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.src = url;
    const own =
      typeof opts.volume === 'number' && Number.isFinite(opts.volume)
        ? Math.max(0, Math.min(1, opts.volume))
        : 1;
    el.volume = own * this.masterVolume;
    el.muted = this.silent;
    el.loop = opts.loop === true;
    if (typeof opts.rate === 'number' && Number.isFinite(opts.rate) && opts.rate > 0) {
      el.playbackRate = Math.max(0.25, Math.min(4, opts.rate));
    }

    const handle = `snd-${++this.seq}`;
    const entry: PlayingSound = { el, volume: own, remote, watchers: [] };
    this.playing.set(handle, entry);
    if (typeof opts.into === 'number') this.goThrough(entry, opts.into);

    el.addEventListener(
      'ended',
      () => {
        const outcome: AudioEndOutcome = { handle, status: 'ended' };
        if (Number.isFinite(el.duration)) outcome.durationMs = el.duration * 1000;
        this.finish(handle, outcome);
      },
      { once: true }
    );

    el.addEventListener(
      'error',
      () => {
        this.finish(handle, {
          handle,
          status: 'error',
          reason: el.error?.message || 'could not play',
        });
      },
      { once: true }
    );

    const releaseEl = () => {
      try {
        el.pause();
        el.src = '';
      } catch {
        /* ignore */
      }
    };

    if (this.paused) {
      if (el.loop) {
        entry.pausedByHost = true;
        return { played: false, pending: true, handle, reason: 'container paused' };
      }
      this.playing.delete(handle);
      releaseEl();
      return { played: false, reason: 'container paused' };
    }

    try {
      await el.play();
      if (this.disposed || !this.playing.has(handle)) {
        releaseEl();
        return { played: false, reason: 'stopped during startup' };
      }
      if (this.paused) {
        try {
          el.pause();
          entry.pausedByHost = true;
        } catch {
          /* ignore */
        }
      }
      return { played: true, handle };
    } catch (err) {
      if (this.disposed || !this.playing.has(handle)) {
        releaseEl();
        return { played: false, reason: 'stopped during startup' };
      }
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : undefined;
      if (name === 'NotAllowedError') {
        if (el.loop) {
          this.armUnlock(handle, el);
          return { played: false, blocked: true, pending: true, handle };
        }
        this.playing.delete(handle);
        releaseEl();
        return { played: false, blocked: true, reason: 'the page has not been interacted with yet' };
      }
      this.playing.delete(handle);
      releaseEl();
      return { played: false, reason: name || 'could not play' };
    }
  }

  /** From now on it plays through the app's Web Audio, at the end of which the volume of everything is. */
  private goThrough(sound: PlayingSound, id: number): void {
    this.graph.plug(id, sound.el, (end) => {
      sound.through = end;
      sound.el.volume = sound.volume;
    });
  }

  private armUnlock(handle: string, el: HTMLAudioElement): void {
    if (typeof window === 'undefined' || this.disposed) return;
    const start = () => {
      window.removeEventListener('pointerdown', start, true);
      window.removeEventListener('keydown', start, true);
      this.unlockers.delete(start);
      if (this.disposed || !this.playing.has(handle)) return;
      const entry = this.playing.get(handle);
      if (entry?.held) return;
      if (this.paused) {
        if (entry) entry.pausedByHost = true;
        return;
      }
      el.play().catch(() => {
        this.finish(handle, { handle, status: 'error', reason: 'could not play' });
      });
    };
    const entry = this.playing.get(handle);
    if (entry) entry.unlocker = start;
    this.unlockers.add(start);
    window.addEventListener('pointerdown', start, { capture: true, once: true });
    window.addEventListener('keydown', start, { capture: true, once: true });
  }

  private finish(handle: string, outcome: AudioEndOutcome): void {
    const sound = this.playing.get(handle);
    if (!sound) return;
    if (sound.unlocker && typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', sound.unlocker, true);
      window.removeEventListener('keydown', sound.unlocker, true);
      this.unlockers.delete(sound.unlocker);
    }
    sound.through?.();
    for (const w of sound.watchers) {
      try {
        w(outcome);
      } catch {
        /* ignore */
      }
    }
    this.playing.delete(handle);
    this.finished.set(handle, outcome);
    if (this.finished.size > MAX_FINISHED_OUTCOMES) {
      const oldest = this.finished.keys().next().value;
      if (oldest !== undefined) this.finished.delete(oldest);
    }
  }

  /** Hold one sound where it is. */
  pause(handle: string): { changed: boolean } {
    const sound = this.playing.get(handle);
    if (!sound || sound.held) return { changed: false };
    sound.held = true;
    sound.pausedByHost = false;
    try {
      sound.el.pause();
    } catch {
      /* ignore */
    }
    return { changed: true };
  }

  /** Go on with a sound that `pause` holds, once the container itself is not paused. */
  resume(handle: string): { changed: boolean } {
    const sound = this.playing.get(handle);
    if (!sound?.held) return { changed: false };
    sound.held = false;
    if (this.paused) sound.pausedByHost = true;
    // One that still waits for the first gesture begins with it.
    else if (!sound.unlocker || !this.unlockers.has(sound.unlocker)) this.goOn(handle, sound);
    return { changed: true };
  }

  private goOn(handle: string, sound: PlayingSound): void {
    void sound.el.play().catch((err) => {
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
      if (name === 'NotAllowedError' && sound.el.loop && this.playing.has(handle) && !this.disposed) {
        this.armUnlock(handle, sound.el);
      }
    });
  }

  stop(handle?: string): { stopped: boolean | number } {
    if (!handle) return this.stopAll();
    const sound = this.playing.get(handle);
    if (!sound) return { stopped: false };
    try {
      sound.el.pause();
      sound.el.currentTime = 0;
      sound.el.src = '';
    } catch {
      /* ignore */
    }
    this.finish(handle, { handle, status: 'stopped' });
    return { stopped: true };
  }

  stopAll(): { stopped: number } {
    const count = this.playing.size;
    for (const [handle, { el }] of [...this.playing.entries()]) {
      try {
        el.pause();
        el.src = '';
      } catch {
        /* ignore */
      }
      this.finish(handle, { handle, status: 'stopped' });
    }
    this.playing.clear();
    if (typeof window !== 'undefined') {
      for (const fn of this.unlockers) {
        window.removeEventListener('pointerdown', fn, true);
        window.removeEventListener('keydown', fn, true);
      }
    }
    this.unlockers.clear();
    return { stopped: count };
  }

  stopRemoteSounds(): number {
    let count = 0;
    for (const [handle, sound] of [...this.playing.entries()]) {
      if (!sound.remote) continue;
      try {
        sound.el.pause();
        sound.el.src = '';
      } catch {
        /* ignore */
      }
      this.finish(handle, { handle, status: 'stopped', reason: 'Network permission revoked' });
      count++;
    }
    return count;
  }

  /** Of all the app's sound. */
  get volume(): number {
    return this.masterVolume;
  }

  setVolume(value: unknown): { volume: number } {
    if (typeof value !== 'number' || !Number.isFinite(value)) return { volume: this.masterVolume };
    this.masterVolume = Math.max(0, Math.min(1, value));
    for (const sound of this.playing.values()) {
      sound.el.volume = sound.through ? sound.volume : sound.volume * this.masterVolume;
    }
    this.graph.setVolume(this.masterVolume);
    for (const st of this.streams.values()) {
      this.applyStreamGain(st);
    }
    return { volume: this.masterVolume };
  }

  /** Update one sound without interrupting playback or changing the master mix. */
  setGain(handle: string, value: unknown): { changed: boolean } {
    const sound = this.playing.get(handle);
    if (!sound || typeof value !== 'number' || !Number.isFinite(value)) return { changed: false };
    sound.volume = Math.max(0, Math.min(1, value));
    sound.el.volume = sound.through ? sound.volume : sound.volume * this.masterVolume;
    return { changed: true };
  }

  /** Play one sound faster and higher, or slower and lower: an engine that revs. */
  setRate(handle: string, value: unknown): { changed: boolean } {
    const sound = this.playing.get(handle);
    if (!sound || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return { changed: false };
    // A browser keeps the pitch of speech by itself, which stretches a hum into a warble.
    sound.el.preservesPitch = false;
    sound.el.playbackRate = Math.max(0.25, Math.min(4, value));
    return { changed: true };
  }

  whenEnded(handle: string): Promise<AudioEndOutcome> {
    const done = this.finished.get(handle);
    if (done) return Promise.resolve(done);
    const sound = this.playing.get(handle);
    if (!sound) return Promise.resolve({ handle, status: 'ended', known: false });
    if (sound.watchers.length >= MAX_WATCHERS_PER_SOUND) {
      return Promise.resolve({ handle, status: 'error', reason: 'too many watchers on sound handle' });
    }
    return new Promise((resolve) => {
      sound.watchers.push(resolve);
    });
  }

  setPaused(paused: boolean): void {
    if (this.disposed || this.paused === paused) return;
    this.paused = paused;
    this.graph.setPaused(paused);
    for (const [handle, sound] of this.playing.entries()) {
      try {
        if (paused) {
          if (!sound.el.paused) {
            sound.el.pause();
            sound.pausedByHost = true;
          }
        } else if (sound.pausedByHost) {
          sound.pausedByHost = false;
          this.goOn(handle, sound);
        }
      } catch {
        /* ignore */
      }
    }
    for (const st of this.streams.values()) {
      try {
        if (paused) {
          if (st.ctx.state === 'running') void st.ctx.suspend().catch(() => {});
        } else if (st.ctx.state === 'suspended') {
          void st.ctx.resume().catch(() => {});
          this.armStreamUnlock(st);
        }
      } catch {
        /* ignore */
      }
    }
  }

  private armStreamUnlock(st: ActiveAudioStream): void {
    if (typeof window === 'undefined' || this.disposed || st.unlock) return;
    const unlock = () => {
      if (!this.streams.has(st.id)) {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
        st.unlock = null;
        return;
      }
      if (this.paused) return;
      void st.ctx.resume().catch(() => {});
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      st.unlock = null;
    };
    st.unlock = unlock;
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
  }

  // ---- Gapless Web Audio PCM Streaming (`<AudioStream>`) ----

  openStream(streamId: string, opts: AudioStreamOpenOptions = {}): AudioStreamOpenResult {
    if (this.disposed) return { ok: false, error: 'disposed' };
    const AudioCtx =
      globalThis.AudioContext ||
      (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return { ok: false, error: 'Web Audio unavailable' };
    this.closeStream(streamId);
    if (this.streams.size >= MAX_STREAMS) {
      const oldest = this.streams.keys().next().value;
      if (oldest !== undefined) this.closeStream(oldest);
    }

    const requestedRate = Number(opts.sampleRate) || 48000;
    let ctx: AudioContext;
    try {
      ctx = new AudioCtx({ sampleRate: requestedRate });
    } catch {
      ctx = new AudioCtx();
    }
    const gain = ctx.createGain();
    gain.connect(ctx.destination);

    const st: ActiveAudioStream = {
      id: streamId,
      ctx,
      gain,
      channels: opts.channels === 1 ? 1 : 2,
      format: String(opts.format || 'i16').toLowerCase(),
      bufferMs: Math.max(25, Math.min(500, Number(opts.bufferMs) || 80)),
      muted: Boolean(opts.muted),
      volume:
        typeof opts.volume === 'number' && Number.isFinite(opts.volume)
          ? Math.max(0, Math.min(1, opts.volume))
          : 1,
      cursor: 0,
      nodes: new Set(),
      unlock: null,
    };
    this.applyStreamGain(st);

    if (ctx.state === 'suspended' && typeof window !== 'undefined' && !this.paused) {
      void ctx.resume().catch(() => {});
      this.armStreamUnlock(st);
    } else if (this.paused && ctx.state === 'running') {
      void ctx.suspend().catch(() => {});
    }

    this.streams.set(streamId, st);
    return {
      ok: true,
      sampleRate: ctx.sampleRate,
      channels: st.channels,
      bufferMs: st.bufferMs,
      baseLatency: Number((ctx as AudioContext & { baseLatency?: number }).baseLatency) || 0,
      state: ctx.state,
    };
  }

  private applyStreamGain(st: ActiveAudioStream): void {
    const v = st.muted || this.silent ? 0 : st.volume * this.masterVolume;
    try {
      st.gain.gain.setValueAtTime(v, st.ctx.currentTime);
    } catch {
      st.gain.gain.value = v;
    }
  }

  updateStream(streamId: string, opts: AudioStreamUpdateOptions = {}): void {
    const st = this.streams.get(streamId);
    if (!st) return;
    if (opts.muted !== undefined) st.muted = Boolean(opts.muted);
    if (typeof opts.volume === 'number' && Number.isFinite(opts.volume)) {
      st.volume = Math.max(0, Math.min(1, opts.volume));
    }
    this.applyStreamGain(st);
    if (opts.resume && !this.paused && st.ctx.state === 'suspended') {
      void st.ctx.resume().catch(() => {});
    }
  }

  pushStream(streamId: string, block: AudioStreamBlock | string | null | undefined): void {
    const st = this.streams.get(streamId);
    if (!st || !block || this.disposed || this.paused) return;
    if (st.ctx.state === 'suspended') {
      void st.ctx.resume().catch(() => {});
      if (st.ctx.state === 'suspended') return;
    }

    const obj = typeof block === 'string' ? ({ pcm: block } as AudioStreamBlock) : block;
    const rate = Math.max(8000, Math.min(192000, Number(obj.rate || obj.sampleRate) || st.ctx.sampleRate));
    const channels = obj.channels === 1 ? 1 : obj.channels === 2 ? 2 : st.channels;
    const fmt = String(obj.format || st.format || 'i16').toLowerCase();
    const isFloat = fmt === 'f32' || fmt === 'f32le' || fmt === 'float' || fmt === 'float32';

    let interleavedFloat: ArrayLike<number> | null = null;
    let frameCount = 0;

    if (Array.isArray(obj.samples) && obj.samples.length > 0) {
      frameCount = Math.floor(obj.samples.length / channels);
      if (obj.frames && obj.frames > 0) frameCount = Math.min(frameCount, Math.floor(obj.frames));
      interleavedFloat = obj.samples;
    } else {
      const b64 = obj.pcm || obj.data || '';
      if (!b64 || typeof b64 !== 'string') return;
      const bps = isFloat ? 4 : 2;
      const maxDecodedBytes = Math.ceil(rate * MAX_BLOCK_SECONDS * channels * bps);
      const maxB64Chars = Math.min(MAX_STREAM_B64_CHARS, Math.ceil((maxDecodedBytes * 4) / 3) + 64);
      if (b64.length > maxB64Chars) return;
      const bytes = decodeBase64ToUint8(b64);
      frameCount = Math.floor(bytes.byteLength / (bps * channels));
      if (obj.frames && obj.frames > 0) frameCount = Math.min(frameCount, Math.floor(obj.frames));
      if (frameCount <= 0) return;
      if (frameCount > rate * MAX_BLOCK_SECONDS) frameCount = Math.floor(rate * MAX_BLOCK_SECONDS);
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const total = frameCount * channels;
      const decoded = new Float32Array(total);
      if (isFloat) {
        for (let i = 0; i < total; i++) decoded[i] = dv.getFloat32(i * 4, true);
      } else {
        for (let i = 0; i < total; i++) decoded[i] = dv.getInt16(i * 2, true) / 32768;
      }
      interleavedFloat = decoded;
    }

    if (frameCount <= 0 || !interleavedFloat) return;
    if (frameCount > rate * MAX_BLOCK_SECONDS) frameCount = Math.floor(rate * MAX_BLOCK_SECONDS);

    const now = st.ctx.currentTime;
    const leadSec = st.bufferMs / 1000;
    if (st.cursor < now + 0.005) {
      st.cursor = now + Math.min(leadSec, 0.04);
    }
    if (st.cursor - now > MAX_QUEUED_SECONDS) return;

    let audioBuf: AudioBuffer;
    try {
      audioBuf = st.ctx.createBuffer(channels, frameCount, rate);
    } catch {
      return;
    }
    for (let ch = 0; ch < channels; ch++) {
      const dst = audioBuf.getChannelData(ch);
      for (let f = 0; f < frameCount; f++) {
        const raw = Number(interleavedFloat[f * channels + ch]);
        dst[f] = Number.isFinite(raw) ? (raw < -1 ? -1 : raw > 1 ? 1 : raw) : 0;
      }
    }

    const src = st.ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(st.gain);
    st.nodes.add(src);
    src.onended = () => {
      st.nodes.delete(src);
    };
    src.start(st.cursor);
    st.cursor += frameCount / rate;
  }

  closeStream(streamId: string): void {
    const st = this.streams.get(streamId);
    if (!st) return;
    this.streams.delete(streamId);
    if (st.unlock && typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', st.unlock, true);
      window.removeEventListener('keydown', st.unlock, true);
    }
    for (const node of st.nodes) {
      try {
        node.stop();
      } catch {
        /* ignore */
      }
    }
    st.nodes.clear();
    try {
      void st.ctx.close();
    } catch {
      /* ignore */
    }
  }

  silence(): void {
    this.stopAll();
    this.graph.silence();
    for (const id of [...this.streams.keys()]) {
      this.closeStream(id);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.silence();
  }
}
