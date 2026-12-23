import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inspectBundle } from '@softn/core';
import { bundleGame, createGameBackend, createGrove, embeddedLevel, projectFromBundle, projectFromFiles } from '../../shared/gameStudio';
import { browserEnvironment } from '../src/lib/agent/appCheck';
import { executeTool, type ToolContext } from '../src/lib/agent/executeTool';
import { gameStarterFiles } from '../src/lib/agent/gameTools';
import { dismissPlayerOffer, playerOffer, stageAgentGame } from '../src/lib/agent/gamePlayer';
import * as handoff from '../src/lib/handoff';
import { buildAgentSystemPrompt, buildProjectContext } from '../src/lib/agent/prompt';
import { parseTextToolCalls } from '../src/lib/agent/protocol';
import { revertAgentRun, startAgentRun } from '../src/lib/agent/runAgent';
import { agentToolsForMode, anthropicTools, openAITools, textProtocolGuide } from '../src/lib/agent/tools';
import { buildBundle } from '../src/lib/exportBundle';
import { readGameProject, readProjectArchive } from '../src/lib/projectImport';
import { openImportedInStores } from '../src/lib/importedProject';
import { generateBlueprintFromBrief, projectLogicLanguage, scaffoldProjectFiles } from '../src/lib/studioProject';
import { useVFSStore } from '../src/stores/vfsStore';
import { useWorkspaceStore } from '../src/stores/workspaceStore';
import type { ProjectBrief } from '../src/types/studio';
import { assertScriptsPassed, fakeProvider, lastRun, nodeEnvironment, resetAgent, resultsIn, say, text } from './helpers/agentHarness';

const brief: ProjectBrief = {
  appName: 'Pocket Nebula', description: 'Collect stars and keep my best score.', target: 'web',
  style: 'dark', pages: [], collections: [], authNeeded: false, referenceImages: [],
  appFormat: 'container', logicLanguage: 'javascript',
};

const vfs = useVFSStore.getState;
let ctx: ToolContext;
let id: number;

function setup(changes: Partial<ProjectBrief> = {}) {
  const options = { ...brief, ...changes };
  const blueprint = generateBlueprintFromBrief(options);
  useWorkspaceStore.getState().setBrief(options);
  useWorkspaceStore.getState().setBlueprint(blueprint);
  ctx.blueprint = blueprint;
  vfs().openFiles(options.gameStudio ? gameStarterFiles(options, blueprint) : scaffoldProjectFiles(options, blueprint));
}

function call(name: string, input: Record<string, unknown> = {}) {
  return executeTool({ id: String(++id), name, input }, ctx);
}

beforeEach(() => {
  resetAgent();
  id = 0;
  ctx = { seen: new Map(), env: nodeEnvironment, blueprint: null, newTransactionId: () => 'txn-' + id };
});
afterEach(() => { assertScriptsPassed(); resetAgent(); });

describe('Studio agent with Game Studio', () => {
  it('keeps the local player address out of the model and binds it to one run and file revision', async () => {
    setup();
    expect((await call('finish', { preparePlayer: true })).isError).toBe(true);
    setup({ gameStudio: true });
    const files = vfs().files;
    const name = useWorkspaceStore.getState().projectName;
    const ready = { name, to: 'runtime' as const, url: '/web/?handoff=single-use', stagedAt: Date.now() };
    const stage = vi.spyOn(handoff, 'prepareHandoff').mockResolvedValue({ ok: true, ready });
    try {
      const result = await call('finish', { preparePlayer: true });
      expect(stage).not.toHaveBeenCalled();
      expect(result.control).toMatchObject({ kind: 'finish', preparePlayer: true });
      expect(JSON.stringify(result)).not.toContain(ready.url);
      await stageAgentGame('run1', files);
      expect(stage).toHaveBeenCalledWith('runtime', files, name);
      expect(playerOffer('run1', files, name)).toEqual({ ok: true, ready });
      expect(playerOffer('run2', files, name)).toBeNull();
      expect(playerOffer('run1', files, name + ' renamed')).toBeNull();
      expect(playerOffer('run1', new Map(files), name)).toBeNull();
      dismissPlayerOffer(files);
      expect(playerOffer('run1', files, name)).toBeNull();
    } finally {
      stage.mockRestore();
    }
  });

  it('matches the 64-character bundle title limit even for a direct tool call', async () => {
    useWorkspaceStore.getState().setBrief(brief);
    expect((await call('create_game', { name: 'a'.repeat(65) })).isError).toBe(true);
    expect(vfs().files.size).toBe(0);
    expect((await call('create_game', { name: 'a'.repeat(64) })).isError).toBe(false);
    expect(inspectBundle(buildBundle(vfs().files)).problem).toBeNull();
  });

  it('reports camera-relative movement and only forwards bounded game controls', async () => {
    setup();
    expect((await call('inspect_preview', { holdKey: 'w' })).isError).toBe(true);
    setup({ gameStudio: true });
    const movement = async () => JSON.parse((await call('inspect_game')).content).initialMovementXZ;
    expect((await movement()).w).toEqual([-0.47059, -0.88235]);
    await call('edit_game', { camera: { position: [0, 11, 16], target: [0, 0, 0], fov: 38 } });
    expect(await movement()).toEqual({ w: [0, -1], d: [1, 0], s: [0, 1], a: [-1, 0] });
    const controls: unknown[] = [];
    ctx.env = { ...ctx.env, async inspectPreview(_files, _page, input) {
      controls.push(input);
      return { ok: true, text: 'preview' };
    } };
    for (const input of [{ holdKey: 'tab' }, { holdMs: 500 }, ...[0, 99, 5001, 102.3, 'NaN', null].map(holdMs => ({ holdKey: 'w', holdMs }))]) {
      expect((await call('inspect_preview', input)).isError).toBe(true);
    }
    await call('inspect_preview', { holdKey: 'W', holdMs: '3000' });
    await call('inspect_preview', { holdKey: 'space' });
    expect(controls).toEqual([{ key: 'w', ms: 3000 }, { key: 'space', ms: 2500 }]);
  });

  it('offers game tools in the web protocols and keeps legacy UI separate', async () => {
    for (const name of ['create_game', 'inspect_game', 'edit_game', 'upgrade_graphics', 'model_object', 'build_level', 'edit_sprites']) {
      expect(anthropicTools('web').some(t => t.name === name)).toBe(true);
      expect(openAITools('web').some(t => t.function.name === name)).toBe(true);
      expect(textProtocolGuide('web')).toContain(name);
      expect(agentToolsForMode('legacy-ui').some(t => t.name === name)).toBe(false);
    }
    expect(parseTextToolCalls('<tool_call name="edit_game"><arg name="nodes">[{"id":"coin2"}]</arg><arg name="speed">4.5</arg></tool_call>').calls[0].input)
      .toEqual({ nodes: [{ id: 'coin2' }], speed: 4.5 });
    useWorkspaceStore.getState().setBrief({ ...brief, appFormat: 'ui' });
    expect((await call('create_game')).isError).toBe(true);
    expect(vfs().files.size).toBe(0);
  });

  it('runs the tool loop with an actual v2 starter, exports a playable game and reverts the whole run', async () => {
    setup();
    const original = text('manifest.json');
    const provider = fakeProvider('anthropic', [
      { calls: ['manifest.json', 'index.html', 'main.js'].map(path => ({ name: 'read_file', input: { path } })) },
      { calls: [{ name: 'create_game', input: { backend: 'ts' } }] },
      { calls: [{ name: 'inspect_game', input: {} }] },
      (body) => {
        expect(resultsIn(body)).toContain('backend/index.ts + backend/schema.sql');
        return { calls: [{ name: 'edit_game', input: {
          speed: 6, bloom: 1, nodes: [{ id: 'star', kind: 'sphere', role: 'pickup', position: [1, 0.6, 0], color: '#ffdb75' }], remove: ['coin1'],
        } }] };
      },
      (body) => {
        expect(resultsIn(body)).toContain('[Automatic check] Check passed');
        return { calls: [{ name: 'finish', input: { summary: 'Made the game.' } }] };
      },
    ]);
    say('Create a Game Studio game that saves scores.');
    await startAgentRun({ kind: 'build' });
    const { run, message } = lastRun();
    expect(run.status).toBe('finished');
    expect(run.transactions).toHaveLength(2);
    expect(JSON.stringify(provider.bodies)).not.toContain(text('sdk.js').slice(200, 340));
    const archive = buildBundle(vfs().files);
    expect(inspectBundle(archive).problem).toBeNull();
    const project = projectFromBundle(archive);
    expect(project.backend?.language).toBe('ts');
    expect(project.code).toContain('/api/scores');
    expect(project.speed).toBe(6);
    expect(project.nodes.find(n => n.id === 'star')?.role).toBe('pickup');
    expect(project.nodes.find(n => n.id === 'coin1')).toBeUndefined();
    expect(JSON.parse(text('studio-render.json')).post).toBe(true);
    expect(revertAgentRun(message.id).ok).toBe(true);
    expect(text('manifest.json')).toBe(original);
    expect(vfs().files.has('sdk.js')).toBe(false);
  });

  it('keeps the wizard starter editable, never sends the generated SDK, and preserves custom files', async () => {
    setup({ gameStudio: true, containerBackend: 'typescript', collections: ['Coins'] });
    expect(projectLogicLanguage(vfs().files)).toBe('javascript');
    expect(buildAgentSystemPrompt('openai')).toContain('inspect_game');
    expect(buildProjectContext('build')).toContain('starter game already runs');
    expect(text('game.js')).toContain('/api/scores');
    expect(JSON.parse(text('manifest.json'))).toMatchObject({ icon: 'assets/icon.svg', description: brief.description });
    expect(vfs().files.has('assets/icon.svg')).toBe(true);
    expect(text('scene.json')).not.toContain('backend');
    expect(vfs().files.has('xdb/coins.xdb')).toBe(true);
    expect((await call('read_file', { path: 'sdk.js' })).isError).toBe(true);
    vfs().updateFile('main.js', '// Custom launcher\n' + text('main.js'));
    const files = new Map(vfs().files);
    expect((await call('edit_game', { speed: 1 })).isError).toBe(true);
    expect((await call('inspect_game')).isError).toBe(false);
    expect((await call('write_file', { path: 'scene.json', content: '{}' })).isError).toBe(true);
    const result = await call('edit_game', { nodes: [{ id: 'player', color: '#fff100' }], background: '#123456' });
    expect(result.isError, result.content).toBe(false);
    expect(projectFromFiles(vfs().files).background).toBe('#123456');
    for (const [path, value] of files) if (path !== 'scene.json') expect(vfs().files.get(path)).toBe(value);
    expect(vfs().revertTransaction(result.transactionId!).ok).toBe(true);
    expect(text('scene.json')).toBe(files.get('scene.json')?.content);
  });

  it('rejects stale, invalid and cancelled scene writes without partial changes', async () => {
    setup({ gameStudio: true });
    await call('inspect_game');
    const first = vfs().files;
    for (const input of [
      { speed: 2, nodes: [{ id: 'coin1', role: 'player' }] },
      { speed: 8, nodes: [{ id: 'x', kind: 'sphere', position: [1, 2] }] },
      { remove: ['coin1', 'missing'] }, { nodes: [{ id: 'bad', kind: 'gltf' }] },
      { nodes: [{ id: 'coin1', body: {} }] }, { code: 'bad' }, { backend: 'php' }, { gravity: null }, { tickRate: 40 },
      { camera: { position: [1, 1, 1], target: [1, 1, 1] } },
    ]) expect((await call('edit_game', input)).isError).toBe(true);
    expect(vfs().files).toBe(first);
    const manual = JSON.stringify({ ...JSON.parse(text('scene.json')), speed: 12 });
    vfs().updateFile('scene.json', manual);
    expect((await call('edit_game', { speed: 3 })).content).toContain('inspect_game');
    await call('inspect_game');
    const pending = call('edit_game', { speed: 3 });
    vfs().updateFile('studio-render.json', '{}');
    expect((await pending).isError).toBe(true);
    await call('inspect_game');
    ctx.isCurrent = () => false;
    expect((await call('edit_game', { speed: 3 })).isError).toBe(true);
    expect(text('scene.json')).toBe(manual);
  });

  it('builds a camera and rigid bodies, and keeps previous body properties during a second edit', async () => {
    setup({ gameStudio: true });
    await call('inspect_game');
    const camera = { position: [3, 7, 12], target: [0, 1, 0], fov: 38 };
    const result = await call('edit_game', {
      camera, gravity: 12, tickRate: 60,
      nodes: [{ id: 'ball', kind: 'sphere', position: [1, 3, 0], body: { type: 'dynamic', shape: 'sphere', restitution: 0.8 } }],
    });
    expect(result.isError, result.content).toBe(false);
    expect((await call('edit_game', { nodes: [{ id: 'ball', body: { type: 'dynamic', mass: 5 } }] })).changed).toBe(true);
    const scene = projectFromBundle(buildBundle(vfs().files));
    expect(scene.camera).toEqual(camera);
    expect(scene.physics).toEqual({ gravity: 12, tickRate: 60 });
    expect(scene.nodes.find(n => n.id === 'ball')?.body).toEqual({ type: 'dynamic', shape: 'sphere', restitution: 0.8, mass: 5 });
  });

  it('builds rules, uses, screens and light, shows them again and takes them away', async () => {
    setup({ gameStudio: true });
    await call('inspect_game');
    const interaction = { radius: 2, objective: 'drank', message: 'You drink.', again: true };
    const logic = [
      { id: 'gap', kind: 'fall', below: -5, next: 'lost' }, { id: 'lost', kind: 'end', result: 'lose' },
      { id: 'drink', kind: 'interact', target: 'well', next: 'count' }, { id: 'count', kind: 'set', name: 'sips', mode: 'add', value: 1 },
    ];
    const hud = { items: [{ id: 'sips', kind: 'score', at: 'top-left', text: 'Sips', number: 'sips' }], title: { title: 'The well' }, lose: { title: 'You fell' } };
    const sky = { style: 'clouds', zenith: '#2468c2', horizon: '#c9dff0', cover: 0.5, drift: 1 };
    const environment = { preset: 'alpine', intensity: 0.8, rotation: 0, background: true, sky };
    // The display brings styles for the page, which is read first like any other file.
    expect((await call('edit_game', { hud })).content).toContain('read_file on these files first, then retry with the current versions: index.html');
    const edit = async (input: Record<string, unknown>) => {
      await call('read_file', { path: 'index.html' });
      return call('edit_game', input);
    };
    const light = { sunDirection: { elevation: 36, azimuth: -50 }, sunColor: '#fff4e2', shadows: { distance: 40 } };
    const result = await edit({
      nodes: [{ id: 'well', kind: 'cylinder', position: [2, 0.5, 0], interaction, group: 'Village' }],
      graph: { nodes: logic }, openSpace: true, camera: { follow: { mode: 'side', height: 4 } }, controls: { stick: true }, hud, environment, ...light,
    });
    expect(result.isError, result.content).toBe(false);
    const scene = projectFromBundle(buildBundle(vfs().files));
    expect(scene).toMatchObject({ hud, environment, controls: { stick: true }, physics: { floor: null }, graph: { nodes: logic }, ...light });
    expect(scene.nodes.find(n => n.id === 'well')).toMatchObject({ interaction, group: 'Village' });
    // What is left out of the camera comes from the mode and from the scene.
    expect(scene.camera).toMatchObject({ position: [8, 8.5, 15], follow: { mode: 'side', distance: 12, height: 4 } });
    // Blocks without a place of their own do not lie on each other in the Logic tab.
    expect(new Set(scene.graph!.nodes.map(n => n.x + ' ' + n.y)).size).toBe(4);
    const seen = JSON.parse((await call('inspect_game')).content);
    expect(seen).toMatchObject({ graph: { nodes: logic }, hud, openSpace: true, environment, controls: { stick: true }, camera: { follow: { mode: 'side' } }, ...light });
    expect(seen.nodes.find((n: { id: string }) => n.id === 'well')).toMatchObject({ interaction, group: 'Village' });
    // The camera at the side looks along -Z, whatever its saved place.
    expect(seen.initialMovementXZ.w.map(Math.round)).toEqual([0, -1]);

    expect(text('index.html')).toContain('.hud-screen');
    expect((await edit({ clear: ['hud', 'graph', 'controls', 'sunColor'], openSpace: false, camera: { follow: { mode: 'fixed' } },
      nodes: [{ id: 'well', clear: ['interaction'] }] })).isError).toBe(false);
    const plain = projectFromBundle(buildBundle(vfs().files));
    for (const key of ['hud', 'graph', 'controls', 'sunColor'] as const) expect(plain[key], key).toBeUndefined();
    expect(text('index.html')).not.toContain('.hud-screen');
    expect(plain.camera?.follow).toBeUndefined();
    expect(plain.nodes.find(n => n.id === 'well')).toMatchObject({ group: 'Village' });
    expect(plain.nodes.find(n => n.id === 'well')?.interaction).toBeUndefined();
    expect(plain).toMatchObject({ physics: { floor: 0 }, environment });
  });

  it.each([
    [{ graph: { nodes: [{ id: 'gap', kind: 'fall' }] } }, /logic node/i],
    [{ graph: { nodes: [{ id: 'gap', kind: 'fall', below: -5, next: 'nowhere' }] } }, /./],
    [{ nodes: [{ id: 'coin1', interaction: { radius: 2, objective: 'a', message: 'b', again: 'yes' } }] }, /./],
    [{ hud: { items: [], pause: { title: 'x' } } }, /display/],
    [{ camera: { follow: { mode: 'orbit' } } }, /Follow with/],
    [{ music: { clip: 'none', volume: 1 } }, /No sound clip none/],
    [{ graph: { nodes: [{ id: 'gap', kind: 'fall', below: -5, next: 'ding' }, { id: 'ding', kind: 'sound', clip: 'ding' }] } }, /No sound clip ding/],
    [{ clear: ['nodes'] }, /Clear only/],
    [{ nodes: [{ id: 'coin1', clear: ['position'] }] }, /Clear only/],
    [{ openSpace: 'yes' }, /openSpace/],
  ])('refuses %j and keeps the scene', async (input, why) => {
    setup({ gameStudio: true });
    await call('inspect_game');
    const before = text('scene.json');
    const result = await call('edit_game', input);
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(why);
    expect(text('scene.json')).toBe(before);
  });

  const scene = () => projectFromBundle(buildBundle(vfs().files));
  /** The scene without what a graphics upgrade may touch. */
  const gameplay = (project: ReturnType<typeof scene>) => ({
    ...Object.fromEntries((['name', 'speed', 'radius', 'graph', 'hud', 'controls', 'physics', 'code', 'language', 'backend', 'camera', 'sounds'] as const).map((key) => [key, project[key]])),
    nodes: project.nodes.map(({ surface: _surface, roughness: _roughness, metalness: _metalness, glow: _glow, coat: _coat, color: _color, ...rest }) => rest),
  });

  it('upgrades the graphics of a whole game in one step and leaves the gameplay alone', async () => {
    setup({ gameStudio: true, gameTemplate: 'grove' });
    expect((await call('upgrade_graphics')).content).toContain('inspect_game');
    await call('inspect_game');
    const before = scene();
    const result = await call('upgrade_graphics', { style: 'realistic', time: 'golden' });
    expect(result.isError, result.content).toBe(false);
    // The answer names what the person asked for, so that the agent can report it.
    for (const word of [/image-based|HDR|dynamic range/i, /contact shadows/i, /tone|AgX/i, /bloom/i, /temporal/i, /motion blur/i, /reflection/i, /mist|haze|fog/i])
      expect(result.content).toMatch(word);
    const after = scene();
    expect(gameplay(after)).toEqual(gameplay(before));
    expect(after.lens).toMatchObject({ edges: 'temporal', toneMapping: 'agx' });
    expect(after.lens!.motionBlur).toBeGreaterThan(0);
    expect(after.lens!.contactShadows).toBeGreaterThan(0);
    expect(after.environment?.preset).toBe('sky');
    expect(after.nodes.some((node) => node.surface)).toBe(true);
    // Another setting of the lens does not undo these, and the scene can lose them again.
    await call('inspect_game');
    expect((await call('edit_game', { lens: { grain: 0.2 } })).isError).toBe(false);
    expect(scene().lens).toEqual({ ...after.lens, grain: 0.2 });
    expect((await call('edit_game', { lens: { grain: 2 } })).isError).toBe(true);
    expect((await call('edit_game', { clear: ['lens', 'fog'] })).isError).toBe(false);
    expect(scene().lens).toBeUndefined();
    expect((await call('upgrade_graphics', { style: 'best' })).isError).toBe(true);
  });

  it('brings a newer SDK to a game that was exported before the effects existed, and only then', async () => {
    setup({ gameStudio: true });
    const current = text('sdk.js');
    const old = current.replace(/\n\/\/# softn-game-sdk 2\n$/, '\n');
    expect(old).not.toBe(current);
    vfs().updateFile('sdk.js', old);
    await call('inspect_game');
    expect((await call('edit_game', { speed: 5 })).isError).toBe(false);
    expect(text('sdk.js')).toBe(old);
    const result = await call('edit_game', { nodes: [{ id: 'arena', surface: { kind: 'grass' } }] });
    expect(result.isError, result.content).toBe(false);
    expect(text('sdk.js')).toBe(current);
    expect(JSON.stringify(result.diff)).not.toContain('sdk.js');
    expect(vfs().revertTransaction(result.transactionId!).ok).toBe(true);
    expect(text('sdk.js')).toBe(old);
  });

  it('models objects of several materials, places copies and moves a model as one', async () => {
    setup({ gameStudio: true });
    await call('inspect_game');
    const tree = { objects: [
      { id: 'pine', surface: 'bark', role: 'solid', parts: [{ shape: 'tube', path: [[0, 0, 0], [0.1, 1.5, 0], [0, 4, 0]], radius: [0.3, 0.2, 0.05] }] },
      { id: 'pine-top', color: '#2f6b3a', parts: [{ shape: 'cone', size: [2.4, 2, 2.4], position: [0, 2.4, 0] }, { shape: 'cone', size: [1.6, 1.8, 1.6], position: [0, 3.7, 0] }] },
    ], at: [6, 0, 0], copies: [{ at: [-6, 0, 2], turn: 90, size: 1.5 }, { at: [0, 0, -8] }] };
    const result = await call('model_object', tree);
    expect(result.isError, result.content).toBe(false);
    expect(result.content).toMatch(/Built pine \(\d+ faces\), pine-top/);
    let nodes = scene().nodes;
    const trunks = nodes.filter((node) => node.kind === 'mesh' && node.surface?.kind === 'bark');
    expect(trunks.map((node) => node.position)).toEqual([[6, 0, 0], [-6, 0, 2], [0, 0, -8]]);
    expect(trunks[1].scale).toEqual([1.5, 1.5, 1.5]);
    // Each crown hangs on its own trunk.
    for (const trunk of trunks) expect(nodes.filter((node) => node.attach === trunk.id)).toHaveLength(1);
    await call('inspect_game');
    const moved = await call('edit_game', { nodes: [{ id: 'pine', position: [6, 0, 5], rotation: [0, 90, 0] }], copies: [{ of: 'pine', id: 'far-pine', at: [9, 0, -9] }] });
    expect(moved.isError, moved.content).toBe(false);
    nodes = scene().nodes;
    expect(nodes.find((node) => node.id === 'pine-top')).toMatchObject({ position: [6, 0, 5], rotation: [0, 90, 0] });
    expect(nodes.find((node) => node.attach === 'far-pine')).toMatchObject({ position: [9, 0, -9] });
    expect(JSON.parse((await call('inspect_game', { id: 'pine' })).content)).toMatchObject({ surface: { kind: 'bark' }, attached: ['pine-top'], mesh: { faces: expect.any(Number) } });
    expect((await call('edit_game', { remove: ['pine', 'pine-top'] })).isError).toBe(false);
    expect(scene().nodes.some((node) => node.id.startsWith('pine'))).toBe(false);
  });

  it.each([
    [{ objects: [{ id: 'a', parts: [{ shape: 'blob' }] }] }, /Object a: Part 1 \(blob\): Choose a shape/],
    [{ objects: [{ id: 'a', parts: [{ shape: 'box' }, { shape: 'box', size: [2, 2, 2], operation: 'subtract' }] }] }, /takes away all/],
    [{ objects: [{ id: 'a', surface: 'gold', parts: [{ shape: 'box' }] }] }, /Surfaces are/],
    [{ objects: [{ id: 'a', parts: [{ shape: 'box' }], size: 3 }] }, /Unsupported model field size/],
    [{ objects: [{ id: 'coin1', parts: [{ shape: 'box' }] }] }, /Use another id/],
    [{ objects: [{ id: 'a', parts: [{ shape: 'sphere', sides: 64, repeat: { count: 100, offset: [2, 0, 0] } }] }] }, /vertices/],
  ])('says what is wrong with the model %j', async (input, why) => {
    setup({ gameStudio: true });
    await call('inspect_game');
    const before = text('scene.json');
    const result = await call('model_object', input);
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(why);
    expect(text('scene.json')).toBe(before);
  });

  it('turns a 3D game into a 2D one, writes its level, draws and sets the rules', async () => {
    setup({ gameStudio: true });
    const script = text('game.js');
    await call('inspect_game');
    expect((await call('build_level', { rows: ['P.F', '###'] })).content).toContain('replaceScene');
    expect((await call('create_game', { template: 'blank-2d' })).content).toContain('replaceScene true');
    // Its display brings styles for the page.
    await call('read_file', { path: 'index.html' });
    const begun = await call('create_game', { template: 'platformer-2d', replaceScene: true });
    expect(begun.isError, begun.content).toBe(false);
    expect(scene()).toMatchObject({ name: brief.appName, flat: { view: 'side' } });
    expect(text('game.js')).toBe(script);
    await call('inspect_game');
    const level = await call('build_level', { rows: ['...o....', '.P...s.F', '####.L##'], key: { L: { color: '#ff5500', touch: 'hurt' } } });
    expect(level.isError, level.content).toBe(false);
    expect(level.content).toContain('8 columns and 3 rows with 1 Coin, 1 Player, 1 Slime, 1 Goal');
    // Only what the old level put there has gone.
    expect(scene().nodes.filter((node) => node.sprite?.sheet === 'hills')).toHaveLength(1);
    expect(scene().nodes.filter((node) => node.role === 'player')).toMatchObject([{ position: [1.5, 1.5, 0.3] }]);
    const sheet = { palette: { a: '#7be0ff' }, frames: [['.a.', 'aaa', '.a.'], ['...', '.a.', '...']], clips: { idle: { frames: [0, 1], fps: 4 } } };
    await call('inspect_game');
    expect((await call('edit_sprites', { sheets: { gem: sheet } })).isError).toBe(false);
    const edited = await call('edit_game', {
      flat: { jumps: 2, shot: { size: 0.3, speed: 14, every: 0.3 } }, sounds: { hop: { notes: [[392, 0.06], [587, 0.1]], wave: 'square' } },
      nodes: [{ id: 'bat9', piece: 'bat', position: [4, 4, 0] }, { id: 'gem1', kind: 'sprite', role: 'pickup', position: [6, 3, 0], sprite: { sheet: 'gem', clip: 'idle' } }],
    });
    expect(edited.isError, edited.content).toBe(false);
    const project = scene();
    expect(project.flat).toMatchObject({ view: 'side', lives: 3, jumps: 2 });
    expect(project.sounds!.hop).toMatch(/^data:audio\/wav;base64,/);
    expect(project.nodes.find((node) => node.id === 'bat9')).toMatchObject({ position: [4, 4, 0.1], flat: { touch: 'hurt' } });
    const seen = JSON.parse((await call('inspect_game')).content);
    expect(seen.sprites.gem).toEqual({ size: '3x3', frames: 2, clips: ['idle'] });
    expect(seen.initialMovementXZ).toBeUndefined();
    expect(JSON.parse((await call('inspect_game', { id: 'map' })).content).tiles.rows).toEqual(['........', '........', '####.L##']);
    expect(JSON.parse((await call('inspect_game', { sheet: 'gem' })).content)).toMatchObject(sheet);
    for (const input of [{ sheets: { gem: { frames: [['b']] } } }, { sheets: { x: 'dragon' } }, { remove: ['gem'] }]) expect((await call('edit_sprites', input)).isError, JSON.stringify(input)).toBe(true);
  });

  it('adds the XDB API with a manifest read, preserves script, supports TS and catches malformed scenes', async () => {
    setup({ gameStudio: true, logicLanguage: 'typescript' });
    const script = text('game.ts');
    await call('inspect_game');
    expect((await call('edit_game', { backend: 'js' })).content).toContain('manifest.json');
    await call('read_file', { path: 'manifest.json' });
    const result = await call('edit_game', { backend: 'js' });
    expect(result.isError, result.content).toBe(false);
    expect(text('game.ts')).toBe(script);
    expect(text('backend/schema.sql')).toContain('CREATE TABLE');
    expect(JSON.parse(text('manifest.json')).databases[0].engine).toBe('sqlite');
    expect(projectFromBundle(buildBundle(vfs().files)).backend?.language).toBe('js');
    vfs().updateFile('scene.json', '{}');
    const checked = await browserEnvironment.checkApp(vfs().files, { blueprint: null });
    expect(checked.ok).toBe(false);
    expect(checked.errors.join('\n')).toContain('Game Studio');
  });

  it('protects a starter from replacement without prior reads or after user edits', async () => {
    setup();
    expect((await call('create_game')).content).toContain('read_file');
    vfs().updateFile('index.html', '<h1>Keep me</h1>');
    for (const path of ['manifest.json', 'main.js', 'index.html']) await call('read_file', { path });
    expect((await call('create_game')).content).toContain('untouched');
    expect(text('index.html')).toBe('<h1>Keep me</h1>');
  });

  it('opens an editable .game.json with a linked level as a v2 project, then edits and reopens its .softn', async () => {
    const scene = createGrove();
    const level = bundleGame(createGrove());
    scene.levels = [embeddedLevel('next', level)];
    scene.language = 'ts';
    scene.backend = createGameBackend('js');
    scene.code = 'export function start(game) { game.speed = 2; }';
    const entries = await readGameProject(new TextEncoder().encode(JSON.stringify(scene)));
    openImportedInStores('My scene.game.json', entries);
    expect(useWorkspaceStore.getState().brief).toMatchObject({ appFormat: 'container', gameStudio: true, logicLanguage: 'typescript' });
    expect(text('game.ts')).toBe(scene.code);
    expect((await call('inspect_game')).isError).toBe(false);
    const edit = await call('edit_game', { nodes: [{ id: 'fox', name: 'Kit' }] });
    expect(edit.isError, edit.content).toBe(false);
    const archive = buildBundle(vfs().files);
    const restored = projectFromBundle(archive);
    expect(restored.nodes.find(node => node.id === 'fox')?.name).toBe('Kit');
    expect(restored.levels?.[0].bundle === scene.levels[0].bundle).toBe(true);
    openImportedInStores('My scene.softn', readProjectArchive(archive));
    expect(projectFromFiles(vfs().files).backend).toEqual(scene.backend);
    const snapshot = vfs().files;
    await expect(readGameProject(new TextEncoder().encode('{broken'))).rejects.toThrow('JSON');
    await expect(readGameProject(new TextEncoder().encode('{}'))).rejects.toThrow('Game Studio');
    expect(vfs().files).toBe(snapshot);
  });
});
