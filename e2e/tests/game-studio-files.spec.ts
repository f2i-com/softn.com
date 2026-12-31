import { expect, test } from '@playwright/test';
import { createProject, makeNode } from '../../packages/@softn/game/src/project';
import { keepShadowRoots, textIn } from '../helpers/container';
import { needs3D } from '../helpers/graphics';

/** One triangle as a .glb: a header, the description and three corners. */
function triangle() {
  const corners = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const text = JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Sail', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], buffers: [{ byteLength: corners.length }], bufferViews: [{ buffer: 0, byteLength: corners.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }] });
  const json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4)), head = Buffer.alloc(20), body = Buffer.alloc(8);
  head.write('glTF');
  [2, 28 + json.length + corners.length, json.length, 0x4e4f534a].forEach((value, i) => head.writeUInt32LE(value, 4 + i * 4));
  body.writeUInt32LE(corners.length);
  body.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, json, body, corners]).toString('base64');
}

test('a game made of its own scripts opens on its settings, and changes to them and to a script are kept and played', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  await needs3D(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(button('Project menu')).toBeVisible();
  const game = { ...createProject('Isles'), nodes: [makeNode('box', 'land', { name: 'Land', role: 'scenery' })],
    code: "import { forecast } from './scripts/weather.js';\nexport function update(game) { game.say(forecast(game.settings)); }",
    settings: [{ id: 'wind', name: 'Wind strength', value: 4, min: 0, max: 10 }, { id: 'gale', name: 'Word for it', value: 'breeze' }],
    files: { 'scripts/weather.js': "export const forecast = ({ wind, gale }) => 'Wind ' + wind + ', a ' + gale;\n", 'models/sail.glb': { base64: triangle() } } };
  await page.locator('input[type=file][accept*=".json"], input[type=file]').first().setInputFiles({ name: 'isles.game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(game)) });
  await expect(button('Project menu')).toContainText('Isles');

  // Its scene is empty, so it opens where there is something to change.
  await expect(button('Script')).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Wind strength value').fill('9');
  await page.getByLabel('Word for it').fill('storm');
  await button('Scene').click();
  await expect(page.getByText('The scripts of this game build its world when it plays')).toBeVisible();
  await page.getByRole('button', { name: 'Open its settings' }).click();

  const files = page.getByRole('navigation', { name: 'Scripts and files' });
  await files.getByRole('button', { name: 'weather.js' }).click();
  const source = page.getByLabel('scripts/weather.js', { exact: true });
  await expect(source).toHaveValue(/forecast/);
  await source.fill("export const forecast = ({ wind, gale }) => 'Force ' + wind + ', a ' + gale;\n");
  await files.getByRole('button', { name: /^sail\.glb/ }).click();
  await expect(page.getByText(/, 1 triangle/)).toBeVisible();

  await expect(page.getByText('Saved locally')).toBeVisible();
  await page.reload();
  await expect(button('Project menu')).toContainText('Isles');
  await files.getByRole('button', { name: 'weather.js' }).click();
  await expect(source).toHaveValue(/Force/);
  await button('Play').click();
  await expect.poll(() => textIn(page, '#message'), { timeout: 45_000 }).toContain('Force 9, a storm');
});
