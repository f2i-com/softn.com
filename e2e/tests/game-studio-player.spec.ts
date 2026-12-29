import { expect, type Page } from '@playwright/test';
import { createGameBackend } from '../../packages/@softn/game/src/backend';
import { createProject, makeNode, type GameProject } from '../../packages/@softn/game/src/project';
import { keepShadowRoots, seeIn, textIn } from '../helpers/container';
import { test } from '../helpers/offlineSite';
import { savedApp } from '../helpers/library';

test('the runtime opens a Game Studio project and restores its XDB score offline', { tag: '@engines', annotation: { type: 'covers', description: "a game's save" } }, async ({ page, offlineSite }) => {
  test.setTimeout(150_000);
  const scope = offlineSite.origin + '/web/';
  await keepShadowRoots(page);
  await page.goto(scope);
  test.skip(!await page.evaluate(() => Boolean(navigator.serviceWorker &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires offline workers and WebGL 2.');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 60_000 });

  const project = {
    ...createProject('Summer Woods'),
    nodes: [makeNode('box', 'stump')],
    backend: createGameBackend('ts'),
    code: `export function start(game) {
      const result = document.createElement('div');
      result.id = 'saved-score';
      document.body.appendChild(result);
      fetch('/api/scores').then(r => r.json()).then(data => {
        const score = data.scores.length ? data.scores[0].score + 1 : 13;
        return fetch('/api/scores', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Player', score })
        });
      }).then(r => r.json()).then(data => {
        result.textContent = 'Score ' + data.scores[0].score;
      });
    }`,
  };
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a file', exact: true }).click();
  await (await chooser).setFiles({
    name: 'Woods.game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  const renderer = async () => (await seeIn(page, '#view'))?.attrs['data-game-renderer'];
  await expect.poll(() => textIn(page, '#saved-score'), { timeout: 45_000 }).toBe('Score 13');
  await expect.poll(renderer).toMatch(/^(webgpu|webgl2)$/);
  await page.locator('.softn-frame-home').first().click();
  const card = savedApp(page, 'Summer Woods');
  await expect(card.offline).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  expect([...offlineSite.requestedPaths].some(path => path.startsWith('/api/scores'))).toBe(false);

  offlineSite.disconnect();
  await page.goto(scope);
  await card.open.click();
  await expect.poll(() => textIn(page, '#saved-score'), { timeout: 45_000 }).toBe('Score 14');
  await expect.poll(renderer).toMatch(/^(webgpu|webgl2)$/);
});

/** Open a project in the runtime as a person does, and touch nothing after that. */
async function openProject(page: Page, project: GameProject) {
  await keepShadowRoots(page);
  await page.goto('/web/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a file', exact: true }).click();
  await (await chooser).setFiles({ name: 'Game.game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
}

test('the runtime answers a game\'s screens by keyboard without a click in it first', async ({ page }) => {
  test.setTimeout(120_000);
  await openProject(page, { ...createProject('Quick Loss'), nodes: [makeNode('fox', 'fox', { role: 'player' })],
    hud: { items: [], title: { title: 'Quick Loss' }, lose: { title: 'Too slow' } },
    graph: { nodes: [{ id: 'soon', kind: 'timer', seconds: 1, next: 'lose', x: 0, y: 0 }, { id: 'lose', kind: 'end', result: 'lose', x: 200, y: 0 },
      { id: 'begin', kind: 'start', next: 'say', x: 0, y: 200 }, { id: 'say', kind: 'message', text: 'Be quick', x: 200, y: 200 }] } });
  const screen = () => textIn(page, '.hud-screen:not([hidden]) h1');
  await expect.poll(async () => (await seeIn(page, '#loading'))?.text ?? 'gone', { timeout: 60_000, intervals: [50] }).toContain('Quick Loss');
  await expect.poll(async () => (await seeIn(page, '#loading'))?.text ?? 'gone', { timeout: 60_000 }).toBe('gone');
  expect([await screen(), await textIn(page, '#message')]).toEqual(['Quick Loss', '']);
  await page.keyboard.press('Enter');
  await expect.poll(() => textIn(page, '#message')).toBe('Be quick');
  await expect.poll(screen, { timeout: 30_000 }).toBe('Too slow');
  await page.waitForTimeout(700);
  await page.keyboard.press('Space');
  await expect.poll(screen, { intervals: [50] }).toBeFalsy();
  await expect.poll(screen, { timeout: 30_000 }).toBe('Too slow');
  // The screen's button has the focus as it comes up, and what lies behind it is out of reach.
  expect((await seeIn(page, '.hud-screen:not([hidden]) button'))?.focused).toBe(true);
});

test('a browser that cannot draw in a worker is told so', async ({ browser, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'Takes OffscreenCanvas away as the worker is fetched.');
  // A service worker would answer for the file before the test can change it.
  const context = await browser.newContext({ baseURL, serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.addInitScript(() => { delete (window as { OffscreenCanvas?: unknown }).OffscreenCanvas; });
  await page.route(/container-worker[^/]*\.js/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: 'delete self.OffscreenCanvas;' + await response.text() });
  });
  await openProject(page, { ...createProject('Old Browser'), nodes: [makeNode('fox', 'fox', { role: 'player' })] });
  await expect.poll(() => textIn(page, '#loading'), { timeout: 60_000 }).toBe('Old Browser' +
    'This browser cannot play 3D games: update it, or open the game in a current version of Chrome, Edge, Firefox or Safari.');
  await context.close();
});

test('the built player opens an opted-in editable game and runs a disposable manual session', async ({ page }) => {
  await page.goto('/web/?agent=1');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a file', exact: true }).click();
  await (await chooser).setFiles('examples/game-studio/sinder/Sinder.game.json');
  const panel = page.getByRole('region', { name: 'Agent access' });
  const click = (name: string) => panel.getByRole('button', { name, exact: true }).click();
  const toggle = panel.getByRole('button', { name: 'Agent access', exact: true });
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await expect(panel.getByRole('button', { name: 'Observe' })).toHaveCount(0);
  await panel.getByLabel('Run listed actions on this copy').check();
  await panel.getByLabel('Advance the game clock and move the player').check();
  await click('Start isolated simulation');
  await panel.getByLabel('forward').check({ timeout: 35_000 });
  await click('Advance');
  const receipt = panel.getByLabel('Agent result');
  await expect(receipt).toContainText('"ticksApplied": 60');
  await panel.getByLabel('target', { exact: true }).fill('sinder');
  await click('Interact with a nearby target');
  await expect(receipt).toContainText('meet_sinder');
  await click('Stop');
  await expect(receipt).toHaveCount(0);
  await expect(panel.getByRole('status')).toContainText('Temporary data discarded');
});
