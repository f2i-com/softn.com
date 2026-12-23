import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { ContainerArchive } from '@softn/container/archive';
import { createAnimation, createGrove, createProject, createShader, makeNode, primitiveMesh, type GameControls } from '@softn/game';
import { butterflySource } from '../src/butterfly';
import { bundleGame, gameFiles, starterCode } from '../src/bundle';

describe('SoftN game export', () => {
  it('ships the same files used by Play and lets the host supply Three', async () => {
    const project = createGrove();
    const files = gameFiles(project);
    const bytes = bundleGame(project);
    const entries = unzipSync(bytes);
    expect(Object.keys(entries)).toEqual(Object.keys(files));
    for (const [name, source] of Object.entries(files)) {
      expect(strFromU8(entries[name])).toBe(source);
    }
    const archive = await ContainerArchive.open(bytes);
    expect(archive.manifest).toMatchObject({ name: project.name, mode: 'web', main: 'index.html' });
    expect(JSON.parse(archive.readText('manifest.json')!).engine).toBe(2);
    expect(JSON.parse(archive.readText('scene.json')!)).toEqual(project);
    expect(files['sdk.js']).toMatch(/from\s*"three"/);
    expect(files['sdk.js']).not.toContain('@softn/game";');
    expect(files['game.js']).toBe(starterCode);
    expect(files).not.toHaveProperty('permission.json');
  });

  it('keeps project names and scripts out of HTML and packages typed hooks and edited geometry', () => {
    const project = createProject('</title><script>throw 1</script>');
    project.nodes.push(makeNode('mesh', 'model', { mesh: primitiveMesh('cone') }));
    project.language = 'ts';
    project.code = 'export function update(game: any, dt: number) { game.speed += dt; }';
    const files = gameFiles(project);
    expect(files['main.js']).toContain('./game.ts');
    expect(files['game.ts']).toBe(project.code);
    expect(files['index.html']).not.toContain(project.name);
    expect(files['scene.json']).not.toContain(project.code);
    expect(JSON.parse(files['scene.json']).nodes).toEqual(project.nodes);
  });

  it('keeps the message and the display clear of the touch stick', () => {
    const page = (controls?: GameControls) => gameFiles({ ...createProject('Phone'), controls, hud: { items: [] } })['index.html'] as string;
    const css = page({ stick: true }), number = (text: string, pattern: RegExp) => Number(pattern.exec(text)![1]);
    const [bottom, height] = [/bottom:(\d+)px/, /height:(\d+)px/].map(part => number(/\.stick-base\{.*?\}/.exec(css)![0], part));
    expect(css).toMatch(/#message\{bottom:var\(--above-pad,120px\)/);
    // A phone held sideways has room for the message beside the stick.
    const raised = number(css, /@media\(max-width:640px\)\{body\{--above-pad:(\d+)px\}\}/);
    expect(raised).toBeGreaterThan(bottom + height + 8);
    // The message can take two lines under the items of the display.
    const items = [...css.matchAll(/\.hud\.touch \.hud-stack\[data-at.{0,2}bottom\]\{bottom:calc\(var\(--above-pad,\d+px\) \+ (\d+)px\)\}/g)];
    expect(items.map(([, room]) => Number(room) > 46)).toEqual([true, true]);
    expect(page({ look: 'drag' })).not.toContain('--above-pad:');
    expect(page()).not.toContain('--above-pad:');
  });

  it('keeps every finger on the picture for the game', () => {
    // Without this the browser takes a drag for scrolling and cancels it after one step.
    const page = gameFiles(createProject('Drag'))['index.html'] as string;
    expect(/ canvas\{([^}]*)\}/.exec(page)![1]).toMatch(/(^|;)touch-action:none(;|$)/);
  });

  it('refuses malformed inputs before generating paths', () => {
    expect(() => bundleGame({ ...createProject(), language: '../bad' as 'js' })).toThrow();
  });

  it('keeps the skin and texture in a separate local asset and ships the same gameplay data', async () => {
    const project = createProject();
    const model = { source: butterflySource(), size: [1, 1, 1] as [number, number, number],
      clips: [{ name: 'Flutter', duration: 2/3 }], bones: ['Thorax', 'Wing_R', 'Wing_L'] };
    project.nodes.push(makeNode('gltf', 'wing', { model, animation: createAnimation(model) }),
      makeNode('terrain', 'grass'), makeNode('box', 'tile', { shader: createShader('Toon'), body: { type: 'dynamic' } }));
    project.graph = { nodes: [{ id: 'a', x: 0, y: 0, kind: 'start', next: 'b' },
      { id: 'b', x: 200, y: 0, kind: 'animation', target: 'wing', clip: 'pause' }] };
    const archive = await ContainerArchive.open(bundleGame(project));
    const scene = JSON.parse(archive.readText('scene.json')!);
    expect(scene.nodes[0].model.source).toBe('');
    expect(model.source).not.toBe('');
    expect(new TextDecoder().decode(archive.readBytes('models/wing.gltf')!)).toBe(model.source);
    scene.nodes[0].model.source = model.source;
    expect(scene).toEqual(project);
    expect(archive.readText('sdk.js')!.includes('three/examples')).toBe(false);
    expect(archive.readText('sdk.js')).toContain('loadGLTF');
  });
});
