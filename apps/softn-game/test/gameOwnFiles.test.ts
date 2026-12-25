import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { ContainerArchive } from '@softn/container/archive';
import { createProject, Game, makeNode, settingValues, validateProject, type GameProject } from '@softn/game';
import { gameFileChanges } from '../../shared/gameChanges';
import { bundleGame, playFiles } from '../src/bundle';
import { isOwnPage, preloadOf } from '../src/gamePage';
import { projectFile } from '../src/projectFile';
import { parseGameProject, projectFromBundle, projectFromFiles } from '../src/restore';
import { locateError } from '../src/scriptErrors';
import { starters } from '../src/starters';

const land = Uint8Array.from({ length: 300 }, (_, i) => i % 256);
/** A game as one is built outside the Studio: rules of its own, a landscape in its own format, sounds and a page. */
function game(): GameProject {
  return { ...createProject('Isles'), nodes: [makeNode('box', 'crate')], code: "import { wind } from './scripts/weather.js';\nexport function start(game) { game.speed = wind; }",
    files: { 'rules.js': 'globalThis.rules = { lives: 3 };\n', 'scripts/weather.js': 'export const wind = 4;\n', 'land/0.bin': land, 'sounds/gull.mp3': land, 'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' },
    preload: ['rules.js'], manifest: { version: '1.4.0', description: 'Rescue on the isles.', author: 'Somebody', icon: 'icon.svg' },
    settings: [{ id: 'wind', name: 'Wind', value: 4, min: 0, max: 10 }, { id: 'night', value: false }] };
}

describe('the files a game brings along', () => {
  it('are all there after opening and exporting it again', async () => {
    const first = bundleGame(game()), project = projectFromBundle(first);
    expect(project.files).toEqual(game().files);
    expect(project).toMatchObject({ preload: ['rules.js'], manifest: game().manifest, settings: game().settings });
    expect(bundleGame(project)).toEqual(first);
    const archive = await ContainerArchive.open(first);
    expect(archive.readText('main.js')).toMatch(/^import '\.\/rules\.js';\nimport \{ play \}/);
    expect(JSON.parse(archive.readText('manifest.json')!)).toMatchObject({ name: 'Isles', version: '1.4.0', author: 'Somebody', engine: 2 });
  });

  it('are what Play starts with, but not part of the scene', () => {
    const files = playFiles(game());
    expect(files['land/0.bin']).toBe(land);
    expect(files['rules.js']).toContain('lives');
    const scene = JSON.parse(String(files['scene.json']));
    expect(scene).not.toHaveProperty('files');
    expect(scene).not.toHaveProperty('preload');
    expect(scene).not.toHaveProperty('manifest');
  });

  it('keep a page, a launcher and permissions that somebody wrote', () => {
    const entries = unzipSync(bundleGame(game()));
    const page = strFromU8(entries['index.html']), launcher = strFromU8(entries['main.js']);
    expect(isOwnPage(page)).toBe(false);
    expect(preloadOf(launcher)).toEqual(['rules.js']);
    const own = page.replace('</body>', '<div id="menu"></div></body>'), policy = '{"permissions":{"files":{"enabled":true}}}';
    const project = projectFromBundle(zipSync({ ...entries, 'index.html': strToU8(own), 'main.js': strToU8('import "./rules.js";\nstartItMyself();'), 'permission.json': strToU8(policy) }));
    expect(project.files).toMatchObject({ 'index.html': own, 'main.js': 'import "./rules.js";\nstartItMyself();', 'permission.json': policy });
    expect(project.preload).toBeUndefined();
    const again = unzipSync(bundleGame(project));
    expect(strFromU8(again['index.html'])).toBe(own);
    expect(strFromU8(again['permission.json'])).toBe(policy);
    // Its styles make a page somebody's own as well.
    expect(isOwnPage(page.replace('</style>', '.menu{color:red}</style>'))).toBe(true);
    expect(isOwnPage(page.replace('</head>', '<link rel="stylesheet" href="softn:ui.css"></head>'))).toBe(true);
    expect(isOwnPage(page.replace('<script type', '<script src="valley.js"></script><script type'))).toBe(true);
    // A page with a display and touch sticks is still the Studio's.
    for (const starter of starters) expect(isOwnPage(String(playFiles(validateProject(starter.create()))['index.html'])), starter.name).toBe(false);
    // A plain game has none of this.
    expect(projectFromBundle(bundleGame(createProject('Plain')))).not.toMatchObject({ files: expect.anything() });
  });

  it('include a backend the Studio did not make', () => {
    const backend = { runtime: 'javascript', mode: 'api', entry: 'backend/index.js', root: 'backend', routes: ['/api/'] }, databases = [{ name: 'app', engine: 'sqlite', file: 'app.db', seedSql: 'backend/schema.sql' }];
    const entries = unzipSync(bundleGame(createProject('Valley')));
    const manifest = { ...JSON.parse(strFromU8(entries['manifest.json'])), name: 'com-valley', backend, databases };
    const project = projectFromBundle(zipSync({ ...entries, 'manifest.json': strToU8(JSON.stringify(manifest)), 'backend/index.js': strToU8('export default {};'), 'backend/schema.sql': strToU8('CREATE TABLE a (b);') }));
    expect(project.backend).toBeUndefined();
    expect(project.files).toEqual({ 'backend/index.js': 'export default {};', 'backend/schema.sql': 'CREATE TABLE a (b);' });
    expect(JSON.parse(strFromU8(unzipSync(bundleGame(project))['manifest.json']))).toEqual(manifest);
    expect(() => validateProject({ ...project, files: undefined, backend: { language: 'js', code: 'x', schema: 'y' } })).toThrow('backend of its own');
    expect(() => validateProject({ ...project, manifest: undefined, backend: { language: 'js', code: 'x', schema: 'y' } })).toThrow('writes backend/index.js');
  });

  it('go through a project file and keep their bytes', () => {
    const project = parseGameProject(strToU8(projectFile(game())));
    expect(project.files).toEqual(game().files);
    expect(() => parseGameProject(strToU8(JSON.stringify({ ...game(), files: { 'land/0.bin': { id: 'abc' } } })))).toThrow('land/0.bin is missing');
  });

  it('reach the project in Builder one by one', () => {
    const files = new Map(Object.entries(unzipSync(bundleGame(game()))).map(([name, content]) => [name, { content }] as const));
    const before = projectFromFiles(files);
    expect(gameFileChanges(files, before, before)).toEqual([]);
    const { 'icon.svg': icon, ...rest } = before.files!;
    const changes = gameFileChanges(files, before, { ...before, preload: undefined, manifest: { ...before.manifest, version: '1.5.0' }, files: { ...rest, 'rules.js': 'globalThis.rules = { lives: 5 };\n', 'land/1.bin': land } });
    expect(icon).toBeTruthy();
    expect(changes.map(({ path, op }) => op + ' ' + path).sort()).toEqual(['create land/1.bin', 'delete icon.svg', 'update main.js', 'update manifest.json', 'update rules.js']);
    expect(JSON.parse(String(changes.find(({ path }) => path === 'manifest.json')!.content))).toMatchObject({ version: '1.5.0', author: 'Somebody' });
  });

  it('are refused under a name the Studio writes itself, or none a file can have', () => {
    const named = (name: string) => () => validateProject({ ...createProject(), files: { [name]: 'x' } });
    for (const name of ['scene.json', 'game.js', 'manifest.json', 'sdk.js', 'textures/0.rgba']) expect(named(name)).toThrow('writes ' + name);
    for (const name of ['../a.js', '/a.js', 'a//b.js', 'a\\b.js', 'a/', ' a.js']) expect(named(name)).toThrow();
    for (const name of ['textures/grass.webp', 'models/fox.glb', 'scripts/my enemies.js', '.hidden']) expect(named(name)).not.toThrow();
    expect(() => validateProject({ ...createProject(), files: { 'A.js': '', 'a.js': '' } })).toThrow('Two files');
    expect(() => validateProject({ ...createProject(), files: { 'a.js': '' }, preload: ['b.js'] })).toThrow('run first');
    // The model of an object in the scene has a file as well.
    const project = { ...createProject(), files: { 'studio.txt': 'x' } };
    expect(() => playFiles(project)).not.toThrow();
  });

  it('are named when an error happens in one of them', () => {
    const files = game().files!, stack = 'TypeError: x is undefined\n    at blow (scripts/weather.js:7:3)\n    at start (game.js:2:1)';
    expect(locateError({ message: 'x is undefined', guestStack: stack }, game().code!, 'js', files)).toMatchObject({ file: 'scripts/weather.js', line: 7 });
    expect(locateError({ message: 'Unexpected token', file: 'rules.js', line: 3 }, game().code!, 'js', files)).toMatchObject({ file: 'rules.js', line: 3 });
    expect(locateError({ message: 'x is undefined', guestStack: 'TypeError: x\n    at start (game.js:2:1)' }, game().code!, 'js', files)).toEqual({ text: 'TypeError: x is undefined', line: 2 });
  });
});

describe('game settings', () => {
  it('are values a script reads by their names', () => {
    const running = new Game({ ...createProject(), settings: game().settings });
    expect(running.settings).toEqual(settingValues(game().settings));
    expect({ ...running.settings }).toEqual({ wind: 4, night: false });
    expect(Object.isFrozen(running.settings)).toBe(true);
    running.dispose();
  });
  it('must fit their range or choices', () => {
    const set = (setting: object) => () => validateProject({ ...createProject(), settings: [{ id: 'a', value: 1, ...setting }] });
    expect(set({ min: 0, max: 2 })).not.toThrow();
    expect(set({ min: 2, max: 3 })).toThrow('must fit');
    expect(set({ value: 'Easy', options: ['Easy', 'Hard'] })).not.toThrow();
    expect(set({ value: 'Mad', options: ['Easy', 'Hard'] })).toThrow('must fit');
    expect(set({ value: '#12345', color: true })).toThrow('must fit');
    expect(set({ id: 'walk speed' })).toThrow('walkSpeed');
    expect(set({ id: '__proto__' })).toThrow('walkSpeed');
    expect(() => validateProject({ ...createProject(), settings: [{ id: 'a', value: 1 }, { id: 'a', value: 2 }] })).toThrow('Two game settings');
  });
});
