import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

const query = '?w=960&h=540&view=dispatch';
const control = JSON.stringify({ type: 'ready' });
const jpeg = Uint8Array.of(0xff, 0xd8, 0x80, 0xff, 0xd9);
const frame = (type, bytes) => new Response(Uint8Array.from(bytes), {
  headers: { 'Content-Type': 'video/vp8', 'X-SoftN-Frame': type },
});

// Model a finite polling session. Every frame request yields to the decoder,
// including when a second VP8 chunk is already in flight during a downgrade.
async function poll(t, mode, video = []) {
  const requests = [], received = [], probes = [], configured = [], chunks = [];
  const controller = new AbortController();
  const finished = Promise.withResolvers();
  let failDuringConnect;
  const responses = [
    new Response(control, { headers: { 'Content-Type': 'application/json; charset=utf-8' } }),
    ...video,
    new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } }),
    new Response(null, { status: 410, headers: { 'X-SoftN-Close': '4002' } }),
  ];
  class VideoFrame {
    close() { this.closed = true; }
  }
  class EncodedVideoChunk {
    constructor({ type, timestamp, data }) {
      this.type = type;
      this.timestamp = timestamp;
      this.data = new Uint8Array(data);
    }
  }
  class VideoDecoder {
    static async isConfigSupported(config) {
      probes.push(config);
      if (mode === 'probe error') throw new Error('Codec probe failed');
      return { config, supported: mode !== 'unsupported' };
    }
    constructor(callbacks) {
      this.callbacks = callbacks;
      this.state = 'unconfigured';
      this.decodeQueueSize = mode === 'backlog' ? 10 : 0;
    }
    configure(config) {
      configured.push(config);
      this.state = 'configured';
      if (mode === 'connection race') {
        failDuringConnect = () => {
          this.state = 'closed';
          this.callbacks.error(new Error('Asynchronous configuration failure'));
        };
      }
    }
    decode(chunk) {
      chunks.push(chunk);
      if (mode === 'decode throws') throw new Error('Invalid frame');
      queueMicrotask(() => {
        if (mode === 'decoder error') {
          this.state = 'closed';
          this.callbacks.error(new Error('Decoder failed'));
        } else this.callbacks.output(new VideoFrame());
      });
    }
    close() { this.state = 'closed'; }
  }
  const globals = { window: globalThis, VideoDecoder, EncodedVideoChunk, VideoFrame };
  if (mode === 'no WebCodecs') globals.VideoDecoder = globals.EncodedVideoChunk = undefined;
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }

  t.mock.method(globalThis, 'fetch', async (path, options) => {
    requests.push({ ...options, path, headers: new Headers(options.headers) });
    if (path === '/demo/connect' + query) {
      await setImmediate();
      failDuringConnect?.();
      return new Response(null, { status: 204, headers: { 'X-SoftN-Channel': 'test-channel' } });
    }
    if (path === '/demo/frame') {
      await setImmediate();
      return responses.shift();
    }
    if (path === '/demo/jpeg' || path === '/demo/end') return new Response(null, { status: 204 });
    throw new Error('Unexpected request: ' + path);
  });
  const { startPolling } = await import('../public/poll.js?' + encodeURIComponent(mode));
  const connected = t.mock.fn();
  t.after(() => controller.abort());
  startPolling(query, {
    signal: controller.signal, connected, receive: ({ data }) => received.push(data), finish: finished.resolve,
  });
  const code = await finished.promise;
  controller.abort();
  assert.equal(code, 4002, 'polling must continue until the guest ends');
  assert.equal(connected.mock.callCount(), 1);
  assert.equal(requests[0].path, '/demo/connect' + query);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests.filter(r => r.path === '/demo/end').length, 1);
  assert.equal(requests.at(-1).keepalive, true);
  for (const request of requests.slice(1)) {
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.get('X-SoftN-Channel'), 'test-channel');
    assert.equal(request.headers.has('X-SoftN-Codec'), false);
  }
  assert.equal(received.shift(), control);
  const image = received.pop();
  assert.ok(image instanceof Blob);
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), jpeg);
  return {
    codec: requests[0].headers.get('X-SoftN-Codec'),
    fallback: requests.filter(r => r.path === '/demo/jpeg'),
    probes, configured, chunks, received, VideoFrame, EncodedVideoChunk,
  };
}

test('VP8 capability is advertised only on connect and key and delta chunks deliver VideoFrames', async t => {
  const key = Uint8Array.of(0, 1, 2), delta = Uint8Array.of(1, 2, 3);
  const session = await poll(t, 'supported', [frame('key', key), frame('delta', delta)]);
  assert.equal(session.probes[0].codec, 'vp8');
  assert.equal(session.codec, 'vp8');
  assert.equal(session.configured[0].codec, 'vp8');
  assert.deepEqual(session.chunks.map(chunk => [chunk.type, chunk.data]), [['key', key], ['delta', delta]]);
  assert.ok(session.chunks.every(chunk => chunk instanceof session.EncodedVideoChunk));
  assert.ok(session.chunks[1].timestamp > session.chunks[0].timestamp);
  assert.equal(session.received.length, 2);
  assert.ok(session.received.every(data => data instanceof session.VideoFrame));
  assert.equal(session.fallback.length, 0);
});

for (const mode of ['no WebCodecs', 'unsupported', 'probe error']) {
  test(`polling uses JPEG without advertising VP8 on ${mode}`, async t => {
    const session = await poll(t, mode);
    assert.equal(session.codec, null);
    assert.equal(session.configured.length, 0);
    assert.equal(session.fallback.length, 0);
    assert.deepEqual(session.received, []);
  });
}

for (const mode of ['decode throws', 'decoder error', 'bad frame type', 'backlog', 'connection race']) {
  test(`polling requests JPEG once and continues after ${mode}`, async t => {
    const type = mode === 'bad frame type' ? 'unknown' : 'key';
    const session = await poll(t, mode, [frame(type, [0]), frame('delta', [1])]);
    assert.equal(session.codec, 'vp8');
    assert.equal(session.fallback.length, 1);
    assert.equal(session.fallback[0].body ?? '', '');
    assert.equal(session.chunks.length, mode.startsWith('decode') ? 1 : 0);
    assert.deepEqual(session.received, []);
  });
}
