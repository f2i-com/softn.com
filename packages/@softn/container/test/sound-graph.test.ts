/**
 * What an app's Web Audio may have of the page it is shown in, and what it is told. That it
 * sounds as in a browser is compared with one (e2e/tests/web-audio.spec.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';
import { HostAudioController } from '../src/audio-host';
import { SoundGraph } from '../src/sound-graph';
import type { SoundBytes, SoundOp } from '../src/sound-nodes';
import { WorkerSound } from '../src/worker-sound';
import { browser, contexts, FakeBuffer, useSound } from './fake-sound';

const settle = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const text = (floats: number[]): string => Buffer.from(new Float32Array(floats).buffer).toString('base64');

function graph(more: Partial<ConstructorParameters<typeof SoundGraph>[0]> = {}) {
  const told: Array<Record<string, unknown[]>> = [];
  const said: string[] = [];
  const it = new SoundGraph({ tell: (news) => told.push(news), warn: (line) => said.push(line), ...more });
  const take = (...ops: unknown[][]): void => it.take(ops.map((op) => ['sound', ...op] as SoundOp), () => undefined);
  const states = (): unknown[] => told.flatMap((news) => news.s ?? []).map((one) => (one as unknown[])[1]);
  return { it, take, told, said, states, of: (key: string) => told.flatMap((news) => news[key] ?? []) };
}
/** Context 1, whose destination is 2 and whose listener is 3. */
const OPEN = ['context', 1, 2, 3, 48000, 'interactive'];

beforeEach(() => { document.body.innerHTML = ''; useSound(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('what an app asks of the page', () => {
  it('is done, in its order, and ends told once', async () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'Oscillator'], ['node', 1, 5, 'Gain'], ['set', 4, 'type', 'square'], ['param', 5, 'gain', 'setValueAtTime', 0.5, 1], ['link', 4, 5, 0, 0], ['link', 5, 2, 0, 0], ['start', 4, 0.02]);
    const [volume, oscillator, gain] = contexts[0].made;
    expect([oscillator.type, gain.gain.asked, oscillator.asked]).toEqual(['square', [['set', 0.5, 1]], [['connect', gain, 0, 0], ['start', 0.02]]]);
    expect(gain.asked).toEqual([['connect', volume, 0, 0]]);
    oscillator.onended!(); oscillator.onended!();
    await settle(20);
    expect(g.of('e')).toEqual([4]);
    expect(g.states()).toContain('running');
    expect(g.said).toEqual([]);
    g.it.silence();
  });

  it('is only what a list names: no other method, property, kind or number reaches the browser', () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'Oscillator'], ['node', 1, 5, 'Gain']);
    const made = contexts[0].made.length;
    const oscillator = contexts[0].made[1];
    g.take(
      ['node', 1, 6, 'constructor'], ['node', 1, 7, '__proto__'], ['node', 1, 8, 'MediaStreamAudioSource'],
      ['set', 4, 'onended', 'x'], ['set', 4, 'type', 'custom'], ['set', 4, 'constructor', 'x'], ['set', 2, 'gain', 1],
      ['param', 5, 'gain', 'constructor', 1], ['param', 5, 'gain', 'setValueAtTime', Infinity, 1], ['param', 5, 'gain', 'setValueAtTime', '1', 1], ['param', 5, 'context', 'value', 1],
      ['start', 5, 0], ['stop', 5, 0], ['start', 2, 0], ['start', 99, 0], ['link', 4, 99, 0, 0], ['cut', 4, 99, -1, -1], ['nothing', 1], ['state', 99, 'close', 1]
    );
    expect(contexts[0].made).toHaveLength(made);
    expect([oscillator.type, contexts[0].made[2].gain.asked, contexts[0].made[2].asked, oscillator.asked]).toEqual(['', [], [], []]);
    expect(g.said.join()).toContain('an AudioParam has no "constructor"');
    // Said once each, whatever a loop of the app's asks.
    const lines = g.said.length;
    for (let i = 0; i < 50; i++) g.take(['set', 4, 'type', 'custom']);
    expect(g.said).toHaveLength(lines);
    g.it.silence();
  });

  it('is counted: contexts, nodes, and the samples of buffers and delays', async () => {
    const g = graph();
    for (let i = 0; i < 12; i++) g.take(['context', 100 + i * 3, 101 + i * 3, 102 + i * 3, 48000, 'playback']);
    expect(contexts).toHaveLength(6);
    // Closed and made again in one turn, as fast as an app can say it.
    for (let i = 0; i < 40; i++) g.take(['state', 100, 'close', 1], ['context', 100, 101, 102, 48000, 'playback']);
    expect(contexts.length).toBeLessThanOrEqual(12);
    await settle();
    g.it.silence();
    g.take(OPEN);
    for (let i = 0; i < 17_000; i++) g.take(['node', 1, 10 + i, 'Gain']);
    expect(contexts.at(-1)!.made.length).toBeLessThanOrEqual(16_384);
    g.it.silence();
    await settle();
    g.take(OPEN);
    for (let i = 0; i < 40; i++) g.take(['node', 1, 10 + i, 'Delay', [170]]);
    expect(contexts.at(-1)!.made.filter((one) => one.kind === 'delay')).toHaveLength(8);
    // Let go of, there is room again.
    g.take(['gone', 10], ['node', 1, 90, 'Delay', [170]]);
    expect(contexts.at(-1)!.made.filter((one) => one.kind === 'delay')).toHaveLength(9);
    expect(g.said.join('\n')).toMatch(/contexts at a time[\s\S]*nodes at a time[\s\S]*more sound than there is room for/);
    g.it.silence();
  });

  it('never sounds, and is told so: a source that cannot be started has ended', async () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'Oscillator']);
    contexts[0].made[1].start = () => { throw new RangeError('no'); };
    g.take(['start', 4, 0], ['start', 77, 0]);
    await settle(20);
    expect(g.of('e')).toEqual([4, 77]);
    g.it.silence();
  });
});

describe('the page has the last word', () => {
  it('an app that is not on screen is silent, is not told so, and goes on after', async () => {
    const g = graph();
    g.take(OPEN);
    await settle();
    const before = g.told.length;
    g.it.setPaused(true);
    await settle();
    expect(contexts[0].state).toBe('suspended');
    expect(g.told).toHaveLength(before);
    g.it.setPaused(false);
    await settle();
    expect(contexts[0].state).toBe('running');
    // One the app suspended itself stays so.
    g.take(['state', 1, 'suspend', 9]);
    await settle();
    expect(g.of('r')).toContainEqual([9]);
    g.it.setPaused(true); g.it.setPaused(false);
    await settle();
    expect(contexts[0].state).toBe('suspended');
    g.it.silence();
  });

  it('a sound waits for the person, and begins with their first click', async () => {
    browser.lets = false;
    const g = graph();
    g.take(OPEN, ['state', 1, 'resume', 7]);
    await settle();
    expect([contexts[0].state, g.of('r')]).toEqual(['suspended', []]);
    browser.lets = true;
    window.dispatchEvent(new Event('pointerdown'));
    await settle();
    expect([contexts[0].state, g.of('r')]).toEqual(['running', [[7]]]);
    const listens = vi.spyOn(contexts[0], 'resume');
    window.dispatchEvent(new Event('pointerdown'));
    expect(listens).not.toHaveBeenCalled();
    g.it.silence();
  });

  it('it follows softn.audio.setVolume(), and is nothing where nobody listens', () => {
    const audio = new HostAudioController();
    audio.graph.take([['sound', ...OPEN] as SoundOp], () => undefined);
    audio.setVolume(0.25);
    expect(contexts[0].made[0].gain.asked).toEqual([['toward', 0.25, 0, 0.01]]);
    audio.dispose();
    expect(graph({ silent: true }).take(OPEN)).toBeUndefined();
    expect(contexts[1].made[0].gain.value).toBe(0);
  });

  it('a page that is gone sounds no more, and what it waited for is told to nobody', async () => {
    const kept: number[] = [];
    const g = graph({ keep: (id) => kept.push(id) });
    g.take(OPEN, ['offline', 4, 5, 6, 1, 100, 48000], ['render', 4, 20, 1]);
    g.it.bytes({ what: 'decode', id: 21, rate: 48000, keep: true, bytes: new Uint8Array(20) });
    g.it.silence();
    await settle(20);
    expect([contexts[0].state, g.told, kept]).toEqual(['closed', [], []]);
    // What it is asked next is another page's.
    g.take(OPEN);
    await settle();
    expect(g.states()).toEqual(expect.arrayContaining(['running']));
    g.it.silence();
  });
});

describe('samples', () => {
  it('a file and a rendering are told of with the samples before them; what is no file, with an error', async () => {
    const order: string[] = [];
    const g = graph({ keep: (id, channels) => order.push(`keep ${id} ${channels.length}x${channels[0].length}`), tell: (news) => order.push(JSON.stringify(news)) });
    g.it.bytes({ what: 'decode', id: 1, rate: 44100, keep: true, bytes: new Uint8Array(20) });
    g.it.bytes({ what: 'decode', id: 2, rate: 44100, keep: false, bytes: new Uint8Array(20) });
    g.it.bytes({ what: 'decode', id: 3, rate: 44100, keep: true, bytes: new Uint8Array(3) });
    await settle(20);
    expect(order).toEqual(['keep 1 1x4', '{"d":[[1,1,4,44100]]}', '{"d":[[2,1,4,44100]]}', '{"r":[[3,"EncodingError","Unable to decode audio data"]]}']);
    g.it.silence();
  });

  it('cross the Worker once, however often they are played, and again when the app changes them', () => {
    const sent: SoundBytes[] = [];
    const worker = new WorkerSound((data) => sent.push(data));
    expect(worker.call(['buffer', 5, 1, 3, 48000])).toBe(true);
    expect([worker.call(['samples', 5, 0, 0, text([1, 2, 3])]), worker.call(['samples', 5, 0, 0, text([1, 2, 3])]), worker.call(['samples', 5, 0, 0, text([1, 2, 4])])]).toEqual([true, false, true]);
    expect(sent.map((one) => (one.what === 'samples' ? [...one.samples] : one.what))).toEqual(['buffer', [1, 2, 3], [1, 2, 4]]);
    // Not of a buffer it was not told of, and nothing for what is no number.
    expect([worker.call(['samples', 6, 0, 0, text([1])]), worker.call(['samples', 'x', 0, 0, text([1])]), worker.call(['what'])]).toEqual([null, null, null]);
  });

  it('kept for the app are given once and let go of, and none are given that were not kept', () => {
    const worker = new WorkerSound(() => undefined);
    worker.keep(9, [new Float32Array([1, 2, 3]), new Float32Array([4, 5, 6])]);
    expect([worker.call(['read', 9, 0, 0, 2]), worker.call(['read', 9, 0, 2, 2])]).toEqual([text([1, 2]), text([3])]);
    expect([worker.call(['read', 9, 0, 0, 2]), worker.call(['read', 9, 1, 0, 3]), worker.call(['read', 9, 1, 0, 3]), worker.call(['read', 8, 0, 0, 1])]).toEqual([null, text([4, 5, 6]), null, null]);
  });

  it('of a file come in pieces, and a file too large is none', () => {
    const sent: SoundBytes[] = [];
    const worker = new WorkerSound((data) => sent.push(data));
    const piece = (from: number): string => Buffer.from([from, from + 1, from + 2]).toString('base64');
    worker.call(['decode', 3, 48000, 1, 6, 0, piece(0)]);
    expect(sent).toEqual([]);
    worker.call(['decode', 3, 48000, 1, 6, 3, piece(3)]);
    worker.call(['decode', 4, 48000, 0, 2 ** 31, 0, piece(0)]);
    expect(sent).toEqual([{ what: 'decode', id: 3, rate: 48000, keep: true, bytes: new Uint8Array([0, 1, 2, 3, 4, 5]) }]);
    worker.call(['decode', 4, 48000, 0, 2 ** 31, 2 ** 31 - 3, piece(0)]);
    expect(sent[1]).toMatchObject({ id: 4, bytes: new Uint8Array(0) });
  });
});

describe('in an app', () => {
  const ENGINES = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'dist', 'runtime', 'engines');
  async function open(script: string) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const said: string[] = [];
    const handle = await mountSoftNContainer(host, {
      isolation: 'inline', permissionMode: 'deny', onConsole: (level, line) => said.push(`${level}: ${line}`), onError: (error) => said.push(`error: ${error.message}`),
      engineWasm: { lite: path.join(ENGINES, 'zipp-javascript-lite.wasm'), javascript: path.join(ENGINES, 'zipp-javascript.wasm') },
      source: { 'index.html': `<!doctype html><html><body><pre id="out"></pre><script>var say = function (x) { document.getElementById('out').textContent += x + ' '; };\n${script}</script></body></html>` },
    });
    return { handle, said, out: () => handle.shadowRoot.querySelector('#out')!.textContent!.trim() };
  }

  it('its sound ends with it, and one it stops itself is stopped at once', async () => {
    const app = await open(`var c = new AudioContext(), o = c.createOscillator(); o.connect(c.destination); o.start(); c.resume().then(function () { say(c.state); });`);
    await vi.waitFor(() => expect(app.out()).toBe('running'));
    expect(contexts[0].made[1].asked.map((one) => one[0])).toEqual(['connect', 'start']);
    app.handle.setActive?.(false);
    await vi.waitFor(() => expect(contexts[0].state).toBe('suspended'));
    app.handle.setActive?.(true);
    await vi.waitFor(() => expect(contexts[0].state).toBe('running'));
    app.handle.dispose();
    await vi.waitFor(() => expect(contexts[0].state).toBe('closed'));
    expect(app.said).toEqual([]);
  });

  it('the samples of a file it reads are there, and those it writes are sent', async () => {
    const app = await open(`var c = new AudioContext();
      c.decodeAudioData(new ArrayBuffer(16)).then(function (b) { var d = b.getChannelData(0); say(b.length + ':' + d.length); d[0] = 0.5; var s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(); say('played'); });
      c.decodeAudioData(new ArrayBuffer(2)).catch(function (e) { say(e.name); });`);
    await vi.waitFor(() => expect(app.out()).toBe('4:4 played EncodingError'));
    await vi.waitFor(() => expect((contexts[0].made[1].buffer as FakeBuffer).getChannelData(0)[0]).toBe(0.5));
    app.handle.dispose();
  });

  it('a sound it makes and plays in one go is found', async () => {
    const found: boolean[] = [];
    vi.spyOn(HostAudioController.prototype, 'play').mockImplementation(async function (this: HostAudioController, src) {
      const { resolveRuntimeBlobUrl } = this as unknown as { resolveRuntimeBlobUrl: (id: string) => string | undefined };
      found.push(Boolean(resolveRuntimeBlobUrl(String(src).split('/').pop()!)));
      return { played: true, handle: 'a' };
    });
    // The second is asked for once the part that plays is here, and waits for nothing else.
    const app = await open(`function go() { return new Audio(URL.createObjectURL(new Blob([new Uint8Array(64)], { type: 'audio/wav' }))).play().then(function () { say('played'); }); }
      go().then(function () { setTimeout(go, 0); });`);
    await vi.waitFor(() => expect(app.out()).toBe('played played'));
    expect(found).toEqual([true, true]);
    app.handle.dispose();
  });

  it('a value it schedules reads as it will be heard, before the page has said anything', async () => {
    const app = await open(`var c = new OfflineAudioContext(1, 100, 48000), g = c.createGain().gain, live = new AudioContext(), p = live.createGain().gain;
      g.value = 0.25; say(g.value); say(g.defaultValue); p.setValueAtTime(3, 0); say(p.value); p.linearRampToValueAtTime(1, 0); say(p.value);
      p.setValueCurveAtTime([0, 1], 5, 1); try { p.setValueAtTime(1, 5.5); } catch (e) { say(e.name); }
      say(live.state + live.currentTime + live.sampleRate + typeof live.audioWorklet);`);
    await vi.waitFor(() => expect(app.out()).toBe('0.25 1 3 1 NotSupportedError suspended048000undefined'));
    app.handle.dispose();
  });
});
