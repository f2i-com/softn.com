import { it, expect } from 'vitest';
import { createGameBackend, createModifier, createProject, makeNode, primitiveMesh } from '@softn/game';
import { gameFileChanges } from '../../shared/gameChanges';
import { bundleGame, embeddedLevel, playFiles } from '../src/bundle';
import { parseGameProject, projectFromBundle, projectFromFiles } from '../src/restore';
import { butterflySource } from '../src/butterfly';

function workingCopy(project = createProject()) {
  return new Map(Object.entries(playFiles(project)).map(([path, content]) => [path, { content }]));
}

it('restores streamed objects, modifiers, shared models, typed code, XDB and embedded levels', () => {
  const p = createProject();
  p.backend = createGameBackend('ts');
  p.code = 'export function start() {}';
  p.language = 'ts';
  p.levels = [embeddedLevel('next', bundleGame(createProject('Next')))];
  p.levelMenu = true;
  p.streaming = { cellSize: 10, radius: 2 };
  const mesh = primitiveMesh('cone');
  const model = { source: butterflySource(), size: [1,1,1] as [number, number, number], clips: [], bones: [] };
  p.nodes = [
    makeNode('mesh', 'tower', { mesh, modifiers: { control: mesh, items: [createModifier('smooth')] } }),
    makeNode('gltf', 'wing', { model, position: [21, 0, 0] }),
    makeNode('box', 'hero', { role: 'player' }),
    makeNode('gltf', 'second', { model }),
  ];
  const bytes = bundleGame(p);
  expect(projectFromBundle(bytes)).toEqual(p);
  expect(projectFromFiles(workingCopy(p))).toEqual(p);
  expect(Buffer.compare(Buffer.from(bytes), Buffer.from(bundleGame(projectFromBundle(bytes))))).toBe(0);
});

it('refuses corrupt game data and never reads scripts, models or levels via untrusted paths', () => {
  expect(() => parseGameProject(new Uint8Array([255]))).toThrow(/JSON/);
  const files = workingCopy();
  const scene = { ...createProject(), nodes: [makeNode('gltf', 'model')] };
  files.set('scene.json', { content: JSON.stringify({ ...scene, nodes: [{ ...scene.nodes[0], model: { archiveId: '../backend/index' } }] }) });
  expect(() => projectFromFiles(files)).toThrow(/model ID/);
  files.set('scene.json', { content: JSON.stringify({ ...scene, backend: createGameBackend() }) });
  expect(() => projectFromFiles(files)).toThrow(/separate/);
  files.set('scene.json', { content: JSON.stringify(createProject()) });
  files.set('studio-levels.json', { content: JSON.stringify({ version: 1, levels: [{ id: '../escape' }] }) });
  expect(() => projectFromFiles(files)).toThrow(/level ID/);
});

it('changes only generated outputs affected by an edit and protects unrelated Studio code', () => {
  const files = workingCopy();
  files.set('index.html', { content: '<main>Custom</main>' });
  files.set('main.js', { content: 'custom()' });
  const manifest = JSON.parse(String(files.get('manifest.json')!.content));
  files.set('manifest.json', { content: JSON.stringify({ ...manifest, description: 'Keep me', version: '3.2.1' }) });
  const p = projectFromFiles(files);
  expect(gameFileChanges(files, p, p)).toEqual([]);
  const edits = gameFileChanges(files, p, { ...p, speed: 9, backend: createGameBackend() });
  expect(edits.map(e => e.path).sort()).toEqual(['backend/index.js', 'backend/schema.sql', 'manifest.json', 'scene.json']);
  expect(JSON.parse(String(edits.find(e => e.path === 'manifest.json')!.content))).toMatchObject({
    description: 'Keep me', version: '3.2.1', backend: { runtime: 'javascript' },
  });
  expect(() => gameFileChanges(files, p, { ...p, language: 'ts' })).toThrow(/custom file main.js/);
});

it('keeps other permissions and refuses to override a custom network policy or existing database', () => {
  const files = workingCopy();
  const before = projectFromFiles(files);
  const after = { ...before, levels: [{ id: 'ridge', name: 'Ridge', url: 'https://levels.example/ridge.softn', sha256: 'a'.repeat(64) }] };
  files.set('permission.json', { content: JSON.stringify({ permissions: { camera: { enabled: false } } }) });
  const change = gameFileChanges(files, before, after).find(c => c.path === 'permission.json')!;
  expect(JSON.parse(String(change.content)).permissions).toEqual({
    camera: { enabled: false }, net: { enabled: true, allowed_hosts: ['levels.example'] },
  });
  files.set('permission.json', { content: JSON.stringify({ permissions: { net: { enabled: false } } }) });
  expect(() => gameFileChanges(files, before, after)).toThrow(/network policy/);
  files.set('game.db', { content: new Uint8Array() });
  expect(() => gameFileChanges(files, before, { ...before, backend: createGameBackend() })).toThrow(/database/);
});
