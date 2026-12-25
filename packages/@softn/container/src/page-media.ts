/**
 * The `<audio>` and `<video>` elements of an app's page, played as its script asks and
 * followed for it: the page's side of guest-media.ts.
 *
 * What an element plays is set as any attribute of the app's is, by the host's rule
 * (host-policy.ts). A browser lets one sound only once the person has used the page, and says
 * so to the script. While the app is not on screen what plays waits, and it ends with the page:
 * that holds for every element there is, whether the app's script has a use for it or not.
 */
import type { MediaOp } from './types';

/** What an app hears of: what the browser says of its elements by itself. */
const HEARD = [
  'play', 'playing', 'pause', 'ended', 'timeupdate', 'loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough',
  'durationchange', 'volumechange', 'ratechange', 'seeking', 'seeked', 'waiting', 'stalled', 'emptied', 'error',
] as const;

interface Followed {
  id: number;
  /** As loud as the app has it, before the volume of all its sound. */
  volume: number;
  /** The last the app asked, and this side has done. */
  seen: number;
  /** It is on no page, and the app plays it. */
  apart: boolean;
  /** The app has let go of it: it is followed till it falls silent. */
  gone: boolean;
  /** Paused by the page while the app is not on screen, which is not the app's to hear of. */
  held: boolean;
  /** As the app has it: where nobody listens, the element is silent all the same. */
  muted: boolean;
  /** Makes the element as loud as it is to be. */
  loud: () => void;
  stop: () => void;
}

export interface PageMediaParams {
  nodeById: (id: number) => Node | undefined;
  tell: (type: string, props: Record<string, unknown>) => void;
  /** An element that is on no page and which nobody has any more: it is no node of the app's from now on. */
  drop: (id: number) => void;
  /** Nobody listens. */
  silent?: boolean;
}
/** What an element was set to that is no attribute, for the one that takes its place. */
interface Left { volume: number; muted: boolean; rate: number }
const MAX_LEFT = 1024;

/** Elements that play through the app's Web Audio, at the end of which the volume of all its sound is. */
const through = new WeakSet<HTMLMediaElement>();
const louder = new WeakMap<HTMLMediaElement, () => void>();
export function playsThrough(el: HTMLMediaElement): void {
  through.add(el);
  louder.get(el)?.();
}

export class PageMedia {
  private readonly followed = new Map<HTMLMediaElement, Followed>();
  /** The app's script has a use for its elements: it is told of them. */
  private watching = false;
  private paused = false;
  /** Of all the app's sound: softn.audio.setVolume(). */
  private volume = 1;
  private readonly left = new Map<number, Left>();

  constructor(private readonly p: PageMediaParams) {}

  /** Those of the page as it was written. */
  adoptAll(nodes: Iterable<[number, Node]>): void {
    for (const [at, node] of nodes) if (node instanceof HTMLMediaElement) this.adopt(at, node);
  }

  /** An element of the app's is on the page, or is told of apart from it. */
  adopt(id: number, el: HTMLMediaElement): void {
    if (this.followed.has(el)) return;
    const one: Followed = { id, volume: el.volume, seen: 0, apart: false, gone: false, held: false, muted: el.muted || el.hasAttribute('muted'), loud: () => undefined, stop: () => undefined };
    const all = (): number => (through.has(el) ? 1 : this.volume);
    one.loud = () => { if (el.volume !== one.volume * all()) el.volume = one.volume * all(); };
    louder.set(el, one.loud);
    const before = this.left.get(id);
    this.left.delete(id);
    if (before) {
      one.volume = before.volume;
      el.playbackRate = before.rate;
      one.muted = before.muted;
    }
    one.loud();
    el.muted = this.p.silent ? true : one.muted;
    const say = (event: Event): void => {
      if (one.gone) {
        if (el.paused || el.ended) this.leave(el, one);
        return;
      }
      if (one.held && (event.type === 'pause' || event.type === 'play' || event.type === 'playing')) {
        // One that was held as it began still says that it plays.
        if (event.type === 'playing' && !this.paused) one.held = false;
        return;
      }
      if (this.paused && event.type === 'play') this.hold(el, one);
      if (!this.p.silent) one.muted = el.muted;
      // With its own controls the person may set it too.
      if (event.type === 'volumechange' && all() > 0 && Math.abs(el.volume - one.volume * all()) > 0.001) one.volume = Math.min(1, el.volume / all());
      if (this.watching) this.p.tell('softn:media', { id: one.id, type: event.type, state: stateOf(el, one) });
    };
    for (const type of HEARD) el.addEventListener(type, say);
    one.stop = () => { for (const type of HEARD) el.removeEventListener(type, say); };
    this.followed.set(el, one);
    if (this.paused && !el.paused) this.hold(el, one);
  }

  /** What the app gave an element to play, in its own words: the address it has is the page's. */
  private readonly sources = new WeakMap<HTMLMediaElement, string | null>();
  given(el: HTMLMediaElement, src: string | null): void {
    this.sources.set(el, src);
  }

  has(el: HTMLMediaElement): boolean {
    return this.followed.has(el);
  }

  /** One that is on no page, and which plays or which the app plays there: what else is on none is let go of. */
  keeps(node: Node): boolean {
    const one = this.followed.get(node as HTMLMediaElement);
    return one !== undefined && (one.apart || !(node as HTMLMediaElement).paused);
  }

  release(el: HTMLMediaElement): void {
    const one = this.followed.get(el);
    if (!one) return;
    one.stop();
    this.followed.delete(el);
    if (!one.gone && (one.volume !== 1 || el.playbackRate !== 1 || one.muted)) {
      if (this.left.size >= MAX_LEFT) this.left.delete(this.left.keys().next().value as number);
      this.left.set(one.id, { volume: one.volume, muted: one.muted, rate: el.playbackRate });
    }
    // One that would begin by itself once it has come does not.
    el.autoplay = false;
    if (!el.paused) el.pause();
  }

  /** Nobody has it any more, and it is silent. A browser gives a page only so many players: it lets go of its own with what it plays. */
  private leave(el: HTMLMediaElement, one: Followed): void {
    this.release(el);
    this.p.drop(one.id);
    el.removeAttribute('src');
    el.replaceChildren();
    el.load();
  }

  setVolume(volume: number): void {
    this.volume = volume;
    for (const one of this.followed.values()) one.loud();
  }

  take(op: MediaOp, nodes: Iterable<[number, Node]>): void {
    const [, id, what, seen, value] = op;
    if (what === 'watch') {
      if (this.watching) return;
      this.watching = true;
      this.adoptAll(nodes);
      return;
    }
    const el = this.p.nodeById(id);
    if (!(el instanceof HTMLMediaElement)) {
      // Not one the page has a place for: an app that waits for it to play is told.
      if (what === 'play') this.p.tell('softn:media', { id, play: seen, no: 'NotSupportedError', why: 'The element has no supported sources.' });
      return;
    }
    if (what === 'gone') {
      this.left.delete(id);
      const left = this.followed.get(el);
      // What is on the page is there for the person, whoever has it.
      if (!left || el.isConnected) return;
      // Nobody can stop it any more. It plays to its end, as in a browser, and goes round no more.
      Object.assign(left, { gone: true, apart: false });
      el.loop = false;
      if (el.paused || el.ended) this.leave(el, left);
      return;
    }
    this.adopt(id, el);
    const one = this.followed.get(el);
    if (!one) return;
    Object.assign(one, { seen, apart: !el.isConnected });
    const number = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    try {
      if (what === 'play') this.play(el, one, seen);
      else if (what === 'pause') { one.held = false; el.pause(); }
      else if (what === 'load') el.load();
      else if (what === 'time') el.currentTime = Math.max(0, number);
      else if (what === 'volume') { one.volume = Math.max(0, Math.min(1, number)); one.loud(); }
      else if (what === 'muted') { one.muted = value === true; if (!this.p.silent) el.muted = one.muted; }
      else if (what === 'rate') el.playbackRate = Math.max(0, Math.min(16, number));
    } catch {
      // A rate this browser does not play at: it goes on as it was.
    }
  }

  private play(el: HTMLMediaElement, one: Followed, asked: number): void {
    const answer = (no?: unknown): void => this.p.tell('softn:media', {
      id: one.id, play: asked, state: stateOf(el, one),
      ...(no === undefined ? {} : { no: no instanceof Error || no instanceof DOMException ? no.name : 'AbortError', why: no instanceof Error || no instanceof DOMException ? no.message : '' }),
    });
    // An address that names nothing of the app's, or that it may not play from: the page was given none, and would wait for one.
    if (this.sources.get(el) && !el.hasAttribute('src')) {
      answer(new DOMException('Failed to load because no supported source was found.', 'NotSupportedError'));
      this.p.tell('softn:media', { id: one.id, type: 'error', state: { ...stateOf(el, one), error: 4 } });
      return;
    }
    if (this.paused) { one.held = true; answer(); return; }
    // What jsdom and an old browser answer is no promise.
    void Promise.resolve(el.play()).then(() => answer(), answer);
  }

  private hold(el: HTMLMediaElement, one: Followed): void {
    one.held = true;
    el.pause();
  }

  /** The app is not on screen, or is again. */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    for (const [el, one] of this.followed) {
      if (paused && !el.paused) this.hold(el, one);
      else if (!paused && one.held) void Promise.resolve(el.play()).catch(() => { one.held = false; });
    }
  }

  /** All of them fall silent for good: the app is stopped, or its page is gone. */
  dispose(): void {
    for (const el of [...this.followed.keys()]) this.release(el);
    this.left.clear();
  }
}

function stateOf(el: HTMLMediaElement, one: Followed): Record<string, unknown> {
  const { duration } = el;
  return {
    seen: one.seen, paused: el.paused && !one.held, ended: el.ended, time: el.currentTime, moves: !el.paused && el.readyState > 2 && !el.seeking, seeking: el.seeking,
    duration: Number.isFinite(duration) ? duration : null, endless: duration === Infinity, ready: el.readyState, error: el.error?.code ?? 0,
    volume: one.volume, muted: one.muted, rate: el.playbackRate,
    width: el instanceof HTMLVideoElement ? el.videoWidth : 0, height: el instanceof HTMLVideoElement ? el.videoHeight : 0,
  };
}
