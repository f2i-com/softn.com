/**
 * The mouse held for an app and a gamepad read for it, in a real browser: a page written as for
 * an ordinary site turns with the captured mouse, loses it at Escape and when SoftN asks the
 * person something, and is driven by a pad. The rules one by one are unit tests
 * (packages/@softn/container/test/page-input.test.ts); what only a browser shows is here: that
 * a real press is enough, and that the movement arrives.
 */
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createProject, makeNode } from '../../packages/@softn/game/src/project';
import { containerBundle } from '../helpers/bundle';
import { watchConsole } from '../helpers/console';
import { centreOf, clickIn, keepShadowRoots, openBundle, seeIn, textIn } from '../helpers/container';

// Chromium's small headless build answers each move of a held mouse on Linux with the same move back, on any
// page, so that nothing turns. The whole browser, which people have, does not.
test.use({ channel: [async ({ browserName }, use) => use(browserName === 'chromium' ? 'chromium' : undefined), { scope: 'worker' }] });

/** A look with the mouse, a walk with the left stick, and what happened, as text. */
const GAME = `<!doctype html><html><head><meta charset="utf-8"><title>Look and walk</title>
<style>html, body { margin: 0; height: 100%; } canvas { display: block; width: 100%; height: 300px; background: #223; }</style></head>
<body><canvas id="view"></canvas><p id="turn">0,0</p><p id="walk">0</p><p id="held">starting</p><p id="log"></p>
<script>
  const view = document.getElementById('view');
  const put = (id, text) => { document.getElementById(id).textContent = text; };
  const note = (text) => { document.getElementById('log').textContent += text + ' '; };
  let yaw = 0, pitch = 0, walked = 0;
  view.addEventListener('click', () => view.requestPointerLock().then(() => note('captured'), (error) => note(error.name)));
  document.addEventListener('pointerlockchange', () => put('held', document.pointerLockElement === view ? 'held' : 'free'));
  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== view) return;
    yaw += e.movementX; pitch += e.movementY;
    put('turn', yaw + ',' + pitch);
  });
  document.addEventListener('keydown', (e) => { note('key:' + e.key); if (e.key === 'c') view.requestPointerLock().then(() => note('captured'), () => note('refused')); });
  addEventListener('gamepadconnected', (e) => note('pad:' + e.gamepad.id));
  const frame = () => {
    const pad = navigator.getGamepads()[0];
    if (pad) { walked += pad.axes[0]; put('walk', (pad.buttons[0].pressed ? 'jump ' : '') + pad.axes[0] + ' ' + (walked > 0)); }
    requestAnimationFrame(frame);
  };
  frame();
  put('held', 'free');
</script></body></html>`;

const held = (page: Page) => page.evaluate(() => document.pointerLockElement !== null);

async function open(page: Page, files: Record<string, string>): Promise<{ x: number; y: number }> {
  await keepShadowRoots(page);
  await openBundle(page, 'game.softn', containerBundle(files));
  await expect.poll(() => textIn(page, '#held'), { timeout: 60_000 }).toBe('free');
  return centreOf(page, '#view');
}

const NO_CAPTURE = 'the WebKit that Playwright drives has no window, and refuses every capture for want of its focus';

test('a game holds the mouse after a click, turns with it, and gives it back at Escape', async ({ page, browserName }, info) => {
  test.skip(browserName === 'webkit', NO_CAPTURE);
  const problems = watchConsole(page, info);
  const at = await open(page, { 'index.html': GAME });
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => textIn(page, '#held')).toBe('held');
  expect(await held(page)).toBe(true);
  // Firefox puts the pointer in the middle of the window as it captures it: turned from where the first move leaves it.
  await page.mouse.move(at.x + 10, at.y + 2);
  await expect.poll(() => textIn(page, '#turn')).not.toBe('0,0');
  const [yaw, pitch] = (await textIn(page, '#turn'))!.split(',').map(Number);
  for (let step = 2; step <= 6; step++) await page.mouse.move(at.x + step * 10, at.y + step * 2);
  await expect.poll(() => textIn(page, '#turn')).toBe(`${yaw + 50},${pitch + 10}`);

  await page.keyboard.press('Escape');
  await expect.poll(() => textIn(page, '#held')).toBe('free');
  expect(await held(page)).toBe(false);
  // Not taken straight back: a key does not do it, and a click does.
  await page.keyboard.press('c');
  await expect.poll(() => textIn(page, '#log')).toBe('captured key:c refused ');
  expect(await held(page)).toBe(false);
  // A browser waits a moment itself after the person's Escape.
  await page.waitForTimeout(1500);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => textIn(page, '#held')).toBe('held');
  expect(problems.uncaught).toEqual([]);
});

test('it cannot hold the mouse while SoftN asks the person something, and lets go of it for a question', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_CAPTURE);
  const at = await open(page, {
    'index.html': GAME,
    'permission.json': JSON.stringify({ permissions: { net: { enabled: true, allowed_hosts: ['api.example.com'] } } }),
  });
  const bar = page.locator('[data-softn-consent]');
  await expect(bar).toHaveAttribute('data-softn-consent', 'asking');
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => textIn(page, '#log')).toBe('NotAllowedError ');
  expect(await held(page)).toBe(false);

  await bar.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(bar).toHaveAttribute('data-softn-consent', '');
  const again = await centreOf(page, '#view');
  await page.mouse.click(again.x, again.y);
  await expect.poll(() => textIn(page, '#held')).toBe('held');
  // The question comes back while the mouse is held, as it does when the app asks for what it was not allowed.
  await page.getByRole('button', { name: 'Review permissions', exact: true }).evaluate((review) => (review as HTMLElement).click());
  await expect.poll(() => textIn(page, '#held')).toBe('free');
  expect(await held(page)).toBe(false);
  await expect(bar).toHaveAttribute('data-softn-consent', 'asking');
});

/** A gamepad of the page's, and what moves its sticks and buttons. */
async function pretendPad(page: Page): Promise<(axes: number[], pressed?: number[]) => Promise<void>> {
  await page.addInitScript(() => {
    const pad = {
      id: 'Maker Pad 9 (Vendor: 1234 Product: 5678)', index: 0, connected: true, mapping: 'standard', timestamp: 1, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    Object.assign(window, { pretendPad: pad });
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad, null, null, null] });
  });
  return (axes, pressed = []) => page.evaluate(([to, down]) => {
    const { pretendPad } = window as unknown as { pretendPad: { axes: number[]; buttons: unknown[] } };
    pretendPad.axes = [0, 0, 0, 0].map((rest, at) => to[at] ?? rest);
    pretendPad.buttons = pretendPad.buttons.map((_, at) => ({ pressed: down.includes(at), touched: down.includes(at), value: down.includes(at) ? 1 : 0 }));
  }, [axes, pressed] as const);
}

test('a gamepad drives it, unnamed, until the person turns to the page around it', async ({ page }, info) => {
  const problems = watchConsole(page, info);
  const set = await pretendPad(page);
  await open(page, { 'index.html': GAME });
  await clickIn(page, '#walk');
  await expect.poll(() => textIn(page, '#log')).toBe('pad:Gamepad ');
  await set([0.70001], [0]);
  await expect.poll(() => textIn(page, '#walk')).toBe('jump 0.7 true');
  // The person turns to the runtime's own bar: everything is let go of for the app.
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).focus();
  await expect.poll(() => textIn(page, '#walk')).toBe('0 true');
  await clickIn(page, '#turn');
  await expect.poll(() => textIn(page, '#walk')).toBe('jump 0.7 true');
  expect(problems.uncaught).toEqual([]);
});

/** Says where the player is and looks, for how long it has played, and how often the game heard a press. */
const STUDIO_SCRIPT = `const told = document.createElement('p');
told.id = 'told';
let presses = 0, used = 0;
document.body.appendChild(told);
for (const type of ['pointerdown', 'click']) document.getElementById('view').addEventListener(type, () => presses++);
export function interact() { used++; }
export function update(game) {
  const ahead = game.camera.getWorldDirection(game.camera.position.clone()), { x, z } = game.player.position;
  told.textContent = JSON.stringify({ yaw: Math.atan2(ahead.x, -ahead.z), walked: Math.hypot(x, z), time: game.time, presses, used });
}`;
const inGame = async (page: Page) => JSON.parse((await textIn(page, '#told')) || '{"time":0}') as Record<'yaw' | 'walked' | 'time' | 'presses' | 'used', number>;

test('a game from Game Studio is played with a held mouse and a gamepad, there and in Runtime', async ({ page, browserName }, info) => {
  test.skip(browserName === 'webkit', 'the WebKit that Playwright drives draws no 3D in a worker, and ' + NO_CAPTURE);
  test.setTimeout(180_000);
  const problems = watchConsole(page, info), set = await pretendPad(page);
  await keepShadowRoots(page);
  await page.goto('/game/');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const project = { ...createProject('Look Out'), radius: 200, code: STUDIO_SCRIPT, nodes: [makeNode('box', 'ground', { position: [0, -0.1, 0], scale: [60, 0.2, 60] }),
    makeNode('fox', 'fox', { role: 'player', rotation: [0, 180, 0] }), makeNode('lantern', 'lamp', { position: [1, 0, 0], interaction: { radius: 20, objective: 'lamp', message: 'Lit', again: true } })] };
  await click('Project menu');
  const chooser = page.waitForEvent('filechooser');
  await click('Open project');
  await (await chooser).setFiles({ name: 'Look.game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await expect(page.locator('.tree-list')).toHaveText(/Look Out/);
  await page.getByRole('button', { name: /Scene settings/ }).click();
  const field = (name: string | RegExp) => page.locator('.inspector label.field').filter({ hasText: name });
  await field(/^Camera(Fixed)/).locator('select').selectOption('first-person');
  await field('Look around').locator('select').selectOption('lock');
  await expect(page.getByText('A gamepad is connected.')).toBeVisible();

  const start = async () => { await expect.poll(async () => (await inGame(page)).time, { timeout: 60_000 }).toBeGreaterThan(0.3); return centreOf(page, '#view'); };
  const pause = async () => (await seeIn(page, '.paused:not([hidden]) button'))?.text;
  const prompt = async () => (await textIn(page, '.prompt'))?.replace(/\s+/g, ' ');
  async function play() {
    const at = await start();
    // Everything said names the keys, until the gamepad is used.
    await expect.poll(prompt).toBe('E · Use Click to look around');
    expect(await textIn(page, '#message')).toMatch(/^WASD \/ Arrows.*Esc to pause$/);
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => held(page)).toBe(true);
    await expect.poll(prompt).toBe('E · Use');
    const before = await inGame(page);
    for (let step = 1; step <= 6; step++) await page.mouse.move(at.x + step * 20, at.y);
    await expect.poll(async () => (await inGame(page)).yaw).toBeGreaterThan(before.yaw + 0.1);
    // The click that took the mouse was not the game's. The next one is.
    expect((await inGame(page)).presses).toBe(0);
    await page.mouse.click(at.x, at.y);
    await expect.poll(async () => (await inGame(page)).presses).toBe(2);
    await page.keyboard.press('Escape');
    await expect.poll(pause).toBe('Click to go on');
    expect(await held(page)).toBe(false);
    const { time } = await inGame(page);
    await page.waitForTimeout(400);
    expect((await inGame(page)).time).toBe(time);
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => held(page)).toBe(true);
    await expect.poll(async () => (await inGame(page)).time).toBeGreaterThan(time);
    // Start gives the mouse back as well, and goes on.
    await set([], [9]);
    await expect.poll(pause).toBe('Go on');
    expect(await held(page)).toBe(false);
    expect((await seeIn(page, '.paused button.chosen'))?.text).toBe('Go on');
    await set([]);
    await set([], [0]);
    await expect.poll(pause).toBeUndefined();
    await expect.poll(prompt).toBe('X / Square · Use');
    expect(await textIn(page, '#message')).toMatch(/^Left stick to move.*Start to pause$/);
    const { walked, used } = await inGame(page);
    await set([0, -1], [2]);
    await expect.poll(async () => (await inGame(page)).walked).toBeGreaterThan(walked + 1);
    expect((await inGame(page)).used).toBe(used + 1);
    const { yaw } = await inGame(page);
    await set([0, 0, -1]);
    await expect.poll(async () => (await inGame(page)).yaw).toBeLessThan(yaw - 0.1);
    await set([]);
    // Escape pauses with the mouse free as well, and Enter goes on without it.
    await page.keyboard.press('Escape');
    await expect.poll(pause).toBe('Click to go on');
    await page.keyboard.press('Enter');
    await expect.poll(prompt).toBe('E · Use Click to look around');
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => held(page)).toBe(true);
  }
  await click('Play');
  await play();
  // Stopping by its key leaves the mouse to the editor, and so do two presses of Escape.
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect(await held(page)).toBe(false);
  await click('Play');
  const at = await start();
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => held(page)).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(pause).toBe('Click to go on');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect(await held(page)).toBe(false);

  const download = page.waitForEvent('download');
  await click('Share');
  await page.getByRole('button', { name: /^Download \.softn/ }).click();
  await openBundle(page, 'Look Out.softn', await readFile(await (await download).path()));
  await play();
  expect(problems.uncaught).toEqual([]);
});
