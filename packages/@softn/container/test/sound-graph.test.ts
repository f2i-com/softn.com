/**
 * What an app's Web Audio may have of the page it is shown in, and what it is told. That it
 * sounds as in a browser is compared with one (e2e/tests/web-audio.spec.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';
import { HostAudioController } from '../src/audio-host';
import { PageMedia } from '../src/page-media';
import { SoundGraph } from '../src/sound-graph';
import type { SoundBytes, SoundOp } from '../src/sound-nodes';
import { WorkerSound } from '../src/worker-sound';
import { browser, buffers, contexts, FakeBuffer, FakeOffline, held, useSound, waves } from './fake-sound';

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
    for (let i = 0; i < 60; i++) g.take(['state', 100, 'close', 1], ['context', 100, 101, 102, 48000, 'playback']);
    expect(contexts.length).toBeLessThanOrEqual(6 + 24);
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

describe('what takes room', () => {
  const made = (kind: string): number => contexts.at(-1)!.made.filter((one) => one.kind === kind).length;

  it('has a number of its own: a context made over another would leave one that nobody can stop', () => {
    const g = graph();
    for (let i = 0; i < 12; i++) g.take(OPEN);
    expect(contexts).toHaveLength(1);
    g.take(['node', 1, 4, 'Oscillator'], ['start', 4, 0], ['node', 1, 4, 'Gain'], ['node', 1, 1, 'Gain'], ['context', 7, 7, 8, 48000, 'playback'], ['offline', 9, 2, 10, 1, 100, 48000]);
    g.it.bytes({ what: 'buffer', id: 4, channels: 1, length: 8, rate: 48000 });
    expect([contexts.length, contexts[0].made.length]).toEqual([1, 2]);
    expect(g.said.join()).toContain('stands for something already');
    g.it.silence();
  });

  it('is over when the app lets go of what sounds, and counts while something goes on through it', () => {
    const g = graph();
    g.take(OPEN);
    // A sound the app forgets: it would play for ever, and any number of them could.
    g.take(['node', 1, 4, 'Oscillator'], ['start', 4, 0], ['gone', 4], ['node', 1, 5, 'Oscillator'], ['gone', 5]);
    expect(contexts[0].made.slice(1).map((one) => one.asked.map(([what]) => what))).toEqual([['start', 'stop', 'disconnect'], []]);
    // 170 s of delay: eight and no more, whether the app remembers them or not, while a source leads to them.
    g.take(['node', 1, 6, 'Oscillator'], ['start', 6, 0]);
    for (let i = 0; i < 20; i++) g.take(['node', 1, 10 + i, 'Delay', [170]], ['link', 6, 10 + i, 0, 0], ['gone', 10 + i]);
    expect(made('delay')).toBe(8);
    // One of them no longer led to, and then the source that leads to the others over.
    g.take(['cut', 6, 10, -1, -1], ['node', 1, 40, 'Delay', [170]], ['gone', 40]);
    g.take(['node', 1, 41, 'Delay', [170]]);
    expect(made('delay')).toBe(10);
    contexts[0].made.find((one) => one.asked.length > 4)!.onended!();
    for (let i = 0; i < 9; i++) g.take(['node', 1, 50 + i, 'Delay', [170]]);
    expect(made('delay')).toBe(17);
    // One led to by a parameter of its own, till it is led to no more.
    g.take(['node', 1, 70, 'Oscillator'], ['start', 70, 0], ['feed', 70, 50, 'delayTime', 0], ['gone', 50]);
    g.take(['node', 1, 71, 'Delay', [170]]);
    expect(made('delay')).toBe(17);
    g.take(['unfeed', 70, 50, 'delayTime', -1]);
    g.take(['node', 1, 72, 'Delay', [170]]);
    expect(made('delay')).toBe(18);
    g.it.silence();
  });

  it('is asked for before it is made: buffers, rooms to sound in, waves, analysers, connections', () => {
    const g = graph();
    g.take(OPEN);
    const before = buffers.count;
    for (let i = 0; i < 4; i++) g.it.bytes({ what: 'buffer', id: 10 + i, channels: 32, length: 10_000_000, rate: 48000 });
    expect(buffers.count).toBe(before);
    // Two hundred thousand of one sample each: they count for more than they hold.
    for (let i = 0; i < 270_000; i++) g.it.bytes({ what: 'buffer', id: 100 + i, channels: 1, length: 1, rate: 48000 });
    expect(buffers.count - before).toBe((128 * 1024 * 1024) / 512);
    g.it.silence();
    g.take(OPEN);
    g.it.bytes({ what: 'buffer', id: 5, channels: 2, length: 480_000, rate: 48000 });
    for (let i = 0; i < 10; i++) g.take(['node', 1, 10 + i, 'Convolver'], ['buffer', 10 + i, 5]);
    expect(contexts.at(-1)!.made.filter((one) => one.buffer).length).toBe(3);
    // Another in its place, or none, and there is room.
    g.take(['buffer', 10, 0], ['buffer', 19, 5]);
    expect(contexts.at(-1)!.made.filter((one) => one.buffer).length).toBe(3);
    g.it.silence();
    g.take(OPEN);
    for (let i = 0; i < 2000; i++) g.take(['wave', 1, 10 + i, [0, 1], [0, 0], 0], ['node', 1, 5000 + i, 'Analyser']);
    expect(waves.count).toBeLessThan(512);
    expect(made('analyser')).toBeLessThan(840);
    g.it.silence();
    g.take(OPEN);
    for (let i = 0; i < 300; i++) g.take(['node', 1, 10 + i, 'Gain']);
    const links = (output: number): number => {
      const before = contexts.at(-1)!.made.reduce((sum, one) => sum + one.asked.length, 0);
      for (let i = 0; i < 300; i++) g.take(...Array.from({ length: 300 }, (_, j) => ['link', 10 + i, 10 + j, output, 0]));
      return contexts.at(-1)!.made.reduce((sum, one) => sum + one.asked.length, 0) - before;
    };
    // The same again is none more.
    expect([links(0), links(0), links(1)]).toEqual([65_536, 65_536, 0]);
    // From one alone there are fewer, and there is room for others when what leads there is let go of.
    g.take(...Array.from({ length: 300 }, (_, j) => ['cut', 10 + j]));
    for (let output = 0; output < 5; output++) g.take(...Array.from({ length: 300 }, (_, j) => ['link', 10, 10 + j, output, 0]));
    expect(contexts.at(-1)!.made[1].asked.filter(([what]) => what === 'connect').length).toBe(600 + 1024);
    expect(g.said.join('\n')).toMatch(/connections at a time/);
    g.it.silence();
  });

  it('a buffer or a wave let go of counts while a node sounds with it', () => {
    const g = graph();
    g.take(OPEN);
    const big = (id: number): void => g.it.bytes({ what: 'buffer', id, channels: 1, length: 32 * 1024 * 1024, rate: 48000 });
    for (let i = 0; i < 4; i++) { big(10 + i); g.take(['node', 1, 20 + i, 'AudioBufferSource'], ['buffer', 20 + i, 10 + i], ['start', 20 + i, 0, 0], ['gone', 10 + i]); }
    const before = buffers.count;
    big(30);
    expect(buffers.count).toBe(before);
    contexts[0].made[1].onended!();
    big(31); big(32);
    expect(buffers.count).toBe(before + 1);
    g.it.silence();
  });

  it('blocks nobody asked for are not played, and none of a size there is not', async () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'ScriptProcessor', [2_000_000, 2]], ['node', 1, 5, 'ScriptProcessor', [1024, 1]], ['fill', 5]);
    expect(made('gain')).toBe(2);
    await settle();
    g.take(['fill', 5]);
    const many = (g.of('p').at(-1) as number[] | undefined)?.[2] ?? 0;
    for (let i = 0; i < 300; i++) g.it.bytes({ what: 'block', id: 5, channels: [new Float32Array(1024)] });
    await settle();
    const asked = g.of('p').reduce<number>((sum, one) => sum + (one as number[])[2], 0);
    expect(made('source')).toBeLessThanOrEqual(Math.max(many, asked));
    expect(made('source')).toBeGreaterThan(0);
    g.it.silence();
  });

  it('a file that holds more than there is room for is not read, nor one of no known kind, nor any number at a time', async () => {
    const g = graph();
    const file = (id: number, samples: number | null, size = 20): void => g.it.bytes({ what: 'decode', id, rate: 48000, keep: false, bytes: new Uint8Array(size), samples, pieces: [] });
    file(1, 5e9); file(2, null); file(3, 9);
    for (let i = 0; i < 4; i++) file(4 + i, 9, 50 * 1024 * 1024);
    await settle(20);
    expect(g.of('r').map((one) => (one as unknown[]).slice(0, 3))).toEqual([
      [1, 'EncodingError', 'the app keeps more sound than there is room for'], [2, 'EncodingError', 'Unable to decode audio data'],
      [6, 'EncodingError', 'the app keeps more sound than there is room for'], [7, 'EncodingError', 'the app keeps more sound than there is room for'],
    ]);
    expect(g.of('d').map((one) => (one as number[])[0])).toEqual([3, 4, 5]);
    g.it.silence();
  });
});

describe('what a browser refuses, and what it does at once', () => {
  const FULL = expect.stringContaining('more sound than there is room for');
  const buffer = (g: ReturnType<typeof graph>, id: number, length: number): void => g.it.bytes({ what: 'buffer', id, channels: 1, length, rate: 48000 });
  const refuses = (node: object, name: string): void => { Object.defineProperty(node, name, { set: () => { throw new DOMException('no', 'NotSupportedError'); } }); };

  it('a sound started twice goes on, and can be stopped', () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'Oscillator'], ['start', 4, 0]);
    const node = contexts[0].made[1];
    node.start = () => { throw new Error('cannot call start more than once'); };
    g.take(['start', 4, 0], ['stop', 4, 1]);
    expect(node.asked.at(-1)).toEqual(['stop', 1]);
    expect(g.said).toEqual(['Web Audio: cannot call start more than once']);
    g.it.silence();
  });

  it('what stays in its place is counted on', () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'Convolver'], ['node', 1, 5, 'WaveShaper']);
    buffer(g, 20, 3_000_000); buffer(g, 21, 1);
    g.take(['buffer', 4, 20]);
    refuses(contexts[0].made[1], 'buffer');
    const before = buffers.count;
    g.take(['buffer', 4, 21]);
    buffer(g, 22, 20_000_000);
    expect(buffers.count).toBe(before);
    expect(g.said.at(-1)).toEqual(FULL);
    g.it.silence();
  });

  it('a rendering has a length', () => {
    const g = graph();
    for (const [channels, length] of [[1, -4_194_967_296], [1, 0], [1, 1.5], [-1, -5], [1, 4_294_967_297]]) g.take(['offline', 4, 5, 6, channels, length, 48000]);
    expect(contexts.length).toBe(0);
    g.take(['offline', 4, 5, 6, 1, 1, 48000]);
    expect(contexts.length).toBe(1);
    g.it.silence();
  });

  it('a context suspended and at once resumed runs', async () => {
    const g = graph();
    g.take(OPEN); await settle();
    const [c] = contexts;
    const resumed = vi.spyOn(c, 'resume');
    g.take(['state', 1, 'suspend', 9], ['state', 1, 'resume', 10]);
    expect(resumed).toHaveBeenCalledTimes(1);
    await settle();
    expect([c.state, g.of('r').map((one) => (one as number[])[0]).sort()]).toEqual(['running', [10, 9]]);
    g.it.silence();
  });

  it('a delay line is as wide as was counted', () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'Delay', [170]], ['mix', 4, 'channelCountMode', 'max'], ['mix', 4, 'channelCount', 32]);
    const line = contexts[0].made[1];
    expect([line.channelCount, line.channelCountMode, g.said]).toEqual([2, 'clamped-max', [FULL]]);
    g.take(['mix', 4, 'channelCount', 8]);
    expect(line.channelCount).toBe(8);
    // Four times as wide: there is room for half as much again.
    for (let i = 0; i < 9; i++) g.take(['node', 1, 10 + i, 'Delay', [170]]);
    expect(contexts[0].made.filter((one) => one.kind === 'delay').length).toBe(5);
    g.it.silence();
  });

  it('a convolver is given no more in a turn than there is room for in all', () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'Convolver']);
    buffer(g, 20, 1_000_000);
    let given = 0;
    Object.defineProperty(contexts[0].made[1], 'buffer', { set: () => { given++; } });
    for (let turn = 1; turn < 3; turn++) {
      g.take(...Array.from({ length: 500 }, () => ['buffer', 4, 20]));
      expect(given).toBe(3 * turn);
    }
    g.it.silence();
  });

  it('what is scheduled counts till it is over', () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'Gain']);
    const { asked } = contexts[0].made[1].gain;
    const schedule = (from: number, many: number): void => g.take(...Array.from({ length: many }, (_, i) => ['param', 4, 'gain', 'setTargetAtTime', 1, from + i / 1000, 1]));
    schedule(1, 80_000);
    expect(asked.length).toBe(65_536);
    contexts[0].currentTime = 1000;
    schedule(1000, 10); contexts[0].currentTime = 2000;
    schedule(2000, 60_000);
    expect(asked.length).toBe(65_536 + 60_010);
    // Not all of it is over yet: what is left counts on.
    contexts[0].currentTime = 2030;
    schedule(2100, 40_000);
    expect(asked.length).toBeLessThan(65_536 + 60_010 + 10_000);
    g.it.silence();
    // A game sets its sounds for each picture, long before the first click.
    const h = graph();
    h.take(OPEN, ['node', 1, 4, 'Gain']);
    const { gain } = contexts[1].made[1];
    for (let i = 0; i < 70_000; i++) h.take(['param', 4, 'gain', 'cancelScheduledValues', 0], ['param', 4, 'gain', 'setValueAtTime', i, 0], ['param', 4, 'gain', 'linearRampToValueAtTime', i, 1]);
    for (let i = 0; i < 70_000; i++) h.take(['param', 4, 'gain', 'setValueAtTime', i, 0]);
    expect([gain.asked.length, h.said]).toEqual([280_000, []]);
    h.it.silence();
  });

  it('one that shakes the notes of a whole tune is led to those there are', () => {
    const g = graph();
    g.take(OPEN, ['node', 1, 4, 'Gain']);
    const lfo = contexts[0].made[1];
    for (let i = 0; i < 1100; i++) {
      g.take(['node', 1, 100 + i, 'Oscillator'], ['feed', 4, 100 + i, 'frequency', 0], ['start', 100 + i, 0]);
      contexts[0].made.at(-1)!.onended!();
    }
    expect([lfo.asked.length, g.said]).toEqual([1100, []]);
    g.it.silence();
  });

  it('a game makes all its effects at once', async () => {
    const g = graph();
    for (let i = 0; i < 60; i++) g.take(['offline', 100 + 10 * i, 101 + 10 * i, 102 + 10 * i, 1, 4800, 48000], ['render', 100 + 10 * i, 103 + 10 * i, 0]);
    await settle(20);
    expect([g.of('d').length, g.of('r')]).toEqual([60, []]);
    g.it.silence();
  });

  it('a file whose length only a reader can tell is read in pieces first, and no further than there is room for', async () => {
    const read: number[] = [];
    vi.spyOn(FakeOffline.prototype, 'decodeAudioData').mockImplementation((data) => {
      const [first] = new Uint8Array(data);
      read.push(first);
      return first === 9 ? Promise.reject(new DOMException('no', 'EncodingError')) : Promise.resolve({ length: first * 1_000_000, numberOfChannels: 1, sampleRate: 48000 } as unknown as FakeBuffer);
    });
    const g = graph();
    const file = (id: number, ...pieces: number[]): void => g.it.bytes({ what: 'decode', id, rate: 48000, keep: false, bytes: new Uint8Array([id]), samples: 9, pieces: pieces.map((one) => new Uint8Array([one])) });
    file(1, 3, 4); file(2, 60, 60, 61, 62); file(3, 5, 9, 6);
    await settle(20);
    expect(read).toEqual([3, 4, 1, 60, 60, 61, 5, 9]);
    expect([g.of('d').map((one) => (one as number[])[0]), g.of('r').map((one) => (one as unknown[])[2])]).toEqual([[1], [FULL, 'Unable to decode audio data']]);
    g.it.silence();
  });
});

describe('the page has the last word', () => {
  it('a long rendering is given up with its page, and the next page waits for nothing', async () => {
    held.on = true;
    const g = graph();
    g.take(['offline', 4, 5, 6, 1, 48000 * 600, 48000], ['render', 4, 20, 0]);
    await settle();
    expect(held.places.length).toBeGreaterThan(100);
    held.places.shift()!();
    await settle();
    expect(held.resumed).toBe(1);
    g.it.silence();
    // The next page's file is read while the last page's rendering is not over yet.
    g.it.bytes({ what: 'decode', id: 21, rate: 48000, keep: false, bytes: new Uint8Array(20), samples: 9, pieces: [] });
    await settle(20);
    expect(g.of('d')).toEqual([[21, 1, 4, 48000]]);
    held.places.shift()!();
    await settle();
    expect([held.resumed, g.of('r')]).toEqual([1, []]);
    g.it.silence();
  });

  it('answers all that is asked of a context that is closed, or was never made', async () => {
    const g = graph();
    const no = (id: number): unknown[] => [id, 'InvalidStateError', 'The AudioContext is closed.'];
    browser.lets = false;
    g.take(OPEN, ['state', 1, 'resume', 10], ['state', 1, 'close', 11], ['state', 1, 'close', 12], ['state', 1, 'resume', 13]);
    await settle(20);
    expect(g.of('r')).toEqual(expect.arrayContaining([no(10), [11], no(12), no(13)]));
    for (let i = 0; i < 7; i++) g.take(['context', 100 + i * 3, 101 + i * 3, 102 + i * 3, 48000, 'playback']);
    g.take(['state', 118, 'resume', 14], ['render', 77, 15, 0]);
    await settle(20);
    expect(g.of('r')).toEqual(expect.arrayContaining([no(14), no(15)]));
    expect(g.of('s')).toContainEqual([118, 'closed', 0, expect.any(Number), 0, 0]);
    // What an old page's context comes to is not told to the next.
    g.take(['state', 100, 'close', 16]);
    g.it.silence();
    const told = g.told.length;
    await settle(20);
    expect(g.told).toHaveLength(told);
  });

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
    g.it.bytes({ what: 'decode', id: 21, rate: 48000, keep: true, bytes: new Uint8Array(20), samples: 9, pieces: [] });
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
    g.it.bytes({ what: 'decode', id: 1, rate: 44100, keep: true, bytes: new Uint8Array(20), samples: 9, pieces: [] });
    g.it.bytes({ what: 'decode', id: 2, rate: 44100, keep: false, bytes: new Uint8Array(20), samples: 9, pieces: [] });
    g.it.bytes({ what: 'decode', id: 3, rate: 44100, keep: true, bytes: new Uint8Array(3), samples: 9, pieces: [] });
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
    expect(sent).toEqual([{ what: 'decode', id: 3, rate: 48000, keep: true, bytes: new Uint8Array([0, 1, 2, 3, 4, 5]), samples: null, pieces: [] }]);
    worker.call(['decode', 4, 48000, 0, 2 ** 31, 0, piece(0)]);
    expect(sent[1]).toMatchObject({ id: 4, bytes: new Uint8Array(0) });
    // Room is made for what comes, not for what is said to: nothing, or a part from elsewhere.
    worker.call(['decode', 5, 48000, 0, 2 ** 26, 0, '']);
    worker.call(['decode', 6, 48000, 0, 9, 0, piece(0)]); worker.call(['decode', 6, 48000, 0, 9, 6, piece(6)]); worker.call(['decode', 6, 48000, 0, 9, 6, piece(6)]);
    expect(sent.slice(2)).toMatchObject([{ id: 5, bytes: new Uint8Array(0) }]);
  });
});

describe('in an app', () => {
  const ENGINES = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'dist', 'runtime', 'engines');
  async function open(script: string, body = '', limits?: Parameters<typeof mountSoftNContainer>[1]['limits']) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const said: string[] = [];
    const handle = await mountSoftNContainer(host, {
      isolation: 'inline', permissionMode: 'deny', limits, onConsole: (level, line) => said.push(`${level}: ${line}`), onError: (error) => said.push(`error: ${error.message}`),
      engineWasm: { lite: path.join(ENGINES, 'zipp-javascript-lite.wasm'), javascript: path.join(ENGINES, 'zipp-javascript.wasm') },
      source: { 'index.html': `<!doctype html><html><body><pre id="out"></pre>${body}<script>var say = function (x) { document.getElementById('out').textContent += x + ' '; };\n${script}</script></body></html>` },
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

  it('an element of its page waits and ends with it, though no script of the app has a use for it', async () => {
    const playing = new Set<HTMLMediaElement>();
    const proto = HTMLMediaElement.prototype;
    vi.spyOn(proto, 'play').mockImplementation(function (this: HTMLMediaElement) { playing.add(this); this.dispatchEvent(new Event('playing')); return Promise.resolve(); });
    vi.spyOn(proto, 'pause').mockImplementation(function (this: HTMLMediaElement) { playing.delete(this); });
    vi.spyOn(proto, 'load').mockImplementation(() => undefined);
    vi.spyOn(proto, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) { return !playing.has(this); });
    const app = await open(`say('here'); document.getElementById('out').addEventListener('click', function () { while (true); });`, '<audio id="a" loop></audio>', { instructionsPerTurn: 3_000_000, turnTimeoutMs: 1500 });
    await vi.waitFor(() => expect(app.out()).toBe('here'));
    const el = app.handle.shadowRoot.querySelector<HTMLAudioElement>('#a')!;
    await el.play();
    app.handle.setActive?.(false);
    expect(playing.size).toBe(0);
    app.handle.setActive?.(true);
    expect(playing.size).toBe(1);
    // A script that does not come to an end stops the app, which is shown as it was.
    app.handle.shadowRoot.querySelector<HTMLElement>('#out')!.click();
    await vi.waitFor(() => expect(app.said.join()).toMatch(/error/), { timeout: 10_000 });
    await vi.waitFor(() => expect(playing.size).toBe(0));
    app.handle.dispose();
    // One whose first script never ends has said nothing of its page yet.
    const followed = vi.spyOn(PageMedia.prototype, 'adopt');
    const never = open('while (true);', '<audio id="b" autoplay loop></audio>', { instructionsPerTurn: 3_000_000, turnTimeoutMs: 1500 }).then(({ handle }) => handle.dispose(), () => undefined);
    await vi.waitFor(() => expect(followed.mock.calls.map(([, one]) => one.id)).toContain('b'));
    await never;
    expect(followed.mock.calls[0][1].autoplay).toBe(false);
  });

  it('the samples of a file it reads are there, and those it writes are sent', async () => {
    const app = await open(`var c = new AudioContext(), wav = new Uint8Array(48);
      'RIFF\\0\\0\\0\\0WAVEfmt \\x10\\0\\0\\0\\x01\\0\\x01\\0\\x80\\xbb\\0\\0\\0\\0\\0\\0\\x02\\0\\x10\\0data\\4'.split('').forEach(function (one, at) { wav[at] = one.charCodeAt(0); });
      c.decodeAudioData(wav.buffer).then(function (b) { var d = b.getChannelData(0); say(b.length + ':' + d.length); d[0] = 0.5; var s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(); say('played'); });
      c.decodeAudioData(new ArrayBuffer(2)).catch(function (e) { say(e.name); });`);
    await vi.waitFor(() => expect(app.out().split(' ').sort()).toEqual(['4:4', 'EncodingError', 'played']));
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

  it('a buffer it fills after it gave it to a source is played as it is when that starts', async () => {
    const app = await open(`var c = new AudioContext(), b = c.createBuffer(1, 8, 48000), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); b.getChannelData(0).fill(0.5); s.start(); say('played');`);
    await vi.waitFor(() => expect(app.out()).toBe('played'));
    await vi.waitFor(() => expect((contexts[0].made[1].buffer as FakeBuffer).getChannelData(0)[7]).toBe(0.5));
    app.handle.dispose();
  });

  it('what it takes back leaves the value there is, and what it sets now comes after what it scheduled for now', async () => {
    const app = await open(`var c = new AudioContext(), g = c.createGain(), p = g.gain, q = c.createGain().gain, r = c.createGain().gain;
      p.setValueAtTime(0, 0); p.linearRampToValueAtTime(1, 0.4); q.linearRampToValueAtTime(0, 0.4); r.setValueAtTime(0.75, 0); r.value = 0.25;
      c.resume().then(function () { setTimeout(function () {
        var near = function (x) { return x > 0.2 && x < 0.95; };
        var u = c.createGain().gain; u.linearRampToValueAtTime(0, c.currentTime + 0.2); say(u.value > 0.9);
        p.cancelScheduledValues(c.currentTime); say(near(p.value)); q.cancelScheduledValues(0); say(near(q.value)); say(r.value);
        setTimeout(function () { say(p.value); say(near(q.value)); }, 0);
      }, 200); });`);
    await vi.waitFor(() => expect(app.out()).toBe('true true true 0.25 0 true'), { timeout: 5000 });
    // In the order the app meant: set at once, the 0.25 would have been before the 0.75.
    const r = contexts[0].made[3].gain;
    expect([r.asked.map((one) => one.slice(0, 2)), r.value]).toEqual([[['set', 0.75], ['set', 0.25]], 0]);
    app.handle.dispose();
  });

  it('a whole tune is scheduled ahead, in one go, and read from anywhere', async () => {
    const app = await open(`const c = new AudioContext(), g = c.createGain().gain, many = 6000;
      for (let i = 0; i < many; i++) { const t = 1 + i; g.cancelScheduledValues(t); g.setValueAtTime(0, t); g.linearRampToValueAtTime(1, t + 0.1); g.setTargetAtTime(0.5, t + 0.2, 0.1); if (i % 3 === 0) g.setValueCurveAtTime([0, 1], t + 0.5, 0.25); }
      try { g.setValueAtTime(1, 3000.0 + 1.6 - 3000.0 % 3); } catch (e) { say(e.name); }
      g.cancelAndHoldAtTime(5000.05); g.cancelScheduledValues(2); say(g.value);`);
    await vi.waitFor(() => expect(app.out()).toBe('NotSupportedError 1'), { timeout: 20_000 });
    app.handle.dispose();
  }, 30_000);

  it('a sound that is only given something to play loads it, and says when it can', async () => {
    const adopted = vi.spyOn(PageMedia.prototype, 'adopt');
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const app = await open(`var a = new Audio(); a.oncanplaythrough = function () { say('through'); }; a.src = 'data:audio/wav;base64,UklGRg==';
      var b = document.createElement('audio'), s = document.createElement('source'); s.src = 'data:audio/wav;base64,UklGRg=='; b.appendChild(s); b.addEventListener('canplaythrough', function () { say('source'); });
      customElements.define('its-own', class extends HTMLElement { constructor() { super(); this.mine = 1; } }); say(document.createElement('its-own').mine);
      var d = document.createElement('div'); d.setAttribute('src', 'x'); d.appendChild(document.createElement('p')); say(d.outerHTML === '<div src="x"><p></p></div>');`);
    await vi.waitFor(() => expect(new Set(adopted.mock.calls.map(([, el]) => el)).size).toBe(2));
    for (const el of new Set(adopted.mock.calls.map(([, one]) => one))) { expect(el.getAttribute('src')).toMatch(/^data:|^blob:/); el.dispatchEvent(new Event('canplaythrough')); }
    await vi.waitFor(() => expect(app.out()).toBe('1 true through source'));
    app.handle.dispose();
  });

  it('what an element plays through is there as long as the element, though the app keeps only that', async () => {
    const asked: unknown[][] = [];
    const take = SoundGraph.prototype.take;
    vi.spyOn(SoundGraph.prototype, 'take').mockImplementation(function (this: SoundGraph, ops, nodeById) { asked.push(...ops); take.call(this, ops, nodeById); });
    const app = await open(`var c = new AudioContext(), el = new Audio('a.wav'), n = 0;
      (function () { c.createMediaElementSource(el).connect(c.destination); c.createGain().connect(c.destination); })();
      (function churn() { var a = []; for (var i = 0; i < 20000; i++) a.push({ i: [i] }); if (++n < 40) setTimeout(churn, 0); else say('done' + typeof el.play); })();`);
    await vi.waitFor(() => expect(app.out()).toBe('donefunction'), { timeout: 20_000 });
    const id = (kind: string): unknown => asked.find((one) => one[1] === 'node' && one[4] === kind)?.[3];
    const gone = asked.filter((one) => one[1] === 'gone').map((one) => one[2]);
    expect(gone).toContain(id('Gain'));
    expect(gone).not.toContain(id('MediaElementAudioSource'));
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
