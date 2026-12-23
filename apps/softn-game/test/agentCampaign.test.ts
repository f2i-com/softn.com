import { describe, expect, it } from 'vitest';
import { openBundleArchive } from '@softn/bundle-format';
import { createFlatProject, createGameSession, levelFromText, makeNode, upgradeRendering } from '@softn/game';
import { campaignGuide, campaignStarter, compileCampaign } from '../src/agentCampaign';
import { bundleGame } from '../src/bundle';
import { projectFromBundle } from '../src/restore';

const design = JSON.stringify({name: 'Pass', pickups: [{id:'stone', x:0, z:-3}]});
const simple = () => new Map([['design.json', design]]);
const rawScene = () => JSON.parse(campaignStarter('Pass').get('scene.game.json')!);

describe('Studio source campaigns', () => {
  it('uses the ordinary exporter and importer with one temporary database and an embedded JavaScript level', () => {
    const files = campaignStarter('Pass');
    const project = compileCampaign(files);
    expect(project).toMatchObject({agent:true, language:'ts', name:'Pass', levelMenu:false});
    expect(project.code).toContain('game.travel(destination');
    expect(project.code).toContain("const destination: string = 'summit'");
    const bytes = bundleGame(project);
    const archive = openBundleArchive(bytes);
    const read = (path:string) => new TextDecoder().decode(archive.read(path));
    try {
      expect(JSON.parse(read('manifest.json'))).toMatchObject({
        engine:2, agent:{mode:'headless', backend:'temporary'},
        backend:{entry:'backend/index.ts', runtime:'typescript'},
        databases:[{name:'game', seedSql:'backend/schema.sql'}],
      });
      expect(read('backend/index.ts')).toBe(files.get('backend/main.ts'));
      expect(read('backend/schema.sql')).toBe(files.get('backend/schema.sql'));
      expect(archive.has('permission.json')).toBe(false);
      expect(JSON.parse(read('studio-levels.json')).levels).toEqual([{id:'summit', name:'Moonlit Summit'}]);
      const child = projectFromBundle(archive.read('levels/summit.softn')!);
      expect(child).toMatchObject({agent:true, language:'js', code:files.get('levels/summit/game.js')});
      expect(child.levels).toBeUndefined();
      expect(child.backend).toBeUndefined();
      expect(child.nodes.some(n => n.id === 'moonstone' && n.role === 'pickup')).toBe(true);
    } finally { archive.release(); }
    expect(projectFromBundle(bytes)).toMatchObject(project);
  });

  it('supports inline hooks, unmodified designs, and a sorted collection of guest fragments', () => {
    const inline = {...rawScene(), language:'ts', code:'export function start() {}'};
    const files = new Map([['pass.game.json', JSON.stringify(inline)]]);
    expect(compileCampaign(files)).toMatchObject(inline);
    expect(compileCampaign(simple()).code).toBeTruthy();
    const sources = simple().set('src/b.js','const b = a + 1;').set('src/a.js','const a = 2;')
      .set('game.js','throw Error("Guest only");').set('backend/main.js','function handleRequest() {}')
      .set('backend/schema.sql','CREATE TABLE passes(id INTEGER PRIMARY KEY);');
    const project = compileCampaign(sources);
    expect(project.code).toBe('const a = 2;\n;\nconst b = a + 1;\n;\nthrow Error("Guest only");');
    expect(project.backend?.language).toBe('js');
    expect(project.levels).toBeUndefined();
    expect(compileCampaign(new Map([...sources].reverse()))).toEqual(project);
  });

  it('takes an upgraded 3D scene and leads from it to a 2D level', () => {
    const { project: lit } = upgradeRendering(rawScene(), { time: 'golden' });
    const flat = { ...createFlatProject('blank', 'Cellar'), ...levelFromText({ rows: ['.P..o..F', '########'] }) };
    const project = compileCampaign(new Map([['scene.game.json', JSON.stringify(lit)], ['levels/cellar/scene.game.json', JSON.stringify(flat)]]));
    expect(project.lens).toMatchObject({ edges: 'temporal' });
    expect(project.nodes.some(n => n.surface)).toBe(true);
    const archive = openBundleArchive(bundleGame(project));
    try {
      expect(projectFromBundle(archive.read('levels/cellar.softn')!)).toMatchObject({ flat: { view: 'side' }, nodes: flat.nodes, sprites: flat.sprites });
    } finally { archive.release(); }
  });

  it.each(['../game.js', 'levels/../design.json', 'levels/home/design.json', 'levels/A/design.json',
    'manifest.json', 'levels/summit.softn', 'src/../main.js', 'levels/exit/backend/main.ts',
    'permission.json', 'https://example.org/game.js'])('rejects %s', path => {
    expect(() => compileCampaign(simple().set(path, design))).toThrow();
  });

  it('rejects missing or ambiguous inputs', () => {
    expect(() => compileCampaign(new Map())).toThrow(/exactly one/);
    expect(() => compileCampaign(simple().set('pass.game.json','{}'))).toThrow(/exactly one/);
    expect(() => compileCampaign(simple().set('src/test.ts','1'))).toThrow(/game.ts/);
    expect(() => compileCampaign(simple().set('game.js','2').set('src/test.ts','1'))).toThrow(/same language/);
    expect(() => compileCampaign(simple().set('backend/main.ts','1'))).toThrow(/schema/);
    const files = campaignStarter('Pass');
    expect(() => compileCampaign(files.set('backend/main.js','1'))).toThrow(/main/);
    files.set('scene.game.json', JSON.stringify({...rawScene(), code:'1'}));
    expect(() => compileCampaign(files)).toThrow(/separate game script/);
  });

  it('requires editable sources with agent access, inline assets and no supplied archives', () => {
    const scene = rawScene();
    const load = (properties: object) => compileCampaign(new Map([['pass.game.json', JSON.stringify({...scene, ...properties})]]));
    for (const field of ['backend','worldCells','levels']) expect(() => load({[field]:[]})).toThrow(/Omit/);
    expect(() => load({agent:false})).toThrow(/disables/);
    const source = JSON.stringify({asset:{version:'2.0'}, buffers:[{uri:'https://example.org/asset.bin'}]});
    const model = makeNode('gltf', 'asset', {model:{source, size:[1,1,1], clips:[], bones:[]}});
    expect(() => load({nodes:[...scene.nodes, model]})).toThrow(/data URLs/);
    expect(() => load({prefabs:[{id:'group', name:'Group', nodes:[model]}]})).toThrow(/data URLs/);
  });

  it('loses by the fall that the guide shows, with what else it names for a scene', async () => {
    const [, gap, lost] = /then (\{.*?\}) with (\{.*?\})\./.exec(campaignGuide)!;
    const { nodes, ...scene } = rawScene();
    const project = compileCampaign(new Map([['scene.game.json', JSON.stringify({ ...scene, code: 'export function start() {}', language: 'js',
      radius: 20, physics: { floor: null }, graph: { nodes: [JSON.parse(gap), JSON.parse(lost)] },
      environment: { preset: 'alpine', intensity: 0.8, rotation: 0, background: true,
        sky: { style: 'clouds', zenith: '#2468c2', horizon: '#c9dff0', cover: 0.5, drift: 1 } },
      sunDirection: { elevation: 36, azimuth: -50 }, sunColor: '#fff4e2', shadows: { distance: 40 },
      hud: { items: [{ id: 'coins', kind: 'score', at: 'top-left' }], title: { title: 'Pass' }, lose: { title: 'You fell' } },
      nodes: [...nodes.filter((n: { role: string }) => n.role === 'player'),
        makeNode('box', 'edge', { position: [0, -0.5, 0], scale: [3, 1, 3], body: { type: 'static' }, role: 'scenery' }),
        makeNode('lantern', 'bell', { position: [1, 0, 0], interaction: { radius: 3, objective: 'rang', message: 'Ding', again: true } })] })]]));
    const session = createGameSession(projectFromBundle(bundleGame(project)), {}, { mode: 'headless', clock: 'manual' });
    try {
      await session.ready;
      for (let i = 0; i < 2; i++) await session.perform('game.interact', { target: 'bell' });
      expect(session.observe().events).toHaveLength(2);
      const fell = await session.advance(300, ['forward']);
      expect(fell.state).toMatchObject({ terminal: true });
      expect(fell.state.player!.position[1]).toBeLessThan(-4);
      expect(session.game.outcome).toBe('lose');
    } finally { session.dispose(); }
  });

  it('resolves shared virtual glTF across levels, with the same checks as inline models', () => {
    const scene = rawScene();
    const path = 'assets/gate.gltf';
    const asset = makeNode('gltf', 'gateAsset', {model:{source:path, size:[1,1,1], clips:[], bones:[]}});
    scene.nodes.push(asset);
    const json = JSON.stringify(scene);
    const files = new Map([['gate.game.json',json], ['levels/end/exit.game.json', json]]);
    expect(() => compileCampaign(files)).toThrow(/Missing shared model/);
    files.set(path, JSON.stringify({asset:{version:'2.0'}, images:[{uri:'//elsewhere.test/x.jpg'}]}));
    expect(() => compileCampaign(files)).toThrow(/data URLs/);
    const source = JSON.stringify({asset:{version:'2.0'}, scenes:[{nodes:[]}]});
    const game = compileCampaign(files.set(path, source));
    expect(game.nodes.at(-1)?.model?.source).toBe(source);
    expect(() => compileCampaign(files.set('assets/unused.gltf',source))).toThrow(/Unused/);
    scene.nodes = Array.from({length:33}, (_, index) => ({...asset, id:'gate' + index}));
    expect(() => compileCampaign(new Map([['home.game.json', JSON.stringify(scene)],
      [path, source + ' '.repeat(1024 * 1024)]]))).toThrow(/32 MiB/);
  });

  it('rejects ambiguous JSON and excessive sources before exporting', () => {
    const check = (json:string) => compileCampaign(simple().set('design.json', json));
    expect(() => check('{')).toThrow(/Invalid JSON/);
    expect(() => check('{"size":1e500}')).toThrow(/finite/);
    expect(() => check('{"__proto__":{}}')).toThrow(/Reserved/);
    expect(() => check('['.repeat(50) + ']'.repeat(50))).toThrow(/nesting/);
    expect(() => compileCampaign(simple().set('game.js', 'x'.repeat(100001)))).toThrow(/100,000/);
    const files = simple();
    for (let i=0; i<25; i++) files.set('levels/l'+i+'/design.json', design);
    expect(() => compileCampaign(files)).toThrow(/24 destinations/);
    for (let i=0; i<128; i++) files.set('src/s'+i+'.ts', '1');
    expect(() => compileCampaign(files)).toThrow(/128/);
  });
});
