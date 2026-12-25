/** What jsdom has none of and sound-graph.ts needs: contexts whose clock is set by hand, and nodes that keep what was asked of them. */
import { vi } from 'vitest';

export class FakeParam {
  value = 0;
  asked: unknown[][] = [];
  setValueAtTime(...a: number[]) { this.asked.push(['set', ...a]); }
  linearRampToValueAtTime(...a: number[]) { this.asked.push(['line', ...a]); }
  setTargetAtTime(...a: number[]) { this.asked.push(['toward', ...a]); }
  cancelScheduledValues(...a: number[]) { this.asked.push(['cancel', ...a]); }
}
export class FakeNode {
  asked: unknown[][] = [];
  onended: (() => void) | null = null;
  buffer: unknown = null;
  type = '';
  gain = new FakeParam();
  frequency = new FakeParam();
  delayTime = new FakeParam();
  channelCount = 2;
  channelCountMode = 'max';
  constructor(readonly kind: string, readonly how: unknown[] = []) {}
  connect(...a: unknown[]) { this.asked.push(['connect', ...a]); }
  disconnect(...a: unknown[]) { this.asked.push(['disconnect', ...a]); }
  start(...a: unknown[]) { this.asked.push(['start', ...a]); }
  stop(...a: unknown[]) { this.asked.push(['stop', ...a]); }
}
export const buffers = { count: 0 };
export class FakeBuffer {
  readonly length: number; readonly numberOfChannels: number; readonly sampleRate: number;
  private readonly data: Float32Array<ArrayBuffer>[];
  constructor(o: { length: number; numberOfChannels: number; sampleRate: number }) {
    buffers.count++;
    ({ length: this.length, numberOfChannels: this.numberOfChannels, sampleRate: this.sampleRate } = o);
    this.data = Array.from({ length: o.numberOfChannels }, () => new Float32Array(o.length));
  }
  getChannelData(ch: number) { return this.data[ch]; }
  copyToChannel(from: Float32Array, ch: number, at = 0) { this.data[ch].set(from, at); }
}

export const waves = { count: 0 };
/** `lets`: whether the browser lets a context sound yet. */
export const browser = { lets: true };
export const contexts: FakeContext[] = [];
export class FakeContext {
  state = 'suspended';
  currentTime = 0;
  sampleRate: number;
  destination = new FakeNode('destination');
  listener = {};
  onstatechange: (() => void) | null = null;
  made: FakeNode[] = [];
  constructor(o: { sampleRate: number }) { this.sampleRate = o.sampleRate; contexts.push(this); }
  private to(state: string): Promise<void> { return Promise.resolve().then(() => { if (this.state !== state && this.state !== 'closed') { this.state = state; this.onstatechange?.(); } }); }
  resume(): Promise<void> { return browser.lets ? this.to('running') : new Promise(() => undefined); }
  suspend(): Promise<void> { return this.to('suspended'); }
  close(): Promise<void> { return this.to('closed'); }
  private make(kind: string, ...how: unknown[]) { const node = new FakeNode(kind, how); this.made.push(node); return node; }
  createGain() { return this.make('gain'); }
  createOscillator() { return this.make('oscillator'); }
  createBufferSource() { return this.make('source'); }
  createDelay(most: number) { return this.make('delay', most); }
  createConvolver() { return this.make('convolver'); }
  createAnalyser() { return this.make('analyser'); }
  createPeriodicWave() { waves.count++; return {}; }
  createMediaElementSource(el: unknown) { return this.make('element', el); }
}
/** Renderings that are held at a place, as one that takes long is met: let go of by hand. */
export const held = { on: false, places: [] as Array<() => void>, resumed: 0 };
export class FakeOffline extends FakeContext {
  suspend(): Promise<void> { return held.on ? new Promise((resolve) => held.places.push(resolve)) : new Promise(() => undefined); }
  resume(): Promise<void> { held.resumed++; return Promise.resolve(); }
  constructor(readonly channels: number, readonly length: number, rate: number) { super({ sampleRate: rate }); }
  startRendering() { return held.on ? new Promise<FakeBuffer>(() => undefined) : Promise.resolve(new FakeBuffer({ length: this.length, numberOfChannels: this.channels, sampleRate: this.sampleRate })); }
  decodeAudioData(data: ArrayBuffer) { return data.byteLength > 8 ? Promise.resolve(new FakeBuffer({ length: 4, numberOfChannels: 1, sampleRate: this.sampleRate })) : Promise.reject(new DOMException('no', 'EncodingError')); }
}

export function useSound(): void {
  browser.lets = true;
  contexts.length = waves.count = held.places.length = held.resumed = 0;
  held.on = false;
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('OfflineAudioContext', FakeOffline);
  vi.stubGlobal('AudioBuffer', FakeBuffer);
}
