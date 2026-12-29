import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { openBriefFold } from '../helpers/agentStart';
import { keepShadowRoots, openBundle, textIn } from '../helpers/container';
import { connectScriptedModel } from '../helpers/scriptedModel';

test('Agent can edit, preview and export a Game Studio project for the Runtime', async ({ page }) => {
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await page.goto('/studio/');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await page.getByRole('textbox', { name: 'What do you want to make?', exact: true }).fill('A fox collects three coins.');
  await page.getByRole('radio', { name: 'Game', exact: true }).check({ force: true });
  await click('More choices');
  await openBriefFold(page);
  await page.locator('#brief-app-name').fill('Amber Run');
  await page.getByRole('button', { name: /^In a database/ }).click();
  await page.getByRole('radiogroup', { name: 'API written in', exact: true }).getByRole('radio', { name: 'TypeScript', exact: true }).check({ force: true });
  // With no AI connected, the starting scene is there to play and edit.
  await click('Open the scene');
  await expect.poll(() => textIn(page, '#score'), { timeout: 30000 }).toContain('0 / 3');

  // Move all pickups to the player on start for a deterministic win.
  await click('Open Game Studio');
  const editor = page.frameLocator('[title="Game Studio editor"]');
  const script = editor.getByLabel('Game script', { exact: true });
  const openScript = () => editor.getByRole('button', { name: 'Script', exact: true }).click();
  await openScript();
  const code = (await script.inputValue()).replace('game.speed = game.project.speed;',
    'for (const item of game.pickups) game.objects.get(item.id).position.copy(game.player.position);');
  await script.fill(code);
  await click('Apply changes');
  const won = () => expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toContain('Best score 3');
  await won();

  // Reopen from Agent's files. The standalone Game Studio draft is untouched.
  await click('Open Game Studio');
  await openScript();
  await expect(script).toHaveValue(code);
  await click('Close');
  expect(await page.evaluate(() => localStorage.getItem('softn.game.project.v1'))).toBeNull();
  const download = page.waitForEvent('download');
  await click('Download .softn');
  const bytes = await readFile(await (await download).path());
  await openBundle(page, 'Amber Run.softn', bytes);
  await won();
});

test('the home page’s game brief lets Agent playtest a game and run it in the Runtime', async ({ page, context }) => {
  test.setTimeout(120000);
  await keepShadowRoots(context);
  // Only the model is scripted. Agent still builds the starter, edits it via
  // its actual tools and runs two independent copies under ZIPP. What it says
  // fills the chat beyond one screen, just as a live run does.
  const results = await connectScriptedModel(page, [
    ['inspect_game', {}, 'I’ll check the camera direction and starting positions of the fox and coins.'],
    ['edit_game', {
      camera: { position: [0, 11, 16], target: [0, 0, 0], fov: 38 },
      speed: 6,
      nodes: [
        ...[1, 2, 3].map(i => ({ id: 'coin' + i, position: [0, 0.75, 1.6 - i * 1.3] })),
        { id: 'gem', name: 'Trail gem', kind: 'coin', role: 'pickup', position: [0, 0.75, -3.6] },
      ],
    }, 'I’ll line the coins up along the trail and add the fourth pickup.'],
    ['inspect_preview', { holdKey: 'w', holdMs: 3500 }, 'I’ll hold W in a fresh preview and check that the fox collects all four.'],
    ['finish', { summary: 'Built the trail.', preparePlayer: true }, 'The fox reached all four coins. I’ll prepare the game for the player.'],
  ]);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
  await page.goto('/#games');
  await page.getByRole('link', { name: 'Start a new game', exact: true }).click();
  await page.locator('#brief-description').fill('Move forward to collect four coins. Save the best score.');
  await openBriefFold(page);
  await page.locator('#brief-app-name').fill('Fox Trail');
  await page.getByRole('button', { name: /^In a database/ }).click();
  await page.getByRole('radiogroup', { name: 'API written in', exact: true }).getByRole('radio', { name: 'TypeScript', exact: true }).check({ force: true });
  await click('Build it');
  await expect(page.locator('.st-run').last()).toHaveAttribute('data-state', 'finished', { timeout: 60000 });
  expect(results.join('\n')).toContain('initialMovementXZ');
  const play = page.getByRole('link', { name: 'Play in Runtime' });
  await expect(play).toBeInViewport({ ratio: 1 });
  expect(results.join('\n')).toMatch(/Before: .*0 \/ 4.*\nAfter: .*4 \/ 4/);
  await click('Open Game Studio');
  const editor = page.frameLocator('[title="Game Studio editor"]');
  await expect(editor.getByRole('button', { name: /Trail gem/ }).first()).toBeVisible();
  await click('Close');
  await expect(play).toBeVisible();
  const opening = context.waitForEvent('page');
  await play.click();
  const player = await opening;
  await expect(play).toHaveCount(0);
  await expect(player).toHaveURL(/\/web\//);
  await expect.poll(() => textIn(player, '#score'), { timeout: 30000 }).toContain('0 / 4');
  await player.keyboard.down('w');
  try {
    await expect.poll(() => textIn(player, '#message'), { timeout: 15000 }).toContain('Best score 4');
  } finally {
    await player.keyboard.up('w');
  }
});

/** The scene that Agent left, read from the editor it opens in. */
const opened = async (page: Page) => {
  await page.getByRole('button', { name: 'Open Game Studio', exact: true }).first().click();
  const editor = page.frameLocator('[title="Game Studio editor"]');
  await expect(editor.locator('.tree-list .row').first()).toBeVisible();
  return editor;
};

test('Agent draws, builds and plays a 2D level with its own tools', async ({ page }) => {
  test.setTimeout(120000);
  await keepShadowRoots(page);
  const results = await connectScriptedModel(page, [
    ['inspect_game', {}],
    ['edit_sprites', { sheets: { slime: 'slime', gem: { width: 6, height: 5, palette: { a: '#5ad1ff', b: '#d8f6ff' },
      frames: [['..aa..', '.abba.', 'aabbaa', '.abba.', '..aa..']] } } }],
    ['build_level', { rows: [
      '................',
      '...........---..',
      '.P..o..o....F...',
      '################',
    ] }],
    ['inspect_preview', { holdKey: 'd', holdMs: 3000 }],
    ['finish', { summary: 'Built the level.', preparePlayer: true }],
  ]);
  await page.getByRole('textbox', { name: 'What do you want to make?', exact: true }).fill('A 2D platformer. Run right, collect two coins and reach the flag.');
  await page.getByRole('radio', { name: 'Game', exact: true }).check({ force: true });
  await page.getByRole('button', { name: 'Build it', exact: true }).first().click();
  await expect(page.locator('.st-run').last()).toHaveAttribute('data-state', 'finished', { timeout: 60000 });
  expect(results.join('\n')).toContain('A level of 16 columns and 4 rows with 1 Player, 2 Coin, 1 Goal.');
  // It ran over both coins to the flag, in a real preview.
  expect(results.join('\n')).toMatch(/Before: .*0 \/ 2.*\nAfter: .*2 \/ 2 · You made it!/);
  const editor = await opened(page);
  await expect(editor.getByRole('button', { name: /^Level/ }).first()).toBeVisible();
});

test('Agent upgrades the picture of a finished game and it still plays', async ({ page }) => {
  test.setTimeout(150000);
  await keepShadowRoots(page);
  const results = await connectScriptedModel(page, [
    ['inspect_game', {}],
    ['upgrade_graphics', { style: 'realistic', time: 'golden' }],
    ['model_object', { objects: [
      { id: 'well', name: 'Well', surface: 'stone', parts: [{ shape: 'cylinder', size: [2, 1, 2], position: [0, 0.5, 0] },
        { shape: 'cylinder', size: [1.5, 2, 1.5], position: [0, 1, 0], operation: 'subtract' }] },
      { id: 'roof', name: 'Well roof', surface: 'shingles', parts: [{ shape: 'cone', size: [2.6, 0.9, 2.6], position: [0, 2.6, 0], sides: 4 }] },
    ], at: [3, 0, -3] }],
    // One step on the way that W goes from where the fox stands. A computer without a graphics chip draws
    // this picture about once a second, and a game goes on by no more than a tenth of a second for each.
    ['edit_game', { nodes: [{ id: 'coin1', position: [-0.447, 0.75, 0.762] }] }],
    ['inspect_preview', { holdKey: 'w', holdMs: 5000 }],
    ['finish', { summary: 'Upgraded the picture.', preparePlayer: true }],
  ]);
  await page.getByRole('textbox', { name: 'What do you want to make?', exact: true }).fill('A fox collects three coins.');
  await page.getByRole('radio', { name: 'Game', exact: true }).check({ force: true });
  await page.getByRole('button', { name: 'Build it', exact: true }).first().click();
  await expect(page.locator('.st-run').last()).toHaveAttribute('data-state', 'finished', { timeout: 90000 });
  expect(results.join('\n')).toContain('Rules, controls, physics and scripts are as they were.');
  expect(results.join('\n')).toContain('Built well');
  expect(results.join('\n')).toMatch(/Before: .*0 \/ 3.*\nAfter: .*[1-3] \/ 3/);
  const editor = await opened(page);
  await expect(editor.getByRole('button', { name: /^Well/ }).first()).toBeVisible();
});
