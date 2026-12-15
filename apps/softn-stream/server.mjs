import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { runSession } from './session.mjs';

const host = '127.0.0.1';
const viewer = new URL('./public/', import.meta.url);
const viewerFiles = new Set(['index.html', 'viewer.js', 'viewer.css', 'input.js']);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};
const siteRoot = new Set(['index.html', 'site.js', 'site.css', 'styles.css', 'robots.txt', 'sitemap.xml']);
const siteAsset = /^assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:webp|png|svg|jpg|ico|woff2)$/;
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self' ws://127.0.0.1:PORT; base-uri 'none'; frame-src 'self'; frame-ancestors 'self'; form-action 'none'";

function integer(value, min, max, name) {
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) throw Error(name + ' must be between ' + min + ' and ' + max);
  return num;
}

export function options(args) {
  const spec = ['app', 'title', 'site', 'path', 'views', 'port', 'sessions', 'idle', 'lifetime', 'fps', 'transport'];
  const { values: v } = parseArgs({ args, options: Object.fromEntries(spec.map(k => [k, { type: 'string' }])) });
  if (!v.app || !v.app.endsWith('.softn')) throw Error('Supply --app <path-to-private-app.softn>');
  if (v.path != null && (!/^\/(?!\/)/.test(v.path) || /[\\\x00-\x1f]/.test(v.path))) throw Error('Use an app-relative --path beginning with /');
  const views = v.views ? v.views.split(',') : [];
  if (views.some(x => !/^[a-zA-Z0-9_-]{1,48}$/.test(x))) throw Error('Invalid --views list');
  if (!['auto', 'jpeg', 'webrtc'].includes(v.transport ?? 'auto')) throw Error('Expected --transport auto, jpeg or webrtc');
  return {
    archivePath: resolve(v.app), site: v.site && resolve(v.site), initialPath: v.path,
    views, title: (v.title || 'SoftN').slice(0, 80), transport: v.transport ?? 'auto',
    port: integer(v.port ?? 5190, 0, 65535, 'port'),
    sessions: integer(v.sessions ?? 2, 1, 16, 'sessions'),
    idle: integer(v.idle ?? 300, 1, 3600, 'idle'),
    lifetime: integer(v.lifetime ?? 900, 1, 7200, 'lifetime'),
    fps: integer(v.fps ?? 20, 1, 30, 'fps'),
  };
}

// A site directory may contain the original private demo. Never expose a directory
// or use the requested URL to resolve a file outside these explicit allowlists.
async function publicFile(url, site) {
  const name = url.pathname.slice(1);
  if (name.startsWith('demo/') || !site) {
    const leaf = name.startsWith('demo/') ? name.slice(5) : name;
    if (!leaf) return new URL('index.html', viewer);
    if (viewerFiles.has(leaf)) return new URL(leaf, viewer);
    return null;
  }
  const file = name || 'index.html';
  if (!siteRoot.has(file) && !siteAsset.test(file)) return null;
  const path = join(site, file);
  // Reject aliases, including symlinks from public assets to a private file.
  return await realpath(path) === path ? pathToFileURL(path) : null;
}

export function sessionSettings(config, url) {
  const num = (name, fallback, min, max) => {
    const requested = Number(url.searchParams.get(name));
    if (!Number.isFinite(requested) || requested <= 0) return fallback;
    return Math.max(min, Math.min(max, Math.round(requested / 2) * 2));
  };
  const width = num('w', 1280, 320, 1600);
  const height = num('h', 720, 300, 1080);
  const view = url.searchParams.get('view');
  let initialPath = config.initialPath;
  if (config.views.includes(view)) {
    const path = new URL(initialPath ?? '/', 'https://guest.invalid');
    path.searchParams.set('view', view);
    initialPath = path.pathname + path.search + path.hash;
  }
  return { ...config, initialPath, width, height };
}

export async function startHost(config, serve = runSession) {
  if (!(await stat(config.archivePath)).isFile()) throw Error('Expected an application file');
  const site = config.site && await realpath(config.site);
  const streams = new WebSocketServer({ noServer: true, maxPayload: 16384, perMessageDeflate: false });
  const active = new Set();
  const starts = [];
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', policy.replace('PORT', String(port)));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()');
    const miss = () => response.writeHead(404).end('Not found');
    if (request.headers.host !== address || !request.url.startsWith('/')) return miss();
    if (!['HEAD', 'GET'].includes(request.method)) return response.writeHead(405).end();
    try {
      const url = new URL(request.url, 'http://' + address);
      if (url.host !== address) return miss();
      if (url.pathname === '/demo') return response.writeHead(308, {Location: '/demo/' + url.search}).end();
      const file = await publicFile(url, site);
      if (!file) return miss();
      const bytes = await readFile(file);
      response.writeHead(200, { 'Content-Type': types[extname(file.pathname)], 'Content-Length': bytes.length });
      response.end(request.method === 'GET' ? bytes : undefined);
    } catch { miss(); }
  });
  server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy());
    let url;
    try { url = new URL(request.url, 'http://' + address); } catch { return socket.destroy(); }
    if (request.headers.host !== address || request.headers.origin !== 'http://' + address ||
        url.host !== address || url.pathname !== '/demo/stream' || request.method !== 'GET') return socket.destroy();
    streams.handleUpgrade(request, socket, head, ws => {
      ws.on('error', () => ws.terminate());
      while (starts.length && starts[0] < Date.now() - 60000) starts.shift();
      if (active.size >= config.sessions || starts.length >= 12) return ws.close(4003, 'Busy');
      starts.push(Date.now());
      const task = serve(ws, sessionSettings(config, url))
        .catch(err => {
          console.error('Session failed:', err.message);
          ws.close(4010, 'Startup failed');
        })
        .finally(() => active.delete(task));
      active.add(task);
    });
  });
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(config.port, host, ok);
  });
  const { port } = server.address();
  const address = host + ':' + port;
  return {
    origin: 'http://' + address,
    async close() {
      const stopped = new Promise(resolve => server.close(resolve));
      for (const ws of streams.clients) ws.terminate();
      streams.close();
      await Promise.allSettled([stopped, ...active]);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = options(process.argv.slice(2));
  const server = await startHost(config);
  console.log('SoftN Stream running at ' + server.origin + '/    Viewer: ' + server.origin + '/demo/');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}
