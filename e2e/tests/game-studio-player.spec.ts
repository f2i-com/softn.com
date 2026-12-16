import { expect } from '@playwright/test';
import { createGameBackend } from '../../packages/@softn/game/src/backend';
import { createProject, makeNode } from '../../packages/@softn/game/src/project';
import { keepShadowRoots, seeIn, textIn } from '../helpers/container';
import { test } from '../helpers/offlineSite';

test('the runtime opens a Game Studio project and restores its XDB score offline', async ({ page, offlineSite }) => {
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
  await page.getByRole('button', { name: 'Open file', exact: true }).click();
  await (await chooser).setFiles({
    name: 'Woods.game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  const renderer = async () => (await seeIn(page, '#view'))?.attrs['data-game-renderer'];
  await expect.poll(() => textIn(page, '#saved-score'), { timeout: 45_000 }).toBe('Score 13');
  await expect.poll(renderer).toMatch(/^(webgpu|webgl2)$/);
  await page.locator('.softn-frame-home').first().click();
  const card = page.getByRole('button', { name: 'Open Summer Woods', exact: true });
  await expect(card).toHaveAccessibleDescription(/Offline ready/i, { timeout: 60_000 });
  expect([...offlineSite.requestedPaths].some(path => path.startsWith('/api/scores'))).toBe(false);

  offlineSite.disconnect();
  await page.goto(scope);
  await card.click();
  await expect.poll(() => textIn(page, '#saved-score'), { timeout: 45_000 }).toBe('Score 14');
  await expect.poll(renderer).toMatch(/^(webgpu|webgl2)$/);
});

test('the built player opens an opted-in editable game and runs a disposable manual session', async ({ page }) => {
  await page.goto('/web/?agent=1');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open file', exact: true }).click();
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
