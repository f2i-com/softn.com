import { chromium } from 'playwright';
import { createInput } from './input.mjs';
import { mountGuest } from './guest.mjs';
import { streamFrames } from './media.mjs';

const publicInputs = new Set(['pointer', 'touch', 'wheel', 'key', 'text', 'resize']);
const publicPixels = 1_450_000;
const resizeInterval = 250;

const dimension = n => Number.isFinite(n) && n > 0;

// Use one scale for both axes, including small landscape windows. Only extreme
// shapes that cannot fit the 320×300 minimum and 1600×1080 maximum need clipping.
export function viewportSize(w, h, publicOrigin) {
  w = dimension(w) ? Math.max(1, w) : 1280;
  h = dimension(h) ? Math.max(1, h) : 720;
  const scale = Math.min(1600 / w, 1080 / h, Math.max(1, 320 / w, 300 / h));
  let width = Math.max(320, Math.round(w * scale / 2) * 2);
  let height = Math.max(300, Math.round(h * scale / 2) * 2);
  if (publicOrigin && width * height > publicPixels) {
    const factor = Math.sqrt(publicPixels / (width * height));
    width = Math.floor(width * factor / 2) * 2;
    height = Math.floor(height * factor / 2) * 2;
  }
  return { width, height };
}

// Input and viewport changes must never interleave. Keep one pending size while
// dragging a window, but continue processing ordinary input between changes.
export function sessionInput(page, ws, config, { capture, signal, stop, onActivity }) {
  const viewport = { width: config.width, height: config.height };
  const apply = createInput(page, viewport);
  const queue = [];
  let applying = false, pendingSize, resizeTimer;
  signal.addEventListener('abort', () => {
    clearTimeout(resizeTimer);
    queue.length = 0;
  }, { once: true });

  async function drain() {
    if (applying) return;
    applying = true;
    try {
      while (!signal.aborted) {
        if (pendingSize && !resizeTimer) {
          const size = pendingSize;
          pendingSize = undefined;
          // A duplicate acknowledgement could invalidate the viewer's last
          // decoded image without a new capture to replace it.
          if (size.width === viewport.width && size.height === viewport.height) continue;
          resizeTimer = setTimeout(() => {
            resizeTimer = undefined;
            void drain();
          }, resizeInterval);
          await page.setViewportSize(size);
          if (signal.aborted) return;
          Object.assign(viewport, size);
          await capture.resize(size.width, size.height);
          if (!signal.aborted) ws.send(JSON.stringify({ type: 'resize', ...viewport }));
        } else if (queue.length) {
          if (!await apply(queue.shift())) return stop(4002);
          onActivity();
        } else break;
      }
    } catch { stop(4010); }
    finally { applying = false; }
  }

  return msg => {
    if (msg.type === 'resize') {
      if (!config.publicOrigin) return;
      if (Object.keys(msg).length !== 3 || !dimension(msg.w) || !dimension(msg.h)) return stop(4002);
      pendingSize = viewportSize(msg.w, msg.h, config.publicOrigin);
    } else {
      if (queue.length > 40) return stop(4002);
      const last = queue.at(-1);
      if ((msg.type === 'pointer' || msg.type === 'touch') && msg.action === 'move' &&
          last?.type === msg.type && last.action === 'move') queue.pop();
      queue.push(msg);
    }
    void drain();
  };
}

export async function runSession(ws, config) {
  if (ws.readyState !== 1) return;
  const {width, height, title, idle, lifetime} = config;
  const lifetimeController = new AbortController();
  const {promise:closed, resolve:resolveClosed} = Promise.withResolvers();
  let browser, input, capture, ended = false, alive = true;
  const created = Date.now();
  let lastInput = created;
  let credits = 200, lastCredit = created;
  function stop(code) {
    if (ended) return;
    ended = true;
    lifetimeController.abort();
    if (ws.readyState === 1) ws.close(code);
    resolveClosed();
  }
  const pulse = setInterval(() => {
    if (ended || ws.readyState !== 1) return stop(1000);
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 15000);
  const expiry = setInterval(() => {
    const now = Date.now();
    if (now - lastInput >= idle * 1000 || now - created >= lifetime * 1000) stop(4001);
    if (!input && now - created > 60000) stop(4010);
  }, 1000);
  ws.once('close', () => stop(1000));
  ws.once('error', () => stop(4010));
  ws.on('pong', () => { alive = true; });
  ws.on('message', (raw, binary) => {
    const now = Date.now();
    credits = Math.min(200, credits + (now-lastCredit) * 0.14);
    lastCredit = now;
    if (ended || binary || --credits < 0) return stop(4002);
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return stop(4002); }
    if (!msg || typeof msg.type !== 'string') return stop(4002);
    // Public clients never negotiate media, including while a guest is starting.
    if (config.publicOrigin && !publicInputs.has(msg.type)) return stop(4002);
    if (!input) return;
    if (!config.publicOrigin && capture(msg)) return;
    if (raw.length > 1500) return stop(4002);
    input(msg);
  });
  try {
    ws.send(JSON.stringify({type:'start', title, width, height, lifetime, home:Boolean(config.site || config.publicOrigin)}));
    // A process per connection, a fresh temporary profile and the Chromium OS
    // sandbox. The browser only communicates over Playwright's private pipe.
    browser = await chromium.launch({
      chromiumSandbox: true, headless: true, timeout: 20000,
      args: ['--disable-background-networking', '--disable-extensions', '--disable-sync',
        '--disable-features=Translate', '--js-flags=--max-old-space-size=512'],
    });
    if (ended) return;
    browser.on('disconnected', () => stop(4010));
    const start = async () => {
      const context = await browser.newContext({
        viewport:{width,height}, deviceScaleFactor:1, permissions:[],
        acceptDownloads:false, serviceWorkers:'block', bypassCSP:false,
      });
      const page = await context.newPage();
      context.on('page', popup => { if (popup !== page) void popup.close().catch(() => {}); });
      page.on('crash', () => stop(4010));
      page.on('close', () => stop(4010));
      page.on('dialog', dialog => void dialog.dismiss().catch(() => {}));
      page.on('filechooser', picker => void picker.setFiles([]).catch(() => {}));
      page.on('download', download => void download.cancel().catch(() => {}));
      await mountGuest(context, page, config);
      if (ended) return;
      capture = await streamFrames(page, browser, ws, config, stop, lifetimeController.signal);
      if (ended || ws.readyState !== 1) return stop(1000);
      input = sessionInput(page, ws, config, {
        capture, signal: lifetimeController.signal, stop, onActivity: () => { lastInput = Date.now(); },
      });
      ws.send(JSON.stringify({type:'ready'}));
    };
    await Promise.race([start(), closed]);
    await closed;
  } finally {
    clearInterval(pulse);
    clearInterval(expiry);
    ended = true;
    lifetimeController.abort();
    if (browser) await browser.close().catch(() => {});
  }
}
