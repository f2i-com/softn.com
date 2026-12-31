import { expect, test } from '@playwright/test';
import { createProject, makeNode } from '../../packages/@softn/game/src/project';
import { keepShadowRoots, seeIn, textIn } from '../helpers/container';
import { needs3D } from '../helpers/graphics';

// A second of silence: a WAV header and eight thousand middle samples.
const clip = Buffer.alloc(8044, 128);
clip.write('RIFF');
clip.writeUInt32LE(8036, 4);
clip.write('WAVEfmt ', 8);
for (const [at, value] of [[16, 16], [24, 8000], [28, 8000], [40, 8000]]) clip.writeUInt32LE(value, at);
for (const [at, value] of [[20, 1], [22, 1], [32, 1], [34, 8]]) clip.writeUInt16LE(value, at);
clip.write('data', 36);

test('a game with a camera, rules, sounds, a display and controls is made and won without a script', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.addInitScript(() => {
    const heard: string[] = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { heard.push(this.loop ? 'loop' : 'once'); return play.call(this); };
    Object.assign(window, { heard });
  });
  await keepShadowRoots(page);
  await page.goto('/game/');
  await needs3D(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const project = { ...createProject('Gate Run'), radius: 60, nodes: [
    makeNode('box', 'ground', { position: [0, -0.1, 0], scale: [60, 0.2, 60] }),
    makeNode('fox', 'fox', { role: 'player' }), makeNode('gate', 'gate', { position: [0, 0, 8] })] };
  await click('Project menu');
  const chooser = page.waitForEvent('filechooser');
  await click('Open project');
  await (await chooser).setFiles({ name: 'Gate.game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await expect(page.locator('.tree-list')).toHaveText(/Gate RunBoxFoxGate/);

  await page.getByRole('button', { name: /Scene settings/ }).click();
  const field = (name: string | RegExp) => page.locator('.inspector label.field').filter({ hasText: name });
  await field(/^Camera(Fixed)/).locator('select').selectOption('behind');
  await field('Look around').locator('select').selectOption('drag');
  await page.getByLabel('Sound files').setInputFiles({ name: 'evening song.wav', mimeType: 'audio/wav', buffer: clip });
  await page.getByLabel('Music', { exact: true }).selectOption('evening-song');
  await page.getByTitle('Add timer', { exact: true }).click();
  for (const name of ['Title screen', 'Win screen']) await field(name).getByRole('checkbox').check();
  await expect.poll(() => textIn(page, '.hud-screen:not([hidden]) h1')).toBe('You win!');

  await click('Logic');
  for (const name of ['Player arrives', 'Win or lose']) {
    await click('Add node');
    await page.locator('.logic-menu').getByRole('button', { name, exact: true }).click();
  }
  await expect(page.locator('.logic-node')).toHaveCount(2);
  await page.locator('.logic-node .socket.output').first().click();
  await page.locator('.logic-node .socket.input').last().click();
  await expect(page.locator('.logic-wires .wire')).not.toHaveCount(0);

  await click('Play');
  const screen = () => textIn(page, '.hud-screen:not([hidden]) h1');
  const ready = async () => (await seeIn(page, '.hud-screen:not([hidden]) button'))?.focused;
  const timer = () => textIn(page, '.hud-stack[data-at="top-right"] .hud-item');
  await expect(page.locator('.player .loading')).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(screen).toBe('Gate Run');
  await expect.poll(ready).toBe(true);
  await page.waitForTimeout(1200);
  expect(await timer()).toBe('0:00');
  await page.keyboard.press('Enter');
  await expect.poll(screen).toBeFalsy();
  await page.keyboard.down('w');
  await expect.poll(screen, { timeout: 30_000 }).toBe('You win!');
  await expect.poll(ready).toBe(true);
  await page.keyboard.up('w');
  expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toContain('loop');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await expect.poll(screen).toBeFalsy();
  // Shown for one second, which the usual pause between two looks can miss.
  await expect.poll(timer, { intervals: [100] }).toBe('0:01');
  expect(errors).toEqual([]);
});
