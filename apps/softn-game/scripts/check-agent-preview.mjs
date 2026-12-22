import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { chromium } from '@playwright/test';
import { createGameBackend } from '@softn/game';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = fileURLToPath(new URL('../../../examples/game-studio/sinder/Sinder.game.json', import.meta.url));

test('Game Studio exports, reopens and replays Sinder in an isolated ZIPP worker without WebGL', async t => {
  const server = await createServer({ root, server: { port: 0, strictPort: false, host: '127.0.0.1' } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({
    // OffscreenCanvas in a worker may still use a software GL implementation
    // when only the page's WebGL flags are disabled.
    args: ['--disable-gpu', '--disable-3d-apis', '--disable-software-rasterizer', '--use-gl=disabled',
      '--disable-webgl', '--disable-webgl2', '--disable-features=WebGPU'],
  });
  t.after(() => browser.close());
  t.diagnostic('Chromium ' + browser.version());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const click = name => page.getByRole('button', { name, exact:true }).click();
  const open = async (file, name = 'Sinder on the Quay') => {
    await click('Project menu');
    const chooser = page.waitForEvent('filechooser');
    await click('Open project');
    await (await chooser).setFiles(file);
    await page.getByText(name, {exact:true}).first().waitFor();
  };
  async function save(button) {
    const pending = page.waitForEvent('download');
    if (button) await click(button);
    else {
      await click('Share');
      await page.getByRole('button', { name: /^Download \.softn/ }).click();
    }
    const download = await pending;
    return { name:download.suggestedFilename(), mimeType:'application/octet-stream', buffer:await readFile(await download.path()) };
  }
  await page.goto(server.resolvedUrls.local[0]);
  await open(project);
  const exported = await save();
  assert.match(exported.name, /\.softn$/);
  await click('Project menu');
  await click('New scene');
  await click('Empty');
  await open(exported);
  await page.getByTitle('Play game', {exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Graphics startup failed'}).waitFor();
  await page.getByTitle('Stop (Ctrl+Enter)', {exact:true}).click();
  await click('Project menu');
  await click('Agent simulation');
  const dialog = page.getByRole('dialog', {name:'Agent simulation'});
  const observation = async () => JSON.parse(await dialog.locator('pre').innerText());
  await click('Start isolated simulation');
  const initial = await observation();
  assert.equal(initial.tick, 0);
  assert.equal(initial.nearby.find(n=>n.id==='sinder').available, false);
  await click('Advance');
  await dialog.getByRole('button', {name:'Interact with sinder'}).waitFor();
  const moved = await observation();
  assert.equal(moved.tick, 60);
  assert.ok(Math.abs(moved.player.position[2]+1.975)<0.0001);
  await click('Interact with sinder');
  await dialog.getByText('meet_sinder', {exact:false}).first().waitFor();
  const completed = await observation();
  assert.deepEqual(completed.objectives, ['meet_sinder']);
  assert.equal(completed.events.length, 1);
  await click('Replay 2');
  await dialog.getByText('Replay matched all 2 commands.').waitFor();
  const replay = JSON.parse((await save('Save replay')).buffer);
  assert.equal(replay.seed, 42);
  assert.equal(replay.commands.length, 2);
  assert.equal(replay.commands[0].ticks, 60);
  assert.equal(replay.commands[1].target, 'sinder');
  assert.match(replay.commands[1].hash, /^[a-f0-9]{64}$/);
  await click('Reset to seed 42');
  await dialog.getByRole('button', {name:'Replay 0'}).waitFor();
  assert.equal((await observation()).tick, 0);
  await click('Stop simulation');
  assert.equal(await dialog.locator('pre').count(), 0);
  await click('Close dialog');

  let leaderboard;
  await t.test('the same export can run its TypeScript leaderboard in a fresh database on each reset', async () => {
    const game = JSON.parse(await readFile(project, 'utf8'));
    game.name = 'Quay scores';
    game.backend = createGameBackend('ts');
    game.code = `let counts;
      export async function start() {
        const before = await (await fetch('/api/scores')).json();
        const after = await (await fetch('/api/scores', {
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({name:'Guest',score:17}),
        })).json();
        counts = {before:before.scores.length, after:after.scores.length, score:after.scores[0].score};
      }
      export function publicState() { return counts; }`;
    await open({name:'Scores.game.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(game))}, game.name);
    leaderboard = await save();
    await click('Project menu');
    await click('New scene');
    await click('Empty');
    await open(leaderboard, game.name);
    await click('Project menu');
    await click('Agent simulation');
    await dialog.getByText(/fresh temporary database/).waitFor();
    await click('Start isolated simulation');
    const first = await observation();
    assert.deepEqual(first.publicState, {before:0, after:1, score:17});
    assert.equal(first.replayable, false);
    await click('Reset to seed 42');
    await dialog.getByRole('status').filter({hasText:'reset'}).waitFor();
    const reset = await observation();
    assert.ok(reset.runId > first.runId);
    assert.deepEqual(reset.publicState, first.publicState);
    await click('Stop simulation');
    await click('Close dialog');
  });

  async function transfer(level, withScores = false) {
    const home = JSON.parse(await readFile(project, 'utf8'));
    home.name = withScores ? 'Scored departure' : 'Departure';
    home.levels = [{ id:'quay', name:'Quay', bundle:level.buffer.toString('base64') }];
    home.code = "export function update(game) { if (game.runTick === 4) game.travel('quay'); }";
    if (withScores) {
      home.backend = createGameBackend('js');
      home.code += `
        export async function start() {
          await fetch('/api/scores', {
            method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({name:'Departure',score:2}),
          });
        }`;
    }
    await open({ name:'Departure.game.json', mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(home)) }, home.name);
    await click('Project menu');
    await click('Agent simulation');
    await click('Start isolated simulation');
    const departure = await observation();
    assert.equal(departure.scene, 'home');
    await click('Advance');
    await dialog.getByRole('status').filter({hasText:'4 ticks'}).waitFor();
    assert.equal((await observation()).status, 'loading');
    for (let i=0; i<25; i++) {
      await new Promise(resolve=>setTimeout(resolve, 350));
      await click('Observe');
      if ((await observation()).scene === 'quay') break;
    }
    const arrival = await observation();
    assert.equal(arrival.scene, 'quay');
    assert.equal(arrival.tick, 0);
    assert(arrival.runId > departure.runId);
    assert.equal(arrival.status, 'ready');
    await click('Reset to seed 42');
    await dialog.getByRole('status').filter({hasText:'reset'}).waitFor();
    assert.equal((await observation()).scene, 'home');
    assert((await observation()).runId > arrival.runId);
    await click('Stop simulation');
    await click('Close dialog');
    return arrival;
  }
  await t.test('embedded level transfer stops the batch and restarts at home on reset', async () => {
    await transfer(exported);
  });
  await t.test('an embedded level uses the root temporary database across a transfer', async () => {
    const arrival = await transfer(leaderboard, true);
    assert.deepEqual(arrival.publicState, {before:1, after:2, score:17});
  });
  assert.deepEqual(errors, []);
});
