/** An app's `<audio>` and `<video>`, as its script plays them (compared with a browser in e2e/tests/web-audio.spec.ts): what the page keeps to itself. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageMedia, playsThrough } from '../src/page-media';
import type { MediaOp } from '../src/types';

let playing: Set<HTMLMediaElement>;
let refuses: string | null;
beforeEach(() => {
  playing = new Set();
  refuses = null;
  const proto = HTMLMediaElement.prototype;
  vi.spyOn(proto, 'play').mockImplementation(function (this: HTMLMediaElement) {
    if (refuses) return Promise.reject(new DOMException('not yet', refuses));
    playing.add(this); this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing'));
    return Promise.resolve();
  });
  vi.spyOn(proto, 'pause').mockImplementation(function (this: HTMLMediaElement) { if (playing.delete(this)) this.dispatchEvent(new Event('pause')); });
  vi.spyOn(proto, 'load').mockImplementation(() => undefined);
  vi.spyOn(proto, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) { return !playing.has(this); });
});
afterEach(() => { vi.restoreAllMocks(); });
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function page(more: { silent?: boolean } = {}) {
  const el = document.createElement('audio');
  document.body.append(el);
  const nodes = new Map<number, Node>([[4, el], [5, document.createElement('p')]]);
  const told: Array<Record<string, unknown>> = [];
  const media = new PageMedia({ nodeById: (id) => nodes.get(id), drop: (id) => nodes.delete(id), tell: (_type, props) => told.push(props), ...more });
  const ask = (...op: unknown[]): void => media.take(['media', ...op] as unknown as MediaOp, nodes);
  return { el, nodes, media, told, ask, types: () => told.map((one) => one.type ?? (one.no ? `no ${String(one.no)}` : 'yes')) };
}

describe('an element of the app\'s', () => {
  it('says nothing for an app that has no use for it', () => {
    const p = page();
    p.media.adopt(4, p.el);
    p.el.dispatchEvent(new Event('ended'));
    expect(p.told).toEqual([]);
  });

  it('waits with the app and ends with it whether the app\'s script has a use for it or not', async () => {
    const p = page();
    // On the page as it was written, and it begins by itself once it has come, though the app is not on screen by then.
    p.media.adoptAll(p.nodes);
    p.media.setPaused(true);
    p.el.loop = p.el.autoplay = true;
    await p.el.play();
    expect(playing.size).toBe(0);
    p.media.setPaused(false);
    await settle();
    expect([playing.size, p.told]).toEqual([1, []]);
    p.media.dispose();
    expect([playing.size, p.el.autoplay]).toEqual([0, false]);
    // Opened while the app is not on screen, one that plays already.
    const later = page();
    await later.el.play();
    later.media.setPaused(true);
    later.media.adopt(4, later.el);
    expect(playing.size).toBe(0);
    later.media.dispose();
  });

  it('that is made anew for the app is as loud as the one before it', () => {
    const p = page();
    p.ask(0, 'watch', 0, null); p.ask(4, 'volume', 1, 0.2); p.ask(4, 'rate', 2, 1.5); p.ask(4, 'muted', 3, true);
    p.media.release(p.el);
    const again = document.createElement('audio');
    p.media.adopt(4, again);
    expect([again.volume, again.playbackRate, again.muted]).toEqual([0.2, 1.5, true]);
    // Not another's.
    const other = document.createElement('audio');
    p.media.adopt(9, other);
    expect([other.volume, other.muted]).toEqual([1, false]);
    p.media.dispose();
  });

  it('is not heard where nobody listens, and the app reads what it set', () => {
    const p = page({ silent: true });
    p.ask(0, 'watch', 0, null); p.ask(4, 'muted', 1, false);
    expect(p.el.muted).toBe(true);
    p.el.dispatchEvent(new Event('timeupdate'));
    expect(p.told.at(-1)).toMatchObject({ state: { muted: false } });
    p.media.dispose();
  });

  it('plays when asked, and says how it went', async () => {
    const p = page();
    p.ask(0, 'watch', 0, null);
    p.el.src = 'blob:x'; p.ask(4, 'play', 1, null);
    await settle();
    expect(p.types()).toEqual(['play', 'playing', 'yes']);
    expect(p.told.at(-1)).toMatchObject({ id: 4, play: 1, state: { seen: 1, paused: false } });
    refuses = 'NotAllowedError'; p.ask(4, 'play', 2, null);
    await settle();
    expect(p.types().at(-1)).toBe('no NotAllowedError');
    // What is no element of the kind, or is on no page the app has.
    p.ask(5, 'play', 1, null); p.ask(77, 'play', 1, null); p.ask(5, 'pause', 2, null);
    expect(p.types().slice(-2)).toEqual(['no NotSupportedError', 'no NotSupportedError']);
  });

  it('that was given an address the page does not play from says so, and does not wait for ever', async () => {
    const p = page();
    p.ask(0, 'watch', 0, null);
    p.media.given(p.el, 'https://elsewhere.example/a.mp3');
    p.ask(4, 'play', 1, null);
    await settle();
    expect(p.types()).toEqual(['no NotSupportedError', 'error']);
    expect(playing.size).toBe(0);
  });

  it('waits while the app is not on screen, which it is not told, and ends with the page', async () => {
    const p = page();
    p.ask(0, 'watch', 0, null);
    p.el.src = 'blob:x'; p.ask(4, 'play', 1, null);
    await settle();
    const before = p.told.length;
    p.media.setPaused(true);
    expect([playing.size, p.told.length]).toEqual([0, before]);
    p.media.setPaused(false);
    await settle();
    expect([playing.size, p.told.length]).toEqual([1, before]);
    p.media.dispose();
    expect([playing.size, p.told.length]).toEqual([0, before]);
  });

  it('has nothing to play any more once the app has let go of it: a page has only so many players', async () => {
    const p = page();
    // One on the page is the person's as well, and stays.
    p.el.src = 'blob:x'; p.ask(4, 'watch', 0, null); await p.el.play();
    p.ask(4, 'gone', 0, null);
    expect([p.nodes.has(4), p.el.hasAttribute('src')]).toEqual([true, true]);
    p.media.setPaused(true);
    expect(playing.size).toBe(0);
    p.media.setPaused(false);
    p.el.remove();
    p.ask(4, 'gone', 0, null);
    expect(p.nodes.has(4)).toBe(true);
    p.el.pause();
    expect([p.nodes.has(4), p.el.hasAttribute('src'), p.media.has(p.el)]).toEqual([false, false, false]);
  });

  it('follows the volume of all the app\'s sound, and says its own', () => {
    const p = page();
    p.ask(0, 'watch', 0, null); p.ask(4, 'volume', 1, 0.5);
    p.media.setVolume(0.2);
    expect(p.el.volume).toBeCloseTo(0.1);
    p.el.dispatchEvent(new Event('volumechange'));
    expect((p.told.at(-1)!.state as { volume: number }).volume).toBe(0.5);
    // Set by the person, with its own controls.
    p.el.volume = 0.2; p.el.dispatchEvent(new Event('volumechange'));
    expect((p.told.at(-1)!.state as { volume: number }).volume).toBeCloseTo(1);
    // Through the app's Web Audio it goes at the end of that.
    playsThrough(p.el);
    expect(p.el.volume).toBeCloseTo(1);
    const later = document.createElement('audio');
    p.media.adopt(9, later);
    expect(later.volume).toBeCloseTo(0.2);
  });

  it('is looked for once, however often an app asks to be told', () => {
    const p = page();
    let looked = 0;
    const nodes = { [Symbol.iterator]: () => { looked++; return p.nodes[Symbol.iterator](); } };
    for (let i = 0; i < 100; i++) p.media.take(['media', 0, 'watch', 0, null] as unknown as MediaOp, nodes);
    expect(looked).toBe(1);
  });

  it('is let go of with the app\'s own, once it is silent', async () => {
    const p = page();
    p.el.remove();
    p.ask(0, 'watch', 0, null);
    p.el.src = 'blob:x'; p.el.loop = true; p.ask(4, 'play', 1, null);
    await settle();
    expect(p.media.keeps(p.el)).toBe(true);
    p.ask(4, 'gone', 0, null);
    expect([p.el.loop, playing.size, p.media.keeps(p.el)]).toEqual([false, 1, true]);
    p.el.pause();
    expect(p.media.keeps(p.el)).toBe(false);
  });
});
