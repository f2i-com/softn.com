import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const origin = 'https://guest.invalid';
const runtime = fileURLToPath(new URL('../../packages/@softn/container/dist/runtime/', import.meta.url));
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), serial=()',
  'Content-Security-Policy': [
    "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
    "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
    "connect-src 'self' blob:", "worker-src 'self' blob:", "img-src 'self' blob: data:",
    "font-src 'self' blob: data:", "media-src 'self' blob: data:",
  ].join('; '),
};

const shell = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SoftN</title>
<style>
  html, body, main { width: 100%; height: 100%; margin: 0; overflow: hidden }
  body { background: #101419 }
  #status { position: fixed; inset: 0; display: grid; place-items: center;
    background: #101419; color: #eff3f7; font: 16px system-ui, sans-serif }
  #status[hidden] { display: none }
</style>
<main></main><div id="status" role="status">Starting application…</div>`;

// Build a fixed inventory from the trusted runtime. A request URL is never a disk path.
async function runtimeFiles() {
  const files = new Map();
  const entries = await readdir(runtime, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.js')) {
      files.set('/runtime/' + entry.name, join(runtime, entry.name));
    }
    if (!entry.isDirectory() || !['engines', 'pkg', 'vendor', 'worker-chunks'].includes(entry.name)) continue;
    for (const file of await readdir(join(runtime, entry.name), { withFileTypes: true })) {
      if (!file.isFile() || !/\.(?:js|wasm)$/.test(file.name)) continue;
      files.set('/runtime/' + entry.name + '/' + file.name, join(runtime, entry.name, file.name));
    }
  }
  return files;
}

export async function routeGuest(context, archivePath, files) {
  await context.routeWebSocket('**/*', socket => socket.close({ code: 1008 }));
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.method() !== 'GET') return route.abort('blockedbyclient');
    try {
      if (request.isNavigationRequest()) {
        if (url.href !== origin + '/') return route.abort('blockedbyclient');
        return await route.fulfill({ headers, contentType: 'text/html; charset=utf-8', body: shell });
      }
      if (url.pathname === '/app.softn') {
        return await route.fulfill({ headers, contentType: 'application/zip', path: archivePath });
      }
      const path = files.get(url.pathname);
      if (path) {
        const contentType = path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8';
        return await route.fulfill({ headers, contentType, path });
      }
    } catch {
      // Missing files or a closing context must never fall through to a real network request.
    }
    await route.abort('blockedbyclient').catch(() => {});
  });
}

// Runs in the isolated browser page. Only the virtual start path crosses into it.
async function boot(initialPath) {
  const status = document.getElementById('status');
  try {
    const runtimeUrl = new URL('/runtime/', location.href).href;
    const { mountSoftNContainer } = await import(runtimeUrl + 'softn.js');
    const handle = await mountSoftNContainer(document.querySelector('main'), {
      source: new URL('/app.softn', location.href).href,
      runtimeUrl,
      initialPath,
      isolation: 'worker',
      permissionMode: 'deny',
      permissionsOverride: { permissions: {} },
      downloads: 'deny',
      frames: 'deny',
      nestedApps: 'deny',
      dynamicPreviews: 'deny',
      onPickFiles: async () => null,
      persistStorage: false,
      modelCacheScope: false,
      limits: { instructionsPerTurn: 500_000_000, turnTimeoutMs: 60_000 },
    });

    // OS select popups sit outside the captured page. Keep single-select
    // menus in Chromium's document top layer, including inside the sandbox.
    const controls = new CSSStyleSheet();
    controls.replaceSync(`
      @supports (appearance: base-select) {
        select:not([multiple]):is(:not([size]), [size="1"]),
        select:not([multiple]):is(:not([size]), [size="1"])::picker(select) {
          appearance: base-select !important;
        }
        select::picker(select) {
          max-block-size: min(55vh, 24rem);
          background: Canvas;
          color: CanvasText;
          border: 1px solid GrayText;
          border-radius: 6px;
        }
        select:not([multiple]) option { padding: .45em .65em; }
        select:not([multiple]) option:is(:hover, :focus) { background: Highlight; color: HighlightText; }
      }
    `);
    handle.shadowRoot.adoptedStyleSheets.push(controls);

    // A fatal runtime error can add a diagnostic bar outside the guest's own document.
    // Replace it before paint so the outgoing image contains no stack or internal URL.
    const stopped = () => handle.frameRoot.querySelector('[data-softn-container-stopped]');
    const observer = new MutationObserver(() => {
      if (!stopped()) return;
      observer.disconnect();
      status.textContent = 'Application stopped.';
      status.hidden = false;
      handle.dispose();
    });
    observer.observe(handle.frameRoot, { childList: true, subtree: true });
    if (stopped()) {
      observer.disconnect();
      handle.dispose();
      throw new Error();
    }
    status.hidden = true;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return status.hidden;
  } catch {
    status.textContent = 'Application could not start.';
    status.hidden = false;
    return false;
  }
}

/** Mount one administrator-selected archive in a fresh, service-worker-blocked context. */
export async function mountGuest(context, page, { archivePath, initialPath }) {
  try {
    if (typeof archivePath !== 'string' || !archivePath) throw new Error();
    if (initialPath != null && (typeof initialPath !== 'string' || !/^\/(?!\/)/.test(initialPath)
        || /[\\\x00-\x1f]/.test(initialPath))) throw new Error();
    await routeGuest(context, archivePath, await runtimeFiles());
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    if (await page.evaluate(boot, initialPath)) return;
  } catch {
    // Do not forward Playwright diagnostics, filesystem locations or archive errors.
  }
  throw new Error('Application could not start.');
}
