import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createFlatProject, levelFromText } from '../../packages/@softn/game/src';
import { keepShadowRoots, openBundle, textIn } from '../helpers/container';
import { needs3D } from '../helpers/graphics';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const screen = (page: Page) => textIn(page, '.hud-screen:not([hidden]) h1');
// The editor saves a moment after a change, so the first draft may not be there yet.
const saved = async (page: Page) => (await page.waitForFunction(() => JSON.parse(localStorage.getItem('softn.game.project.v1') ?? 'null')?.project)).jsonValue();

test('a gap in a 2D level is painted shut, and the player reaches the flag in Play and in Runtime', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  await keepShadowRoots(page);
  await page.goto('/game/');
  await needs3D(page);
  // Eight squares of nothing is more than a jump, and falling in costs the only life.
  const { nodes, sprites } = levelFromText({ rows: ['..................', '.P..............F.', '#####........#####'] });
  const project = { ...createFlatProject('blank', 'Bridge'), nodes, sprites, code: '', flat: { view: 'side', lives: 1 },
    hud: { items: [], win: { title: 'Across', button: 'Again' }, lose: { title: 'Fell', button: 'Again' } } };
  await button(page, 'Project menu').click();
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Open project').click();
  await (await chooser).setFiles({ name: 'Bridge.game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await expect(button(page, 'Project menu')).toContainText('Bridge');

  await button(page, 'Play').click();
  await expect(page.locator('.player .loading')).toHaveCount(0, { timeout: 60_000 });
  await page.keyboard.down('d');
  await expect.poll(() => screen(page), { timeout: 20_000 }).toBe('Fell');
  await page.keyboard.up('d');
  await button(page, 'Stop').click();

  await page.locator('.tree-list .node', { hasText: 'Level' }).first().click();
  await button(page, 'Focus selection (F)').click();
  await button(page, 'Paint #').click();
  // Focus puts the middle of the level in the middle of the picture. The ground is a little under it.
  const box = (await page.locator('canvas:visible').first().boundingBox())!;
  const x = box.x + box.width / 2, middle = box.y + box.height / 2;
  const rows = async (): Promise<string[]> => (await saved(page)).nodes.find((n: { tiles?: object }) => n.tiles).tiles.rows;
  const before = await rows();
  let y = 0;
  for (let down = 8; !y && down < 160; down += 8) {
    await page.mouse.click(x, middle + down);
    await expect.poll(rows).not.toEqual(before);
    if ((await rows()).length === 3 && (await rows())[2].split('#').length === 12) y = middle + down;
    await button(page, 'Undo (Ctrl+Z)').click();
    await expect.poll(rows).toEqual(before);
  }
  expect(y).toBeGreaterThan(0);
  await page.mouse.move(x - 240, y);
  await page.mouse.down();
  await page.mouse.move(x + 240, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await rows()).at(-1)).toContain('#'.repeat(18));

  const across = async () => {
    await page.keyboard.down('d');
    try { await expect.poll(() => screen(page), { timeout: 30_000 }).toBe('Across'); } finally { await page.keyboard.up('d'); }
  };
  await button(page, 'Play').click();
  await expect(page.locator('.player .loading')).toHaveCount(0, { timeout: 60_000 });
  await across();
  await button(page, 'Stop').click();
  await button(page, 'Share').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download \.softn/ }).click();
  const bytes = await readFile(await (await download).path());
  await openBundle(page, 'Bridge.softn', bytes);
  // The words over the picture go once the game takes keys.
  await expect.poll(() => textIn(page, '#restart:not([hidden])'), { timeout: 60_000 }).toBeTruthy();
  await expect.poll(() => textIn(page, '#loading:not([hidden])')).toBeFalsy();
  await across();
  expect(errors).toEqual([]);
});

test('Upgrade the look changes how a game is drawn, and nothing about how it plays', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  await keepShadowRoots(page);
  await page.goto('/game/');
  await needs3D(page);
  await button(page, 'Project menu').click();
  await button(page, 'New scene').click();
  await button(page, 'Collect').click();
  await expect(button(page, 'Project menu')).toContainText('Collect');
  await expect.poll(async () => (await saved(page)).name).toBe('Collect');
  const before = await saved(page);
  await page.getByRole('button', { name: /Scene settings/ }).click();
  await page.getByRole('group', { name: 'Look' }).getByRole('button', { name: /^Realistic/ }).click();
  await page.getByLabel('Time of day').selectOption('golden');
  await button(page, 'Upgrade the look').click();
  await expect.poll(async () => (await saved(page)).lens?.edges).toBe('temporal');
  const after = await saved(page);
  const rules = (p: typeof before) => ({ code: p.code, graph: p.graph, camera: p.camera, controls: p.controls, speed: p.speed, radius: p.radius, hud: p.hud,
    nodes: p.nodes.map((n: Record<string, unknown>) => [n.id, n.kind, n.role, n.position, n.rotation, n.scale, n.body]) });
  expect(rules(after)).toEqual(rules(before));
  expect(after.nodes.filter((n: { surface?: object }) => n.surface).length).toBeGreaterThan(0);

  // It draws, and the first coin is straight ahead.
  await button(page, 'Play').click();
  await expect(page.locator('.player .loading')).toHaveCount(0, { timeout: 60_000 });
  if (await screen(page)) await page.keyboard.press('Enter');
  await expect.poll(() => textIn(page, '.hud-stack[data-at="top-left"] .hud-item')).toContain('0 / 8');
  await page.keyboard.down('w');
  try { await expect.poll(() => textIn(page, '.hud-stack[data-at="top-left"] .hud-item'), { timeout: 30_000 }).not.toContain('0 / 8'); }
  finally { await page.keyboard.up('w'); }
  expect(errors).toEqual([]);
});
