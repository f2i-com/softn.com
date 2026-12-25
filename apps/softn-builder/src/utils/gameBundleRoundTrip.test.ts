import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { ContainerArchive } from '@softn/container/archive';
import { bundleGame, createGameBackend, createProject, embeddedLevel, makeNode, projectFromBundle } from '../../../shared/gameStudio';
import { butterflySource } from '../../../softn-game/src/butterfly';
import { useFilesStore } from '../stores/filesStore';
import { buildProjectBundle } from './buildProjectBundle';
import { loadBundle } from './bundleLoader';
import { captureSession, commitProjectSnapshot, prepareProjectSnapshot, prepareSessionSnapshot, projectAssets } from './openProject';
import { joinStoredSession, SESSION_ASSETS_KEY, storeAssets } from './storedAssets';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

it('keeps linked Game Studio levels, models, backend and remote grants across a Builder session', async () => {
  const child = bundleGame(createProject('Garden'));
  const game = createProject('Trail');
  game.language = 'ts';
  game.backend = createGameBackend('ts');
  game.levels = [
    embeddedLevel('garden', child),
    { id: 'lake', name: 'Lake', url: 'https://levels.example.org/lake.softn', sha256: 'a'.repeat(64) },
  ];
  game.nodes.push(makeNode('gltf', 'wing', { model: {
    source: butterflySource(), size: [1, 1, 1], clips: [], bones: [],
  } }));
  const input = bundleGame(game);
  const opened = await loadBundle(input);
  expect(opened.warnings).toEqual([]);
  commitProjectSnapshot(prepareProjectSnapshot(opened));

  const files = useFilesStore.getState();
  const script = [...files.logicFiles.values()].find(file => file.path === 'game.ts')!;
  const code = script.content + '\nexport const points: number = 10;';
  files.updateLogicFile(script.id, code);
  const binary = Uint8Array.of(0, 128, 255, 0);
  files.addAssetFile('assets', 'palette.bin', 'application/octet-stream', binary);
  const edited = await buildProjectBundle();

  // Builder's autosave stores large assets separately from the rest of a session.
  const storage = new Map<string, string>();
  storeAssets({ setItem: (key, value) => storage.set(key, value) }, projectAssets());
  const session = JSON.stringify(captureSession('preview', { assets: 'apart' }));
  const joined = joinStoredSession(session, storage.get(SESSION_ASSETS_KEY) ?? null);
  // The picture, and the two large files Builder keeps beside the project.
  expect(joined.assets).toEqual({ total: 3, missing: 0 });
  commitProjectSnapshot(prepareSessionSnapshot(joined.raw));

  // A pinned remote level URL uses a SHA-256 of the ZIP itself.
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(2041, 6, 1));
    const restored = await buildProjectBundle();
    expect(digest(restored)).toBe(digest(edited));
    const archive = await ContainerArchive.open(restored);
    expect(archive.manifest.main).toBe('index.html');
    expect(archive.readBytes('assets/palette.bin')).toEqual(binary);
    expect(digest(archive.readBytes('levels/garden.softn')!)).toBe(digest(child));
    expect(JSON.parse(archive.readText('permission.json')!).permissions.net.allowed_hosts).toEqual(['levels.example.org']);
    expect(projectFromBundle(restored)).toEqual({ ...projectFromBundle(input), code, files: { 'assets/palette.bin': binary } });
  } finally {
    vi.useRealTimers();
  }
});
