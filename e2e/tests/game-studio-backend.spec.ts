import { readFile } from 'node:fs/promises';
import { strToU8, zipSync } from 'fflate';
import { expect, test } from '@playwright/test';
import { keepShadowRoots, textIn } from '../helpers/container';

test.beforeEach(async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
});

test('a ZIPP game and the API tester share XDB while a newly opened copy starts fresh', async ({ page }) => {
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const node = { kind: 'box', color: '#cc4455', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], roughness: 0.7, metalness: 0 };
  const scene = {
    name: 'Score test', version: 1, background: '#252a35', sun: 2, speed: 3.5, radius: 4.45,
    nodes: ['player', 'pickup'].map(role => ({ ...node, role, id: role, name: role })),
  };
  const open = async (name: string, buffer: Buffer) => {
    await click('Project menu');
    const picker = page.waitForEvent('filechooser');
    await click('Open project');
    await (await picker).setFiles({ name, buffer, mimeType: 'application/octet-stream' });
    await expect(page.locator('.tree .row.child')).toHaveCount(2);
    await click('Backend');
  };
  await open('Score test.game.json', Buffer.from(JSON.stringify(scene)));
  await page.getByLabel('Backend language').selectOption('ts');
  await click('Add backend');
  await click('schema.sql');
  await expect(page.getByLabel('XDB schema')).toHaveValue(/CREATE TABLE/);
  await page.getByLabel('Request method').selectOption('POST');
  await page.getByLabel('Request body').fill('{"name":"Guest","score":7}');
  await click('Send request');
  const output = page.locator('.api-tester [role=status]');
  await expect(output).toContainText('Guest');
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toContain('Best score 7');
  await click('Stop');
  await page.reload();
  await click('Backend');
  await click('Send request');
  await expect(output).toContainText('Guest');
  await expect(output).toContainText('Player');
  const db = page.waitForEvent('download');
  await click('Save game.db');
  expect((await readFile(await (await db).path())).subarray(0, 15).toString()).toBe('SQLite format 3');
  const file = page.waitForEvent('download');
  await click('Share');
  await page.getByRole('button', { name: /^Download \.softn/ }).click();
  const game = await readFile(await (await file).path());
  await open('Score test.softn', game);
  await expect(page.getByLabel('Backend language')).toHaveValue('ts');
  await click('Send request');
  await expect(output).toContainText('"scores": []');
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toContain('Best score 1');
  await click('Stop');
  page.once('dialog', dialog => dialog.accept());
  await click('Reset test data');
  await expect(output).toContainText('Test data cleared');
  await click('Send request');
  await expect(output).toContainText('"scores": []');
});

test('linked game scenes use the home backend and keep its scores', async ({ page }) => {
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const scene = { name: 'Lookout', version: 1, background: '#252a35', sun: 2, speed: 3.5, radius: 4.45, nodes: [] };
  const child = zipSync({
    'manifest.json': strToU8(JSON.stringify({ engine: 2, backend: { runtime: 'javascript', entry: 'backend/index.js' } })),
    'backend/index.js': strToU8('function handleRequest(){return {status:500}}'),
    'sdk.js': strToU8('// Replaced by the home SDK'),
    'scene.json': strToU8(JSON.stringify(scene)),
    'game.js': strToU8(`export function start() {
      fetch('/api/scores').then(r => r.json()).then(data => {
        document.getElementById('message').textContent = 'Saved score ' + data.scores[0].score;
      });
    }`),
  });
  const home = {
    ...scene, name: 'Valley',
    levels: [{ id: 'lookout', name: 'Lookout', bundle: Buffer.from(child).toString('base64') }],
    code: `export function start(game) {
      fetch('/api/scores', {method:'POST', body:JSON.stringify({name:'Ada', score:53})})
        .then(r => { if (r.ok) game.travel('lookout'); });
    }`,
  };
  await click('Project menu');
  const picker = page.waitForEvent('filechooser');
  await click('Open project');
  await (await picker).setFiles({ name: 'Valley.game.json', buffer: Buffer.from(JSON.stringify(home)), mimeType: 'application/json' });
  await expect(page.getByRole('button', { name: 'Project menu' })).toContainText('Valley');
  await click('Backend');
  await click('Add backend');
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Saved score 53');
});

test('a compact backend keeps the editor and tester usable across pane changes', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.setViewportSize({ width: 320, height: 580 });
  await button('Backend').click();
  await button('Add backend').click();
  const handler = page.getByLabel('Backend handler');
  await expect(handler).toBeVisible();
  await expect(page.getByLabel('Request path')).toBeHidden();
  expect(await page.locator('.backend-workspace').evaluate(el => el.clientWidth === el.scrollWidth)).toBe(true);
  await button('Test API').click();
  await expect(handler).toBeHidden();
  const method = page.getByLabel('Request method');
  const path = page.getByLabel('Request path');
  const body = page.getByLabel('Request body');
  const result = page.locator('.api-tester [role=status]');
  await method.selectOption('POST');
  await body.fill('{"name":"Sam","score":14}');
  await body.press('Control+Enter');
  await expect(result).toContainText('HTTP 200', { timeout: 30000 });
  await expect(result).toContainText('Sam');
  await button('schema.sql').click();
  await expect(page.getByLabel('XDB schema')).toBeVisible();
  await button('Test API').click();
  await expect(result).toContainText('Sam');
  await method.selectOption('GET');
  await expect(result).toBeEmpty();
  await path.press('Enter');
  await expect(result).toContainText('Sam', { timeout: 30000 });
  await path.fill('/api/missing');
  await expect(result).toBeEmpty();
  await path.press('Enter');
  await expect(result).toContainText('HTTP 404');
  await page.setViewportSize({ width: 1100, height: 760 });
  await expect(page.getByLabel('XDB schema')).toBeVisible();
  await expect(result).toBeVisible();
  await expect(button('Test API')).toBeHidden();
});
