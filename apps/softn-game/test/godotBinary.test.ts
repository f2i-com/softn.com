import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import { decompress } from 'fzstd';
import { godotScenes, importGodot } from '../src/godot';
import { normalizeGodotFiles } from '../src/godot/binary';
import { unzipProject } from '../src/projectFiles';
import crystalIsles from '../../../examples/game-studio/Crystal-Isles.zip?url&inline';
import main from './fixtures/godot-binary/main.scn?url&inline';
import drop from './fixtures/godot-binary/drop.scn?url&inline';
import mint from './fixtures/godot-binary/mint.res?url&inline';
import config from './fixtures/godot-binary/project.godot?raw';

// Original fixture saved with Godot 4.5.1 ResourceSaver. main.scn (RSRC)
// instances drop.scn (RSCC), which uses a separate compressed mint.res.
const decode = (uri: string) => Uint8Array.from(atob(uri.split(',')[1]), char => char.charCodeAt(0));
function fixture() {
  const files = new Map<string, Uint8Array>();
  files.set('Mint/project.godot', bytes(config));
  for (const [name, uri] of Object.entries({ 'main.scn': main, 'drop.scn': drop, 'mint.res': mint })) {
    files.set('Mint/' + name, decode(uri));
  }
  return files;
}

const text = (content?: Uint8Array) => new TextDecoder().decode(content);
const bytes = (s: string) => new TextEncoder().encode(s);

describe('Godot binary resources', () => {
  it('imports the same editable shader and controller from both Crystal Isles scenes', async () => {
    const files = unzipProject(decode(crystalIsles));
    const [binary, text] = godotScenes(files);
    expect(binary).toBe('Crystal-Isles/isles.scn');
    const a = await importGodot(files, binary);
    const b = await importGodot(files, text);
    expect(a.project.nodes.map(n => n.kind)).toEqual(b.project.nodes.map(n => n.kind));
    for (const project of [a.project, b.project]) {
      const program = project.nodes.find(node => node.name === 'Heart')?.shader?.program;
      expect(program?.vertex).toContain('mat3 facets');
      expect(program?.fragment).toContain('smoothstep');
      expect(program?.uniforms.gd_tint).toEqual([expect.closeTo(0.035), expect.closeTo(0.87), expect.closeTo(0.88)]);
    }
    expect(a.project.code).toContain('Math.cos(');
    expect(a.project.code).toContain('self.rotation.y +=');
    expect(a.project.code).toContain('    _process(dt);');
    expect(a.project.code).toContain('child_0.rotation.y +=');
    expect(a.project.code).toContain('game.keys.has(');
    expect(a.project.code).toEqual(b.project.code);
  });

  it('expands nested packed scenes, physics and an external material from Godot', async () => {
    const files = fixture();
    expect(godotScenes(files)).toEqual(['Mint/main.scn', 'Mint/drop.scn']);
    const { project, warnings } = await importGodot(files);
    expect(warnings).toEqual([]);
    expect(project.name).toBe('Mint Drop');
    expect(project.nodes).toHaveLength(4);
    expect(project.nodes[0]).toMatchObject({
      kind: 'box', scale: [8, 0.5, 5], position: [0, -0.25, 0], body: { type: 'static', shape: 'box' },
    });
    for (const [index, node] of project.nodes.slice(1).entries()) {
      expect(node).toMatchObject({
        kind: 'sphere', position: [-2 + index * 2, 1.5 + index * 1.25, 0],
        color: '#20df9f', roughness: 0.5, metalness: 0.25,
        body: { type: 'dynamic', shape: 'sphere', mass: 1.5 },
      });
      expect(node.body?.restitution).toBeCloseTo(0.8);
    }
    expect(text(files.get('Mint/drop.scn')!.subarray(0, 4))).toBe('RSCC');
    const normalized = normalizeGodotFiles(files);
    expect(text(normalized.get('Mint/drop.scn'))).toContain('groups=["marbles"]');
    expect(normalizeGodotFiles(normalized)).toEqual(normalized);
    expect((await importGodot(normalized, 'Mint/drop.scn')).project.nodes).toHaveLength(1);
  });

  it('retains the 64-bit scene UID for main-scene selection', () => {
    const files = fixture();
    const root = files.get('Mint/main.scn')!;
    const data = new DataView(root.buffer);
    const uidOffset = 28 + data.getUint32(24, true) + 12;
    data.setBigUint64(uidOffset, 0x7fffffffffffffffn, true);
    files.set('Mint/project.godot', bytes('[application]\nrun/main_scene="uid://d4n4ub6itg400"'));
    expect(text(normalizeGodotFiles(files).get('Mint/main.scn'))).toContain('uid="uid://d4n4ub6itg400"');
    expect(godotScenes(files)[0]).toBe('Mint/main.scn');
  });

  it('reads independently compressed blocks and nonzero backing-buffer offsets', () => {
    const original = fixture().get('Mint/mint.res')!;
    const raw = decompress(original.subarray(20, -4));
    const blocks = [];
    const stride = 512;
    for (let offset = 0; offset < raw.length; offset += stride) {
      blocks.push(zlibSync(raw.subarray(offset, offset + stride)));
    }
    const header = [0x43435352, 1, stride, raw.length, ...blocks.map(block => block.length)];
    const input = new Uint8Array([0, ...new Uint8Array(new Uint32Array(header).buffer),
      ...blocks.flatMap(block => [...block]), ...bytes('RSCC'), 0]).subarray(1, -1);
    const files = normalizeGodotFiles(new Map([['mint.res', input]]));
    expect(text(files.get('mint.res'))).toContain('albedo_color = Color(0.125, 0.875, 0.625, 1)');
  });

  it('isolates damaged, oversized or unsupported files alongside a usable scene', async () => {
    const files = fixture();
    const bad = files.get('Mint/drop.scn')!.slice();
    bad[4] = 255;
    const large = files.get('Mint/mint.res')!.slice();
    new DataView(large.buffer).setUint32(12, 0xffffffff, true);
    files.set('broken.res', bad);
    files.set('large.res', large);
    files.set('cut.scn', bad.slice(0, 12));
    files.set('ordinary.tscn', bytes('[gd_scene format=3]\n[node name="Cube" type="CSGBox3D"]'));
    const warnings: string[] = [];
    const normalized = normalizeGodotFiles(files, w => warnings.push(w));
    expect(warnings).toHaveLength(3);
    expect(warnings.join(' ')).toMatch(/compression.*size limit/);
    expect(normalized.has('cut.scn')).toBe(false);
    const result = await importGodot(files, 'ordinary.tscn');
    expect(result.project.nodes[0].kind).toBe('box');
  });
});
