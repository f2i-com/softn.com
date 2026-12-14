import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { keepShadowRoots, openBundle, textIn } from '../helpers/container';

test('Agent can edit, preview and export a Game Studio project for the universal player', async ({ page }) => {
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await page.goto('/studio/');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Explore examples without AI');
  await click('Start a new app');
  await page.locator('#brief-app-name').fill('Amber Run');
  await page.locator('#brief-description').fill('A fox collects three coins.');
  await page.getByRole('button', { name: /^Game Studio/ }).click();
  await page.getByRole('button', { name: /^TS API/ }).click();
  await click('Generate');
  await click('Approve blueprint');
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
  await click('Export bundle');
  const bytes = await readFile(await (await download).path());
  await openBundle(page, 'Amber Run.softn', bytes);
  await won();
});

test('the landing game brief lets Agent playtest and run a game in the universal player', async ({ page, context }) => {
  test.setTimeout(120000);
  await keepShadowRoots(context);
  // Only the model is scripted. Agent still builds the starter, edits it via
  // its actual tools and runs two independent copies under ZIPP.
  const endpoint = 'http://127.0.0.1:18001';
  const model = 'game-test';
  const calls = [
    ['inspect_game', {}],
    ['edit_game', {
      camera: { position: [0, 11, 16], target: [0, 0, 0], fov: 38 },
      speed: 6,
      nodes: [
        ...[1, 2, 3].map(i => ({ id: 'coin' + i, position: [0, 0.75, 1.6 - i * 1.3] })),
        { id: 'gem', name: 'Trail gem', kind: 'coin', role: 'pickup', position: [0, 0.75, -3.6] },
      ],
    }],
    ['inspect_preview', { holdKey: 'w', holdMs: 3500 }],
    ['finish', { summary: 'Built the trail.', preparePlayer: true }],
  ] as const;
  let turn = 0;
  const results: string[] = [];
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (request.url().endsWith('/models')) return route.fulfill({ headers, json: { data: [{ id: model }] } });
    const body = request.postDataJSON();
    const latest = body.messages.at(-1);
    if (latest.role === 'tool') results.push(latest.content);
    const call = calls[turn++];
    if (!call) return route.fulfill({ status: 400, headers, json: { error: 'Unexpected extra model turn' } });
    const tool = { index: 0, id: 'call_' + turn, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } };
    const chunks = [
      // Fill the chat beyond one screen, just as a live run does.
      { index: 0, delta: { role: 'assistant', content: [
        'I’ll check the camera direction and starting positions of the fox and coins.',
        'I’ll line the coins up along the trail and add the fourth pickup.',
        'I’ll hold W in a fresh preview and check that the fox collects all four.',
        'The fox reached all four coins. I’ll prepare the game for the player.',
      ][turn - 1] }, finish_reason: null },
      { index: 0, delta: { tool_calls: [tool] }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: 'tool_calls' },
    ];
    await route.fulfill({ headers, contentType: 'text/event-stream',
      body: chunks.map(choice => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n').join('') + 'data: [DONE]\n\n' });
  });

  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
  await page.goto('/studio/');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  await page.getByText('Local model', { exact: true }).first().click();
  await page.getByText('LM Studio', { exact: true }).first().click();
  await page.getByLabel('Server address', { exact: true }).fill(endpoint);
  await click('Connect');
  await page.getByText(model, { exact: true }).first().click();
  await click('Save and use');
  await expect(page.getByRole('button', { name: 'Start a new game' })).toBeVisible();
  await page.goto('/#games');
  await page.getByRole('link', { name: 'Create a game with AI' }).click();
  await page.locator('#brief-app-name').fill('Fox Trail');
  await page.locator('#brief-description').fill('Move forward to collect four coins. Save the best score. Run it in the universal player.');
  await page.getByRole('button', { name: /^TS API/ }).click();
  await click('Generate');
  await click('Approve and build');
  await expect(page.locator('.st-run').last()).toHaveAttribute('data-state', 'finished', { timeout: 60000 });
  expect(results.join('\n')).toContain('initialMovementXZ');
  const play = page.getByRole('link', { name: 'Play in universal player' });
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
