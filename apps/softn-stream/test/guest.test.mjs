import assert from 'node:assert/strict';
import test from 'node:test';
import { routeGuest } from '../guest.mjs';

async function routes() {
  let http, socket;
  await routeGuest({
    route(pattern, fn) { assert.equal(pattern, '**/*'); http = fn; },
    routeWebSocket(pattern, fn) { assert.equal(pattern, '**/*'); socket = fn; },
  }, 'private/demo.softn', new Map([
    ['/runtime/softn.js', 'build/softn.js'],
    ['/runtime/pkg/softn_wasm_bg.wasm', 'build/softn_wasm_bg.wasm'],
  ]));
  async function request(path, navigation = false, method = 'GET') {
    let reply;
    await http({
      request: () => ({
        url: () => new URL(path, 'https://guest.invalid').href,
        isNavigationRequest: () => navigation, method: () => method,
      }),
      async fulfill(response) { reply = response; },
      async abort(reason) { reply = reason; },
    });
    return reply;
  }
  return { request, socket };
}

test('guest shell hides the archive path and serves the selected archive and runtime', async () => {
  const { request } = await routes();
  const shell = await request('/', true);
  assert.match(shell.contentType, /^text\/html/);
  assert.doesNotMatch(shell.body, /private|demo\.softn/);
  assert.match(shell.headers['Content-Security-Policy'], /default-src 'none'/);
  assert.equal((await request('/app.softn?path=other.softn')).path, 'private/demo.softn');
  assert.match((await request('/runtime/softn.js')).contentType, /^text\/javascript/);
  assert.equal((await request('/runtime/pkg/softn_wasm_bg.wasm')).contentType, 'application/wasm');
});

test('guest routes deny external requests, unknown files, archive navigation and sockets', async () => {
  const { request, socket } = await routes();
  for (const path of [
    'https://example.com/app.softn', 'http://127.0.0.1/runtime/softn.js', 'file:///app.softn',
    '/runtime/softn.js.map', '/runtime/../guest.mjs', '/runtime/%2fprivate', '/private/demo.softn',
  ]) assert.equal(await request(path), 'blockedbyclient', path);
  assert.equal(await request('/app.softn', true), 'blockedbyclient');
  assert.equal(await request('/app.softn', false, 'POST'), 'blockedbyclient');
  let closed;
  await socket({ close: options => { closed = options.code; } });
  assert.equal(closed, 1008);
});
