import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { options, startHost } from '../server.mjs';

// The full-screen button changes from a solid fill to fine stripes. The resulting
// jump in JPEG size distinguishes a successful click from a focus or hover change.
const fixture = `<!doctype html>
<style>
  button { position: fixed; inset: 0; width: 100%; height: 100%; border: none; outline: none;
           appearance: none; background: #243047 }
  .stripes { background: repeating-linear-gradient(90deg, white 0 3px, black 3px 7px) }
</style>
<button aria-label="Show stripes"></button>
<script>
  const button = document.querySelector('button');
  if (localStorage.getItem('striped')) button.className = 'stripes';
  button.addEventListener('click', () => {
    button.className = 'stripes';
    localStorage.setItem('striped', 'yes');
  });
</script>`;

function viewer(origin, signal) {
  const socket = new WebSocket(origin.replace('http:', 'ws:') + '/demo/stream?w=320&h=300', { origin });
  const messages = on(socket, 'message', { signal, close: ['close'] });
  let ready = false;
  async function frame(minBytes = 0) {
    let image;
    while (!ready || !image) {
      const { done, value } = await messages.next();
      assert.ok(!done, 'Viewer disconnected before the expected frame');
      const [data, binary] = value;
      if (!binary) {
        ready ||= JSON.parse(data).type === 'ready';
        continue;
      }
      assert.equal(data.readUInt16BE(0), 0xffd8);
      assert.equal(data.readUInt16BE(data.length - 2), 0xffd9);
      if (data.length >= minBytes) image = data;
    }
    return image;
  }
  return { socket, frame };
}

const live = {
  skip: process.env.SOFTN_STREAM_LIVE !== '1' && 'Set SOFTN_STREAM_LIVE=1 with the runtime built and Chromium installed',
  timeout: 90_000,
};

async function createArchive(t) {
  const { zipSync, strToU8 } = await import('fflate');
  const path = join(tmpdir(), 'stream-' + randomUUID() + '.softn');
  await writeFile(path, zipSync({
    'manifest.json': strToU8(JSON.stringify({ engine: 2, name: 'Stripes', main: 'app/buttons.html' })),
    'app/buttons.html': strToU8(fixture),
  }), { flag: 'wx' });
  t.after(() => unlink(path));
  return path;
}

test('live JPEG stream responds to input and isolates concurrent sessions', live, async t => {
  const path = await createArchive(t);
  let host;
  try {
    host = await startHost(options(['--app', path, '--port', '0', '--transport', 'jpeg']));
    const first = viewer(host.origin, t.signal);
    const plain = await first.frame();
    for (const action of ['down', 'up']) {
      first.socket.send(JSON.stringify({ type: 'pointer', action, x: 0.5, y: 0.5 }));
    }
    await first.frame(plain.length + 3000);
    const second = viewer(host.origin, t.signal);
    assert.ok(plain.equals(await second.frame()), 'New viewer should see the original solid fill');
    const closed = [first, second].map(({ socket }) => once(socket, 'close'));
    await host.close();
    host = undefined;
    await Promise.all(closed);
  } finally {
    await host?.close();
  }
});

test('automatic mode falls back to JPEG and expires an idle viewer', live, async t => {
  const path = await createArchive(t);
  const host = await startHost(options(['--app', path, '--port', '0', '--idle', '6']));
  try {
    const socket = new WebSocket(host.origin.replace('http:', 'ws:') + '/demo/stream', { origin: host.origin });
    const closed = once(socket, 'close');
    const events = [];
    let fallbackFrame = false;
    for await (const [data, binary] of on(socket, 'message', { signal: t.signal, close: ['close'] })) {
      if (binary) {
        if (events.includes('jpeg')) fallbackFrame = data.readUInt16BE(0) === 0xffd8;
        continue;
      }
      const { type } = JSON.parse(data);
      events.push(type);
      if (type === 'offer') socket.send(JSON.stringify({ type: 'fallback' }));
    }
    assert.deepEqual(events, ['start', 'ready', 'offer', 'jpeg']);
    assert.ok(fallbackFrame);
    assert.equal((await closed)[0], 4001);
  } finally {
    await host.close();
  }
});
