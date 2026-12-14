/**
 * Optional integration test against the same ZIPP-Flash WASM player used by
 * Flash Studio. Run with node --test examples/flash-arcade/games/games.test.mjs.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = process.env.ZIPP_FLASH_WEB || path.resolve(here, '../../../../zipp-flash/web');
const player = path.join(web, 'pkg', 'zipp_flash_wasm');
const skip = !process.env.ZIPP_FLASH_WEB && !existsSync(player + '_bg.wasm')
  ? 'Build the adjacent zipp-flash checkout or set ZIPP_FLASH_WEB to run the player'
  : false;

for (const name of ['brick_breaker', 'starfield_shooter']) {
  test(name + ' plays by itself, responds to a click and allows a keyboard retry', { skip }, async () => {
    const { initSync, ZippFlashEngine } = await import(pathToFileURL(player + '.js'));
    initSync({ module: await readFile(player + '_bg.wasm') });
    const game = new ZippFlashEngine();
    function advance(frames) {
      for (let i=0; i<frames; i++) game.tickOnce();
      const stats = JSON.parse(game.getStatsJson());
      assert.equal(stats.vmType, 'AVM1');
      assert.equal(stats.error, null);
      // Look at visible text in the actual drawing commands. The debug tree
      // truncates large stages and includes offscreen banners.
      return Buffer.from(game.renderBinary());
    }
    try {
      game.loadSwf(await readFile(path.join(here, name + '.swf')));
      const start = advance(1);
      game.onMouseMove(130, 270);
      const preview = advance(125);
      assert.ok(preview.includes('DEMO'));
      assert.ok(start.includes('000000'));
      assert.ok(!preview.includes('000000'), 'The demonstration earns points');
      game.onMouseDown(134, 155);
      game.onMouseUp(134, 155);
      const playing = advance(2);
      assert.ok(playing.includes('000000'));
      assert.ok(!playing.includes('DEMO'));
      assert.ok(playing.includes('BEST'));
      assert.ok(advance(847).includes('GAME OVER'));
      game.onKeyDown(32, 0);
      const retry = advance(1);
      game.onKeyUp(32, 0);
      assert.ok(retry.includes('000000'));
      assert.ok(!retry.includes('GAME OVER'));
      assert.ok(!retry.includes('DEMO'));
    } finally {
      game.free();
    }
  });
}
