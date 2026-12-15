import { chromium } from 'playwright';
import { createInput } from './input.mjs';
import { mountGuest } from './guest.mjs';
import { streamFrames } from './media.mjs';

const publicInputs = new Set(['pointer', 'touch', 'wheel', 'key', 'text']);

export async function runSession(ws, config) {
  if (ws.readyState !== 1) return;
  const {width, height, title, idle, lifetime} = config;
  const lifetimeController = new AbortController();
  const {promise:closed, resolve:resolveClosed} = Promise.withResolvers();
  let browser, input, signal, ended = false, alive = true;
  const created = Date.now();
  let lastInput = created;
  const queue = [];
  let applying = false;
  let credits = 200, lastCredit = created;
  function stop(code) {
    if (ended) return;
    ended = true;
    lifetimeController.abort();
    queue.length = 0;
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
  async function drain() {
    if (applying || !input) return;
    applying = true;
    try {
      while (queue.length && !ended) {
        if (!await input(queue.shift())) return stop(4002);
        lastInput = Date.now();
      }
    } catch { stop(4010); }
    finally { applying = false; }
  }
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
    if (!config.publicOrigin && signal(msg)) return;
    if (queue.length > 40 || raw.length > 1500) return stop(4002);
    const last = queue.at(-1);
    if ((msg.type === 'pointer' || msg.type === 'touch') && msg.action === 'move' &&
        last?.type === msg.type && last.action === 'move') queue.pop();
    queue.push(msg);
    void drain();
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
      signal = await streamFrames(page, browser, ws, config, stop, lifetimeController.signal);
      if (ended || ws.readyState !== 1) return stop(1000);
      input = createInput(page, {width,height});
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
