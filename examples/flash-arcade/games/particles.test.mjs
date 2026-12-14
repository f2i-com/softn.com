// Run with node --test particles.test.mjs and a local Flash Studio player.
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
  ? 'Build zipp-flash or set ZIPP_FLASH_WEB to test the player' : false;

test('Starweave animates on AVM2 and changes direction only while dragging', { skip }, async () => {
  const { initSync, ZippFlashEngine } = await import(pathToFileURL(player + '.js'));
  initSync({ module: await readFile(player + '_bg.wasm') });
  const swf = await readFile(path.join(here, 'as3_particles.swf'));
  // Compare drawings at the same tick so an idle animation cannot pass for input.
  function drawing(mode) {
    const game = new ZippFlashEngine();
    try {
      game.loadSwf(swf);
      const tick = count => { for (let i=0; i<count; i++) game.tickOnce(); };
      tick(12);
      const first = Buffer.from(game.renderBinary());
      const objects = JSON.parse(game.getStatsJson()).displayObjects;
      if (mode !== 'idle') game.onMouseDown(117, 272);
      tick(11);
      if (mode === 'drag') game.onMouseMove(449, 201);
      if (mode !== 'idle') game.onMouseUp(117, 272);
      if (mode === 'released') game.onMouseMove(449, 201);
      tick(40);
      const stats = JSON.parse(game.getStatsJson());
      assert.equal(stats.vmType, 'AVM2');
      assert.equal(stats.error, null);
      assert.equal(stats.displayObjects, objects);
      const last = Buffer.from(game.renderBinary());
      assert.ok(!last.equals(first));
      return last;
    } finally {
      game.free();
    }
  }
  const tapped = drawing('tap');
  assert.ok(!drawing('idle').equals(tapped));
  assert.ok(!drawing('drag').equals(tapped));
  assert.ok(drawing('released').equals(tapped));
});
