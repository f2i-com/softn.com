// @ts-expect-error jsdom comes without types.
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Game, type GameHooks } from '@softn/game';
import type * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import * as rally from '../../../examples/game-studio/dune-rally/tools/assets.mjs';
import * as rallyProject from '../../../examples/game-studio/dune-rally/tools/project.mjs';
import * as snow from '../../../examples/game-studio/snowcap-sprint/tools/assets.mjs';
import * as snowProject from '../../../examples/game-studio/snowcap-sprint/tools/project.mjs';
import { gameFiles } from '../src/bundle';

// The player's three.js has this function. What it returns is empty for the script.
vi.mock('three', async original => {
  const three = await original<typeof THREE>();
  return { ...three, loadGLTF: () => new three.Group() };
});
// The bundler's own files load only without a page, so the page comes later.
let dom: { window: Window & typeof globalThis };
beforeEach(() => {
  dom = new JSDOM('', { url: 'https://example.test/' });
  for (const name of ['window', 'document', 'localStorage'] as const) vi.stubGlobal(name, dom.window[name]);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); dom.window.close(); });

// In a packed game the player draws the models. The script finds an empty object where the editor has
// a whole tree, and reads the archive for what it draws many times itself.
it.each([
  ['snowcap-sprint/Snowcap-Sprint', 4000, 'snowcap', (code: string) => snowProject.author(snow.assets(), code)],
  ['dune-rally/Dune-Rally', 1000, 'rally', (code: string) => rallyProject.author(rally.assets(), code)],
] as const)('%s draws its scenery when it is packed', async (name, many, page, author) => {
  const code = readFileSync(new URL(`../../../examples/game-studio/${name}.js`, import.meta.url), 'utf8');
  const files = gameFiles(author(code), undefined, { packTextures: false }) as Record<string, string | Uint8Array>, scene = JSON.parse(String(files['scene.json']));
  expect(scene.nodes.filter((node: any) => node.model?.source)).toEqual([]);
  const asked: string[] = [], failed = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    const file = files[url.replace('./', '')];
    return new Response(file as string | undefined, { status: file === undefined ? 404 : 200 });
  });
  // The script asks for three.js by its name, which a module without an address cannot do.
  const three = pathToFileURL(createRequire(import.meta.url).resolve('three').replace('three.cjs', 'three.module.js')).href;
  const hooks = await import(/* @vite-ignore */ 'data:text/javascript;charset=utf-8,' + encodeURIComponent(String(files['game.js'])).replaceAll('from%22three%22', 'from' + encodeURIComponent(JSON.stringify(three)))) as GameHooks;
  const game = new Game(scene, hooks);
  game.restart();
  for (let i = 0; i < 40; i++) {
    game.step(1 / 60);
    await new Promise(done => setTimeout(done));
  }
  expect(document.getElementById(page)).toBeTruthy();
  let drawn = 0;
  game.scene.traverse(object => {
    const part = object as THREE.InstancedMesh;
    if (part.isInstancedMesh && part.geometry.attributes.position.count > 8) drawn += part.count;
  });
  expect(asked.length).toBeGreaterThan(4);
  expect(failed.mock.calls).toEqual([]);
  expect(drawn).toBeGreaterThan(many);
  game.dispose();
}, 40_000);
