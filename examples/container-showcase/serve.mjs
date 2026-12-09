#!/usr/bin/env node
/**
 * Serves the SoftN v2 Container Showcase (`http://127.0.0.1:4830/`).
 * Automatically serves pre-compressed `.wasm.br` (~760 KB) when the browser accepts Brotli!
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(DIR, '..', '..');
const RUNTIME_DIR = path.join(REPO_ROOT, 'packages', '@softn', 'container', 'dist', 'runtime');
const BUNDLES_DIR = path.join(DIR, 'bundles');

const REQUIRED_BUNDLES = ['compiled-kanban.softn', 'preact-fieldnotes.softn', 'three-orbit.softn'];
if (REQUIRED_BUNDLES.some((b) => !fs.existsSync(path.join(BUNDLES_DIR, b)))) {
  execFileSync(process.execPath, [path.join(DIR, 'build.mjs')], { stdio: 'inherit' });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.softn': 'application/zip',
  '.map': 'application/json',
};

const port = Number(process.env.CONTAINER_PORT) || 4830;

function resolveUnder(baseDir, rawRel) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawRel);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.includes(':')) return null;
  if (!fs.existsSync(baseDir)) return null;
  const realBase = fs.realpathSync(baseDir);
  const resolved = path.resolve(realBase, decoded.replace(/^\/+/, ''));
  if (!resolved.startsWith(realBase + path.sep)) return null;
  if (fs.existsSync(resolved)) {
    const realTarget = fs.realpathSync(resolved);
    if (!realTarget.startsWith(realBase + path.sep)) return null;
    return realTarget;
  }
  return resolved;
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let filePath;
  if (urlPath === '/' || urlPath === '/index.html') {
    filePath = path.join(DIR, 'index.html');
  } else if (urlPath.startsWith('/runtime/')) {
    filePath = resolveUnder(RUNTIME_DIR, urlPath.slice('/runtime/'.length));
    if (!filePath) { res.writeHead(403).end(); return; }
  } else if (urlPath.startsWith('/bundles/')) {
    filePath = resolveUnder(BUNDLES_DIR, urlPath.slice('/bundles/'.length));
    if (!filePath) { res.writeHead(403).end(); return; }
  } else {
    res.writeHead(404).end('Not found');
    return;
  }

  const securityHeaders = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'credentialless',
    'X-Content-Type-Options': 'nosniff',
  };

  const isHead = (req.method || 'GET').toUpperCase() === 'HEAD';
  const ext = path.extname(filePath).toLowerCase();
  const acceptsBr = /\bbr\b/.test(req.headers['accept-encoding'] || '');
  if (ext === '.wasm' && acceptsBr && fs.existsSync(filePath + '.br')) {
    const brBytes = fs.readFileSync(filePath + '.br');
    res.writeHead(200, {
      'Content-Type': 'application/wasm',
      'Content-Encoding': 'br',
      'Vary': 'Accept-Encoding',
      'Content-Length': brBytes.byteLength,
      'Cache-Control': 'no-cache',
      ...securityHeaders,
    });
    res.end(isHead ? undefined : brBytes);
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404).end('Not found');
    return;
  }

  const bytes = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    ...(ext === '.wasm' ? { 'Vary': 'Accept-Encoding' } : {}),
    'Content-Length': bytes.byteLength,
    'Cache-Control': 'no-cache',
    ...securityHeaders,
  });
  res.end(isHead ? undefined : bytes);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`SoftN v2 Container Showcase listening at http://127.0.0.1:${port}/`);
});
