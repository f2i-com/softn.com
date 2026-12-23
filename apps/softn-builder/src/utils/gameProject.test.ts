import { strToU8, zipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import { openBundleArchive } from '@softn/bundle-format';
import { bundleGame, createGameBackend, createProject, embeddedLevel, makeNode, projectFromBundle } from '../../../shared/gameStudio';
import { useFilesStore } from '../stores/filesStore';
import { buildProjectBundle } from './buildProjectBundle';
import { loadBundle } from './bundleLoader';
import { newGameSnapshot, prepareGameEdit } from './gameProject';
import { commitProjectSnapshot, prepareProjectSnapshot } from './openProject';

async function reopen(bytes: Uint8Array) {
  commitProjectSnapshot(prepareProjectSnapshot(await loadBundle(bytes)));
  return prepareGameEdit(commitProjectSnapshot);
}

function editScript(path: string, code: string) {
  const store = useFilesStore.getState();
  const file = [...store.logicFiles.values()].find(f => f.path === path)!;
  store.updateLogicFile(file.id, code);
}

it.each([['blank', 'js'], ['grove', 'ts'], ['platformer-2d', 'js'], ['blank-2d', 'ts']] as const)('opens a %s game in Builder and leaves a no-op apply untouched', async (template, language) => {
  commitProjectSnapshot(newGameSnapshot('Forest', template, language));
  const commit = vi.fn();
  const { project, apply } = await prepareGameEdit(commit);
  expect(project).toMatchObject({ name: 'Forest', language });
  expect(project.nodes.some(node => node.role === 'player')).toBe(!template.startsWith('blank'));
  expect(!!project.flat).toBe(template.endsWith('2d'));
  await apply(project);
  expect(commit).not.toHaveBeenCalled();
});

it('applies scene and backend edits to a reopened .softn while retaining Builder code, metadata and attachments', async () => {
  commitProjectSnapshot(newGameSnapshot('Trail', 'blank', 'ts'));
  const entries = openBundleArchive(await buildProjectBundle()).readAll();
  const binary = Uint8Array.of(0, 255, 128);
  const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')));
  entries.set('manifest.json', strToU8(JSON.stringify({ ...manifest, version: '3.2.1', description: 'Field guide' })));
  entries.set('guide/map.bin', binary);
  entries.set('guide/notes.txt', strToU8('Take the north path'));
  commitProjectSnapshot(prepareProjectSnapshot(await loadBundle(zipSync(Object.fromEntries(entries)))));
  const code = 'export function start(game: any) { game.stats.food = 3; }';
  editScript('game.ts', code);
  const session = await prepareGameEdit(commitProjectSnapshot);
  expect(session.project.code).toBe(code);
  const next = { ...session.project, name: 'Camp', sun: 3, backend: createGameBackend('ts') };
  await session.apply(next);
  const saved = await buildProjectBundle();
  const archive = openBundleArchive(saved);
  const text = (path: string) => new TextDecoder().decode(archive.read(path));
  expect(JSON.parse(text('manifest.json'))).toMatchObject({ name: 'Camp', version: '3.2.1', description: 'Field guide' });
  expect(archive.read('guide/map.bin')).toEqual(binary);
  expect(text('guide/notes.txt')).toBe('Take the north path');
  expect(projectFromBundle(saved)).toEqual(next);
  expect((await reopen(saved)).project).toEqual(next);
});

it('moves streamed scenery, replaces levels and removes the last link without dropping unrelated permissions', async () => {
  const entries = openBundleArchive(bundleGame(createProject('Trail'))).readAll();
  const camera = { enabled: false };
  entries.set('permission.json', strToU8(JSON.stringify({ permissions: { camera } })));
  const start = await reopen(zipSync(Object.fromEntries(entries)));
  const ridge = bundleGame(createProject('Ridge'));
  const remote = { id: 'lake', name: 'Lake', url: 'https://first.example.org/lake.softn', sha256: 'a'.repeat(64) };
  const tree = makeNode('box', 'tree', { role: 'scenery', position: [21, 0, 0] });
  await start.apply({
    ...start.project, nodes: [tree], streaming: { cellSize: 10, radius: 2 },
    levels: [embeddedLevel('ridge', ridge), remote],
  });
  const saved = await buildProjectBundle();
  const first = openBundleArchive(saved);
  expect(first.has('world/2_0.json')).toBe(true);
  expect(first.has('levels/ridge.softn')).toBe(true);
  expect(first.has('level-game.js')).toBe(true);
  expect(first.has('level-game.ts')).toBe(true);

  const session = await reopen(saved);
  expect(session.project.nodes).toEqual([tree]);
  const next = { ...remote, url: 'https://next.example.org/lake.softn' };
  await session.apply({
    ...session.project, nodes: [makeNode('box', 'tree', { role: 'scenery', position: [-11, 0, 0] })],
    levels: [next],
  });
  const changed = await buildProjectBundle();
  const second = openBundleArchive(changed);
  expect(second.has('world/2_0.json')).toBe(false);
  expect(second.has('world/-2_0.json')).toBe(true);
  expect(second.has('levels/ridge.softn')).toBe(false);
  const permissions = (zip: typeof second) => JSON.parse(new TextDecoder().decode(zip.read('permission.json'))).permissions;
  expect(permissions(second)).toEqual({ camera, net: { enabled: true, allowed_hosts: ['next.example.org'] } });

  const last = await reopen(changed);
  expect(last.project.levels).toEqual([next]);
  await last.apply({ ...last.project, levels: [], streaming: undefined });
  const final = await buildProjectBundle();
  const standalone = openBundleArchive(final);
  for (const path of ['level-game.js', 'level-game.ts', 'studio-levels.json', 'world/-2_0.json']) {
    expect(standalone.has(path), path).toBe(false);
  }
  expect(permissions(standalone)).toEqual({ camera });
  expect(projectFromBundle(final).nodes).toEqual(last.project.nodes);
});

it('protects a custom launcher from a language change without partially applying edits', async () => {
  commitProjectSnapshot(newGameSnapshot('Garden', 'blank', 'js'));
  editScript('main.js', 'custom()');
  const commit = vi.fn();
  const session = await prepareGameEdit(commit);
  await expect(async () => session.apply({ ...session.project, language: 'ts', speed: 8 })).rejects.toThrow(/custom file main.js/);
  expect(commit).not.toHaveBeenCalled();
});

it.each(['during export', 'while editing', 'after opening another game'])('rejects a session overtaken %s', async when => {
  commitProjectSnapshot(newGameSnapshot('Garden', 'blank', 'js'));
  const commit = vi.fn();
  const pending = prepareGameEdit(commit);
  if (when === 'during export') editScript('game.js', 'const points = 1;');
  const session = await pending;
  if (when === 'while editing') editScript('game.js', 'const points = 2;');
  if (when === 'after opening another game') commitProjectSnapshot(newGameSnapshot('Camp', 'blank', 'js'));
  await expect(async () => session.apply({ ...session.project, name: 'Stale' })).rejects.toThrow(/changed in Builder/);
  expect(commit).not.toHaveBeenCalled();
});
