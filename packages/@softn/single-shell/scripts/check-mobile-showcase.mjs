// After building @softn/container, run:
// node packages/@softn/single-shell/scripts/check-mobile-showcase.mjs [path/to/Showcase.softn]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../../../apps/softn-single/', import.meta.url));
const archive = process.argv[2] ?? fileURLToPath(new URL('../../../../apps/softn-web/public/demos/Showcase.softn', import.meta.url));
const config = {
  version: 1, id: 'showcase', title: 'SoftN Showcase', basePath: '/play/showcase',
  bundle: '/play/showcase.softn', directory: { runs: '/api/apps/showcase/runs' },
};
const labels = ['Free', 'X Only', 'Y Only'];
const inset = 4; // The v1 Draggable keeps this much space at each edge.

// A gesture crosses the document, worker and host patcher. Wait for the
// observed geometry, including a second sample after the finger lifts.
async function eventually(check, timeout = 3000) {
  const until = Date.now() + timeout;
  for (;;) {
    try { return await check(); }
    catch (error) {
      if (Date.now() >= until) throw error;
      await delay(40);
    }
  }
}

async function box(cdp, node) {
  const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: node.backendDOMNodeId });
  const [left, top, , , right, bottom] = model.border;
  return { left, top, right, bottom, x: (left + right) / 2, y: (top + bottom) / 2 };
}

// Chromium exposes the component labels in the accessibility tree even
// inside the closed shadow root. Their first shared ancestor is the board.
// Measure each tile's whole box, not just the text or a requested style.
async function layout(cdp) {
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const byId = new Map(nodes.map(n => [n.nodeId, n]));
  const branches = labels.map(label => {
    const branch = [];
    let n = nodes.find(n => n.role.value === 'StaticText' && n.name?.value === label);
    assert.ok(n, 'Missing tile ' + label);
    for (; n; n = byId.get(n.parentId)) branch.push(n);
    return branch;
  });
  const parent = branches[0].find(node => branches.every(branch => branch.includes(node)));
  assert.ok(parent, 'Missing common drag board');
  const board = await box(cdp, parent);
  const tiles = await Promise.all(branches.map(branch => box(cdp, branch[branch.indexOf(parent) - 1])));
  return { board, ...Object.fromEntries(labels.map((name, i) => [name, tiles[i]])) };
}

function near(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 1.5, label + ' expected ' + expected + ', got ' + actual);
}

function inside(tile, board) {
  assert.ok(tile.left >= board.left - 1 && tile.top >= board.top - 1 &&
    tile.right <= board.right + 1 && tile.bottom <= board.bottom + 1,
    'Tile escaped the drag board ' + JSON.stringify({ tile, board }));
}

async function gesture(cdp, name, dx, dy) {
  const before = await layout(cdp);
  const tile = before[name];
  const board = before.board;
  inside(tile, board);
  const x = Math.round(tile.x);
  const y = Math.round(tile.y);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ x, y, id: 1 }]);
  for (let i = 1; i <= 6; i++) {
    await touch('touchMove', [{ x: x + dx * i / 6, y: y + dy * i / 6, id: 1 }]);
  }
  await touch('touchEnd', []);

  const expectedX = name === 'Y Only' ? 0 : Math.max(board.left + inset - tile.left, Math.min(dx, board.right - inset - tile.right));
  const expectedY = name === 'X Only' ? 0 : Math.max(board.top + inset - tile.top, Math.min(dy, board.bottom - inset - tile.bottom));
  const verify = async () => {
    const after = await layout(cdp);
    near(after.board.y, board.y, 'Page scrolled during drag');
    near(after.board.x, board.x, 'Board moved horizontally');
    for (const label of labels) {
      near(after[label].x - before[label].x, label === name ? expectedX : 0, label + ' horizontal movement');
      near(after[label].y - before[label].y, label === name ? expectedY : 0, label + ' vertical movement');
    }
    inside(after[name], after.board);
  };
  await eventually(verify);
  await delay(80);
  await verify();
}

test('Play shell · Component Showcase touch dragging', async t => {
  const bytes = await readFile(archive);
  const server = await createServer({
    root, base: '/play/', logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    plugins: [{ name: 'directory-config', transformIndexHtml() {
      return [{ tag: 'script', attrs: { type: 'application/json', id: 'softn-runtime-config' }, children: JSON.stringify(config) }];
    } }],
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ isMobile: true, hasTouch: true, deviceScaleFactor: 2.625,
    viewport: { width: 412, height: 915 } });
  const cdp = await page.context().newCDPSession(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const { origin } = new URL(server.resolvedUrls.local[0]);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === config.bundle) return route.fulfill({ body: bytes, contentType: 'application/octet-stream' });
    if (url.pathname === config.directory.runs) return route.fulfill({ json: { ok: true } });
    return route.continue();
  });
  t.diagnostic('Chromium ' + browser.version() + ', emulated touch, ' + archive);
  await page.goto(origin + config.basePath);
  const tab = await eventually(async () => {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    const drag = nodes.find(n => n.role.value === 'button' && n.name?.value === 'Drag');
    assert.ok(drag, 'Showcase did not expose the Drag tab. ' + errors.join('\n'));
    return box(cdp, drag);
  }, 15000);
  await page.touchscreen.tap(tab.x, tab.y);
  await eventually(() => layout(cdp), 10000);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const initial = await layout(cdp);
  for (const label of labels) {
    await t.test(label + ' tracks a diagonal swipe on permitted axes only', () => gesture(cdp, label, 36, 30));
  }
  await t.test('a second drag stays inside the board even when the finger leaves it', async () => {
    const { Free, board } = await layout(cdp);
    await gesture(cdp, 'Free', Math.round(board.right - Free.x + 8), Math.round(board.bottom - Free.y + 8));
  });
  // Also run against older, published bundles which have no reset button.
  const reset = (await cdp.send('Accessibility.getFullAXTree')).nodes.find(
    n => n.role.value === 'button' && n.name?.value === 'Reset tiles');
  if (reset) {
    await t.test('Reset tiles restores all three and a fresh drag still works', async () => {
      const button = await box(cdp, reset);
      await page.touchscreen.tap(button.x, button.y);
      await eventually(async () => {
        const restored = await layout(cdp);
        for (const label of labels) {
          near(restored[label].x, initial[label].x, label + ' reset x');
          near(restored[label].y, initial[label].y, label + ' reset y');
        }
      });
      await gesture(cdp, 'Free', Math.round(initial.board.right - initial.Free.x + 8),
        Math.round(initial.board.bottom - initial.Free.y + 8));
    });
  }
  await t.test('narrowing the screen brings the released tile back into reach', async () => {
    const before = await layout(cdp);
    await page.setViewportSize({ width: 350, height: 760 });
    await eventually(async () => {
      const after = await layout(cdp);
      assert.ok(after.board.right < before.Free.right, 'The resized board must be narrower');
      for (const label of labels) inside(after[label], after.board);
      near(after.Free.right, after.board.right - inset, 'Right edge after resize');
    });
    await gesture(cdp, 'Free', -42, -24);
  });
  await t.test('dragging after scrolling uses the new board origin', async () => {
    const { board } = await layout(cdp);
    await page.mouse.move(board.x, board.bottom + 20);
    await page.mouse.wheel(0, 120);
    await eventually(async () => {
      near((await layout(cdp)).board.y, board.y - 120, 'Page scroll');
    });
    await gesture(cdp, 'Free', -30, -42);
  });
  assert.deepEqual(errors, []);
});
