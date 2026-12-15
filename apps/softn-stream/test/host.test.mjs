import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtempDisposable, readFile, symlink, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import test from 'node:test';
import { WebSocket } from 'ws';
import { options, sessionSettings, startHost } from '../server.mjs';

const route = '/workspace?embed=1&view=map-3d#shift';
const args = ['--path', route, '--views', 'map-3d,dispatch,production,simulation'];

// Serve a real loopback site containing a legacy demo, with no browser or real app.
async function fixture(t, withSite = true) {
  const dir = await mkdtempDisposable(join(tmpdir(), 'softn-stream-test-'));
  let host;
  t.after(async () => {
    try { await host?.close(); } finally { await dir.remove(); }
  });
  await mkdir(join(dir.path, 'demo', 'runtime'), { recursive: true });
  await mkdir(join(dir.path, 'assets', 'fonts'), { recursive: true });
  for (const name of [
    'index.html', 'site.js', 'site.css', 'styles.css', 'assets/fonts/test.woff2',
    'demo/index.html', 'demo/private.softn', 'demo/private.svg', 'demo/runtime/softn.js',
    'assets/private.js', 'assets/archive.softn', 'server.mjs', 'private.txt',
  ]) await writeFile(join(dir.path, name), 'fixture/' + name);

  const config = options([
    '--app', join(dir.path, 'demo', 'private.softn'), '--port', '0', '--sessions', '1',
    ...args, ...(withSite ? ['--site', dir.path] : []),
  ]);
  const sessions = [];
  host = await startHost(config, async (socket, settings) => {
    const closed = once(socket, 'close');
    sessions.push({ settings, closed });
    await closed;
  });
  const request = async (path, opts = {}) => {
    const req = get(host.origin + path, { agent: false, ...opts });
    const [res] = await once(req, 'response');
    return { status: res.statusCode, headers: res.headers, body: await text(res) };
  };
  const connect = (path = '/demo/stream', origin = host.origin) =>
    new WebSocket(host.origin.replace('http:', 'ws:') + path, { origin, handshakeTimeout: 3000 });
  const close = async () => {
    await host.close();
    host = undefined;
  };
  return { request, connect, sessions, close, root: dir.path };
}

test('site and viewer serve only their public files, never a legacy demo or the archive', async t => {
  const { request, sessions, root } = await fixture(t);
  // A permitted file extension must not expose private files through an alias.
  await symlink(join(root, 'demo'), join(root, 'assets', 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await request('/')).body, 'fixture/index.html');
  for (const file of ['site.js', 'site.css', 'styles.css', 'assets/fonts/test.woff2']) {
    assert.equal((await request('/' + file + '?v=1')).body, 'fixture/' + file);
  }
  for (const file of ['index.html', 'viewer.js', 'viewer.css', 'input.js']) {
    const reply = await request('/demo/' + file);
    assert.equal(reply.status, 200);
    assert.equal(reply.body, await readFile(new URL('../public/' + file, import.meta.url), 'utf8'));
  }
  for (const path of [
    '/demo/private.softn', '/demo/runtime/softn.js', '/demo/stream', '/app.softn',
    '/assets/private.js', '/assets/archive.softn', '/assets/linked/private.svg',
    '/server.mjs', '/private.txt', '/viewer.js',
  ]) {
    const reply = await request(path);
    assert.equal(reply.status, 404, path);
    assert.equal(reply.body, 'Not found', path);
  }
  assert.equal((await request('/', { method: 'POST' })).status, 405);
  assert.equal((await request('/', { headers: { host: 'unrelated.invalid' } })).status, 404);
  assert.equal(sessions.length, 0);
});

test('viewer redirects preserve the query, and HEAD has the GET headers without its body', async t => {
  const { request } = await fixture(t, false);
  const query = '?view=dispatch&label=shift%202';
  const redirect = await request('/demo' + query);
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.location, '/demo/' + query);
  const page = await request(redirect.headers.location);
  assert.equal(page.status, 200);
  assert.equal(page.body, (await request('/')).body);
  assert.equal((await request('/site.js')).status, 404);
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'self'/);
  assert.match(page.headers['permissions-policy'], /clipboard-read=\(\)/);
  const head = await request('/demo/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  assert.equal(Number(head.headers['content-length']), Buffer.byteLength(page.body));
  assert.match(head.headers['content-type'], /^text\/html/);
});

test('only configured views enter the guest path, with bounded even viewport dimensions', () => {
  const config = options(['--app', 'private.softn', ...args]);
  const settings = query => sessionSettings(config, new URL('http://localhost/demo/stream?' + query));
  for (const view of config.views) {
    assert.equal(settings('view=' + view).initialPath, '/workspace?embed=1&view=' + view + '#shift');
  }
  for (const query of ['', 'view=unlisted', 'view=dispatch%26extra%3D1', 'path=/other&app=other.softn']) {
    const guest = settings(query);
    assert.equal(guest.initialPath, route);
    assert.equal(guest.archivePath, config.archivePath);
  }
  for (const [query, w, h] of [
    ['w=801&h=601', 802, 602], ['w=1&h=1', 320, 300],
    ['w=9999&h=9999', 1600, 1080], ['w=-1&h=invalid', 1280, 720],
  ]) {
    const { width, height } = settings(query);
    assert.deepEqual([width, height], [w, h]);
  }
});

test('WebSocket upgrades require the viewer origin and exact stream path', async t => {
  const { connect, sessions } = await fixture(t);
  for (const [path, origin] of [
    ['/demo/stream', 'https://unrelated.invalid'], ['/demo/stream', 'null'],
    ['/demo/stream', ''], ['/stream'], ['/demo/stream/'],
  ]) {
    const socket = connect(path, origin);
    await assert.rejects(once(socket, 'open'));
  }
  assert.equal(sessions.length, 0);
});

test('the session limit blocks extra visitors and releases capacity on disconnect', { timeout: 10000 }, async t => {
  const { connect, sessions, close } = await fixture(t);
  const first = connect('/demo/stream?view=dispatch&w=960&h=540&path=/other');
  await once(first, 'open');
  const { initialPath, width, height } = sessions[0].settings;
  assert.equal(initialPath, '/workspace?embed=1&view=dispatch#shift');
  assert.deepEqual([width, height], [960, 540]);
  const [code] = await once(connect(), 'close');
  assert.equal(code, 4003);
  assert.equal(sessions.length, 1);
  first.close();
  await sessions[0].closed;
  const next = connect();
  await once(next, 'open');
  assert.equal(sessions.length, 2);
  assert.equal(sessions[1].settings.initialPath, route);
  const disconnected = once(next, 'close');
  await close();
  await Promise.all([disconnected, sessions[1].closed]);
});
