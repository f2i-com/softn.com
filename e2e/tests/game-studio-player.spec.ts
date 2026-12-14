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
