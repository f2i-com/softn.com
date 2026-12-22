import { it, expect } from 'vitest';
import { createGameBackend, createModifier, createProject, createShader, makeNode, maxTextureAssets, primitiveMesh } from '@softn/game';
import { gameFileChanges } from '../../shared/gameChanges';
import { bundleGame, embeddedLevel, playFiles } from '../src/bundle';
import { parseGameProject, projectFromBundle, projectFromFiles } from '../src/restore';
import { butterflySource } from '../src/butterfly';

function workingCopy(project = createProject()) {
  return new Map(Object.entries(playFiles(project)).map(([path, content]) => [path, { content }]));
}

function texturedProject() {
  const p = createProject('Texture slots');
  p.language = 'js';
  p.code = 'export function start() {}';
  p.streaming = { cellSize: 10, radius: 2 };
  const shader = createShader('Program');
  const rgba = btoa('abcd'.repeat(64 * 48)); // exactly 16 KiB encoded
  shader.program!.texture = { width: 64, height: 48, rgba };
  shader.program!.maps = [null, { width: 96, height: 32, rgba, linear: true },
    { width: 64, height: 49, rgba: btoa('wxyz'.repeat(64 * 49)), linear: false }];
  const other = createShader('Program');
  other.program!.texture = { width: 1, height: 1, rgba: '/////w==' };
  other.program!.maps = [shader.program!.maps[2]];
  p.nodes = [makeNode('box', 'panel', { shader }), makeNode('sphere', 'globe', { shader: other }),
    makeNode('box', 'roof')];
  return p;
}

it('packs distinct large image data once without changing editable samplers or empty slots', () => {
  const p = texturedProject();
  const original = JSON.stringify(p);
  const files = workingCopy(p);
  const nodes = JSON.parse(String(files.get('scene.json')!.content)).nodes;
  expect([...files.keys()].filter(path => path.startsWith('textures/'))).toEqual(['textures/0.rgba', 'textures/1.rgba']);
  expect(files.get('textures/0.rgba')!.content).toBe(p.nodes[0].shader!.program!.texture!.rgba);
  expect(nodes[0].shader.program.texture).toEqual({ width: 64, height: 48, rgba: '', archiveId: 0 });
  expect(nodes[0].shader.program.maps).toEqual([null,
    { width: 96, height: 32, linear: true, rgba: '', archiveId: 0 },
    { width: 64, height: 49, linear: false, rgba: '', archiveId: 1 }]);
  expect(nodes[1].shader.program.texture).toEqual({ width: 1, height: 1, rgba: '/////w==' });
  expect(nodes[1].shader.program.maps[0]).toEqual(nodes[0].shader.program.maps[2]);
  const bytes = bundleGame(p);
  expect(JSON.stringify(p)).toBe(original);
  files.set('textures/0.rgba', { content: new TextEncoder().encode(String(files.get('textures/0.rgba')!.content)) });
  expect(projectFromFiles(files)).toEqual(p);
  const restored = projectFromBundle(bytes);
  expect(restored).toEqual(p);
  expect(Buffer.compare(Buffer.from(bytes), Buffer.from(bundleGame(restored)))).toBe(0);
});

it('reads legacy projects with large inline maps', () => {
  const p = texturedProject();
  const output = playFiles(p, undefined, { packTextures: false });
  expect(Object.keys(output).some(path => path.startsWith('textures/'))).toBe(false);
  const files = new Map(Object.entries(output).map(([path, content]) => [path, { content }]));
  expect(projectFromFiles(files)).toEqual(p);
});

it('packs the first large texture added to a new project through Builder', () => {
  const before = texturedProject();
  for (const node of before.nodes) delete node.shader;
  const files = workingCopy(before);
  files.set('sdk.js', { content: new TextEncoder().encode(String(files.get('sdk.js')!.content)) });
  const after = texturedProject();
  const changes = gameFileChanges(files, before, after);
  expect(changes.filter(change => change.path.startsWith('textures/'))).toHaveLength(2);
  for (const { path, content } of changes) files.set(path, { content: content! });
  expect(projectFromFiles(files)).toEqual(after);
});

it.each([true, false])('keeps the existing texture layout on Builder edits (packed = %s)', packTextures => {
  const output = playFiles(texturedProject(), undefined, { packTextures });
  const files = new Map(Object.entries(output).map(([path, content]) => [path, { content }]));
  const before = projectFromFiles(files);
  const updated = { ...before, speed: before.speed + 1 };
  const scene = gameFileChanges(files, before, updated);
  expect(scene.map(change => change.path)).toEqual(['scene.json']);
  files.set('scene.json', { content: scene[0].content! });
  expect(projectFromFiles(files)).toEqual(updated);

  // Updating shared pixels alone should replace just their packed asset.
  const painted = projectFromFiles(files);
  const rgba = btoa('blue'.repeat(64 * 49));
  painted.nodes[0].shader!.program!.maps![2]!.rgba = rgba;
  painted.nodes[1].shader!.program!.maps![0]!.rgba = rgba;
  const edits = gameFileChanges(files, updated, painted);
  expect(edits.map(change => change.path)).toEqual([packTextures ? 'textures/1.rgba' : 'scene.json']);
  files.set(edits[0].path, { content: edits[0].content! });
  expect(projectFromFiles(files)).toEqual(painted);
});

it('rejects unsafe IDs, conflicting metadata, missing, incorrectly sized and corrupt texture data', () => {
  const files = workingCopy(texturedProject());
  const original = files.get('scene.json')!;
  for (const archiveId of [-1, .5, maxTextureAssets, null, '0', '../game', true]) {
    const scene = JSON.parse(String(original.content));
    scene.nodes[0].shader.program.maps[1].archiveId = archiveId;
    files.set('scene.json', { content: JSON.stringify(scene) });
    expect(() => projectFromFiles(files)).toThrow(/texture ID/);
  }
  const scene = JSON.parse(String(original.content));
  scene.nodes[0].shader.program.texture.rgba = files.get('textures/0.rgba')!.content;
  files.set('scene.json', { content: JSON.stringify(scene) });
  expect(() => projectFromFiles(files)).toThrow(/inline pixels/);
  files.set('scene.json', original);
  files.delete('textures/0.rgba');
  expect(() => projectFromFiles(files)).toThrow(/textures\/0\.rgba/);
  files.set('textures/0.rgba', { content: 'AA==' });
  expect(() => projectFromFiles(files)).toThrow(/textures\/0\.rgba/);
  files.set('textures/0.rgba', { content: '!'.repeat(16384) });
  expect(() => projectFromFiles(files)).toThrow(/sampler texture/);
});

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

it('rebuilds the navigation mesh of a reopened game from the surfaces it still has', () => {
  const p = createProject('Decks');
  p.nodes = [makeNode('box', 'deck', { scale: [6, 1, 6], navigation: { type: 'surface' } }),
    makeNode('fox', 'guide', { navigation: { type: 'agent' } })];
  const mesh = (project: typeof p) => JSON.parse(String(playFiles(project)['scene.json'])).navigation?.mesh;
  const without = (project: typeof p) => ({ ...project, nodes: project.nodes.filter(n => n.id !== 'deck') });
  expect(mesh(p).heights.length).toBeGreaterThan(0);
  const reopened = projectFromBundle(bundleGame(p));
  expect(mesh(reopened)).toEqual(mesh(p));
  expect(mesh(without(reopened))).toBeUndefined();
  // Projects saved from a reopened game by earlier releases carry the mesh too.
  const saved = parseGameProject(new TextEncoder().encode(JSON.stringify({ ...p, navigation: { cellSize: .5, mesh: mesh(p) } })));
  expect(saved.navigation).toEqual({ cellSize: .5 });
  expect(mesh(without(saved))).toBeUndefined();
  // A game without its walkable objects has nothing to bake from.
  const baked = { ...without(p), navigation: { mesh: mesh(p) } };
  expect(mesh(projectFromBundle(bundleGame(baked)))).toEqual(mesh(p));
});
