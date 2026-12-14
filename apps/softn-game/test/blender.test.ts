/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { Matrix4, Quaternion } from 'three';
import { archiveScene, modifierPatch, primitiveMesh, samplePose, validateMesh, validateProject } from '@softn/game';
import { importBlender } from '../src/blender';
import type { BlendRecord } from '../src/blender/dna';
import type { ControlMesh } from '../src/blender/mesh';
import { applyModifiers } from '../src/blender/modifiers';

const text = (s: string) => Array.from(new TextEncoder().encode(s));
const u16 = (n: number) => [n, n >>> 8];
const u32 = (n: number) => [...u16(n), ...u16(n >>> 16)];
const floats = (...values: number[]) => Array.from(new Uint8Array(new Float32Array(values).buffer));
// Adjacent identifiers above Number.MAX_SAFE_INTEGER exercise lossless pointer lookup.
const ptr = (n: number) => [...u32(n), ...u32(0x77123456)];
const zero = (n: number) => new Array<number>(n).fill(0);

// Minimal self-describing files, built independently of the importer. The
// field order is intentionally different from Blender's stock C structs.
function fixture(version: 3 | 4 | 5, badCorner = false) {
  const structs: [string, number, [string, string][]][] = [
    ['raw_data', 1, []],
    ['ID', 12, [['char', 'name[12]']]],
    ['Object', 48, [['ID', 'id'], ['int', 'type'], ['Mesh', '*data'], ['float', 'loc[3]'], ['float', 'size[3]']]],
    ['MVert', 12, [['float', 'co[3]']]],
    ['MLoop', 4, [['int', 'v']]],
    ['MPoly', 8, [['int', 'loopstart'], ['int', 'totloop']]],
    ['CustomData', 8, [['CustomDataLayer', '*layers']]],
    ['CustomDataLayer', 24, [['char', 'name[16]'], ['void', '*data']]],
    ['AttributeStorage', 8, [['Attribute', '*dna_attributes']]],
    ['Attribute', 16, [['char', '*name'], ['void', '*data']]],
    ['AttributeArray', 8, [['void', '*data']]],
    ['Material', 12, [['float', 'r'], ['float', 'g'], ['float', 'b']]],
    ['Mesh', version === 5 ? 36 : 44, [
      ['int', 'totvert'], ['int', 'totpoly'], ['int', 'totloop'], ['Material', '**mat'],
      ...((version === 3 ? [['MVert', '*mvert'], ['MLoop', '*mloop'], ['MPoly', '*mpoly']] :
        version === 4 ? [['CustomData', 'vdata'], ['CustomData', 'ldata'], ['int', '*poly_offset_indices']] :
        [['AttributeStorage', 'attribute_storage'], ['int', '*poly_offset_indices']]) as [string, string][]),
    ]],
  ];
  const names = [...new Set(structs.flatMap(([, , fields]) => fields.map(([, name]) => name)))];
  const types = ['char', 'int', 'float', 'void', ...structs.map(([type]) => type)];
  const dna = text('SDNA');
  function align() { while (dna.length % 4) dna.push(0); }
  for (const [tag, entries] of [['NAME', names], ['TYPE', types]] as const) {
    dna.push(...text(tag), ...u32(entries.length), ...text(entries.join('\0') + '\0'));
    align();
  }
  dna.push(...text('TLEN'), ...[1, 4, 4, 0, ...structs.map(([, size]) => size)].flatMap(u16));
  align();
  dna.push(...text('STRC'), ...u32(structs.length));
  for (const [type, , fields] of structs) {
    dna.push(...u16(types.indexOf(type)), ...u16(fields.length));
    for (const [t, n] of fields) dna.push(...u16(types.indexOf(t)), ...u16(names.indexOf(n)));
  }
  const file = text(version === 5 ? 'BLENDER17-01v0500' : 'BLENDER-v' + version + '02');
  function block(code: string, type: string, id: number, payload: number[], count = 1) {
    const index = structs.findIndex(([name]) => name === type);
    file.push(...text(code.padEnd(4, '\0')));
    if (version === 5) file.push(...u32(index), ...ptr(id), ...u32(payload.length), ...zero(4), ...u32(count), ...zero(4));
    else file.push(...u32(payload.length), ...ptr(id), ...u32(index), ...u32(count));
    file.push(...payload);
  }
  block('OB', 'Object', 1, [...text('OBTest'), ...zero(6), ...u32(1), ...ptr(2), ...floats(1, 2, 3, 2, 3, 4)]);
  block('ME', 'Mesh', 2, [...u32(4), ...u32(1), ...u32(4), ...ptr(20),
    ...(version === 3 ? [3, 4, 5] : version === 4 ? [6, 7, 5] : [6, 5]).flatMap(ptr)]);
  block('DATA', 'raw_data', 20, ptr(21));
  block('DATA', version === 3 ? 'MVert' : 'raw_data', 3, floats(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0), 4);
  block('DATA', version === 3 ? 'MLoop' : 'raw_data', 4, [0, 1, 2, badCorner ? 5 : 3].flatMap(u32), 4);
  block('DATA', version === 3 ? 'MPoly' : 'raw_data', 5, [...u32(0), ...u32(4)]);
  if (version === 4) {
    block('DATA', 'CustomDataLayer', 6, [...text('position'), ...zero(8), ...ptr(3)]);
    block('DATA', 'CustomDataLayer', 7, [...text('.corner_vert'), ...zero(4), ...ptr(4)]);
  } else if (version === 5) {
    block('DATA', 'Attribute', 6, [7, 8, 9, 10].flatMap(ptr), 2);
    block('DATA', 'raw_data', 7, text('position\0'));
    block('DATA', 'AttributeArray', 8, ptr(3));
    block('DATA', 'raw_data', 9, text('.corner_vert\0'));
    block('DATA', 'AttributeArray', 10, ptr(4));
  }
  block('MA', 'Material', 21, floats(1, .5, 0));
  block('TX', 'raw_data', 11, text('ignored text'));
  block('DATA', 'raw_data', 3, zero(48)); // Deliberate address reuse in a different ID.
  block('DNA1', 'raw_data', 12, dna);
  block('ENDB', 'raw_data', 0, [], 0);
  return new Uint8Array(file);
}

// A single-segment Zstandard frame containing one raw block.
const frame = (data: Uint8Array) => [
  ...u32(0xfd2fb528), 0x60, ...u16(data.length - 256), ...u32(data.length * 8 + 1).slice(0, 3), ...data,
];

describe('browser-native Blender import', () => {
  it.each([3, 4, 5] as const)('reads Blender %i geometry, transforms and linear colors using the stored schema', async version => {
    const { project, warnings } = await importBlender('Landscape.blend', fixture(version));
    expect(project.name).toBe('Landscape');
    expect(project.code).toBeUndefined();
    expect(warnings.join(' ')).toContain('scripts were ignored');
    expect(project.nodes).toHaveLength(1);
    expect(project.nodes[0]).toMatchObject({
      name: 'Test', kind: 'mesh', position: [1, 3, -2], scale: [2, 4, 3], color: '#ffbc00',
      mesh: { faces: [[0, 1, 2, 3]], vertices: [[0, 0, 0], [1, 0, 0], [1, 0, -1], [0, 0, -1]] },
    });
    expect(() => validateProject(project)).not.toThrow();
  });

  it('reads gzip and concatenated Zstandard frames with a trailing skippable table', async () => {
    const source = fixture(5);
    const expected = await importBlender('A.blend', source);
    const packed = new Uint8Array([...frame(source.slice(0, 500)), ...frame(source.slice(500)),
      ...u32(0x184d2a5e), ...u32(4), ...zero(4)]);
    for (const data of [gzipSync(source), packed]) expect(await importBlender('A.blend', data)).toEqual(expected);
  });

  it('rejects unknown headers, truncated blocks, bad corner indices and oversized windows', async () => {
    await expect(importBlender('bad', new Uint8Array(200))).rejects.toThrow(/binary Blender/);
    await expect(importBlender('bad', fixture(3).slice(0, -20))).rejects.toThrow(/structure/);
    await expect(importBlender('bad', fixture(4, true))).rejects.toThrow(/vertex index/);
    await expect(importBlender('bad', new Uint8Array([...u32(0xfd2fb528), 0, 0xff]))).rejects.toThrow(/128 MB/);
  });
});

describe('Blender 5.0 Sailboat example', () => {
  const file = readFileSync(new URL('../../../examples/game-studio/Sailboat.blend', import.meta.url));
  const scene = importBlender('Sailboat.blend', Uint8Array.from(file));

  it('evaluates the viewport modifier stack before converting Z-up to Y-up', async () => {
    const { project, warnings } = await scene;
    expect(warnings.join(' ')).not.toMatch(/skipped|invalid|unsupported|fallback/i);
    const geometry = (name: string) => project.nodes.find(n => n.name === name)!.mesh!;
    const hull = geometry('Boat hull');
    // Blender's evaluated two-level Catmull-Clark limit surface.
    expect(hull.vertices).toHaveLength(98);
    expect(hull.faces).toHaveLength(96);
    expect(hull.vertices[0]).toEqual([expect.closeTo(-1.525), expect.closeTo(-.51), expect.closeTo(.7125)]);
    const deck = geometry('Deck');
    expect(deck.vertices).toHaveLength(9 * 8);
    expect(deck.faces).toHaveLength(9 * 12);
    expect(deck.faces.every(f => f.length === 3)).toBe(true);
    expect(Math.max(...deck.vertices.map(v => v[0]))).toBeCloseTo(8 * .4 * 1.11 + .2);
    expect(geometry('Rail post').faces).toHaveLength(4 * 6);
    const cloth = geometry('Flying jib');
    expect(cloth.faces).toHaveLength(5);
    expect(cloth.vertices).toHaveLength(6);
    expect(Math.abs(cloth.vertices[3][2] - cloth.vertices[0][2])).toBeCloseTo(.037);
  });

  it('retains editable deform groups and produces a self-contained three-joint skin for ZIPP', async () => {
    const { project } = await scene;
    const sail = project.nodes.find(n => n.name === 'Sunset sail')!;
    expect(sail.kind).toBe('gltf');
    const { bones, weights, mesh } = sail.rig!;
    expect(bones.map(b => [b.name, b.parent])).toEqual([['Foot', -1], ['Belly', 0], ['Head', 1]]);
    expect(bones[0].head).toEqual([0, 0, 0]);
    expect(bones[2].tail[1]).toBeCloseTo(2.62);
    expect(weights).toHaveLength(35);
    // Vertex order changes as faces are compacted. Check influences against
    // spatial position so that swapped indices cannot silently pass.
    mesh.vertices.forEach(([,y], i) => {
      expect(weights[i].reduce((sum, [j,w]) => sum + j * w, 0)).toBeCloseTo(2 * y / 2.62);
    });
    const { assets } = archiveScene(project);
    const skin = JSON.parse(assets['models/' + sail.id + '.gltf']);
    expect(skin.skins[0].joints).toEqual([0,1,2]);
    expect(skin.meshes[0].primitives[0].attributes).toHaveProperty('WEIGHTS_0');
    expect(skin.buffers[0].uri).toMatch(/^data:application\/octet-stream;base64,/);
  });

  it('retains the original control cages and editable settings through a project round trip', async () => {
    const { project } = await scene;
    const restored = validateProject(JSON.parse(JSON.stringify(project)));
    const stacked = restored.nodes.filter(node => node.modifiers);
    expect(stacked).toHaveLength(7);
    for (const node of stacked) {
      const { control, items } = node.modifiers!;
      expect(modifierPatch(control, items).mesh).toEqual(node.mesh);
    }
    const deck = stacked.find(n => n.name === 'Deck')!.modifiers!;
    expect(deck.control.vertices).toHaveLength(8);
    expect(deck.items.map(m => m.kind)).toEqual(['array', 'triangulate']);
    const partial = modifierPatch(deck.control, [{ ...deck.items[0], enabled: false }, deck.items[1]]);
    expect(partial.mesh!.faces).toHaveLength(12);
    const mirror = stacked.find(n => n.name === 'Rail post')!.modifiers!;
    expect(mirror.items[0]).toMatchObject({ kind: 'mirror', axes: 5 });
    const { scene: exported } = archiveScene(restored);
    expect(exported.nodes.some(node => node.modifiers)).toBe(false);
    expect(exported.nodes.find(n => n.name === 'Deck')!.mesh!.faces).toHaveLength(108);
  });

  it('imports Blender action slots, maps rolled bone axes, and preserves sampled pose keys in ZIPP', async () => {
    const { project } = await scene;
    const animation = project.nodes.find(n => n.name === 'Sunset sail')!.animation!;
    expect(animation).toMatchObject({ duration: 3, time: 0, clip: -1, playing: true, loop: true, speed: 1 });
    expect(animation.keys.length).toBeGreaterThan(3 * 7);
    expect(animation.keys.every(k => k.time >= 0 && k.time <= 3)).toBe(true);
    const pose = samplePose(animation.keys, .5);
    expect(pose).toHaveLength(3);
    expect(pose.every(entry => entry.length === 5)).toBe(true);
    // Frame 13 at 24 FPS. Blender's vertical bone Y-axis points along
    // SoftN +Y. The head is quaternion keyed, the other bones are Euler.
    pose.forEach(([joint,x,y,z,w]) => {
      const actual = new Quaternion(x,y,z,w);
      const expected = new Quaternion().setFromAxisAngle({ x: 0, y: 1, z: 0 }, -(7+joint) * Math.PI/180)
        .multiply(new Quaternion().setFromAxisAngle({ x: 1, y: 0, z: 0 }, (.3+1.35*joint)*Math.PI/180));
      expect(actual.angleTo(expected)).toBeLessThan(.00001);
    });
    expect(archiveScene(project).scene.nodes.find(n => n.name === 'Sunset sail')!.animation).toEqual(animation);
  });

  it('converts linked Checker, Value, Noise and Color Ramp nodes to editable shader programs', async () => {
    const { project } = await scene;
    const shader = (name: string) => project.nodes.find(n => n.name === name)!.shader!;
    expect(shader('Bay').style).toBe('Program');
    expect(shader('Bay').program!.fragment).toMatch(/floor\(generated.*12\.0/);
    expect(shader('Bay').program!.fragment).toContain('0.32');
    expect(shader('Deck').style).toBe('Program');
    expect(shader('Deck').program!.fragment).toContain('valueNoise');
    expect(shader('Deck').program!.fragment).toMatch(/0\.72.*0\.22/);
  });
});

describe('Blender 4.2 legacy actions', () => {
  // Original 30 FPS fixture. The armature is rotated +90° around Blender Z
  // relative to the mesh. The second bone also has a 45° rest roll.
  const file = readFileSync(new URL('./fixtures/Kite.blend', import.meta.url));
  const scene = importBlender('Kite.blend', Uint8Array.from(file));

  it('transfers translated and scaled bones without requiring any rotation channels', async () => {
    const { project } = await scene;
    const animation = project.nodes[0].animation!;
    expect(animation.duration).toBe(2);
    const pose = samplePose(animation.keys, 1).find(k => k[0] === 0)!;
    expect(pose).toHaveLength(11);
    // At frame 31, the location [.2,.3,.5] maps to [-.3,.5,-.2] and
    // scale [1.25,.8,1.5] maps to [.8,1.5,1.25] without sign changes.
    expect(pose.slice(1,5)).toEqual([0,0,0,1].map(v => expect.closeTo(v,5)));
    expect(pose.slice(5)).toEqual([-.3,.5,-.2,.8,1.5,1.25].map(v => expect.closeTo(v,5)));
    const half = samplePose(animation.keys, .5).find(k => k[0] === 0)!;
    expect(half.slice(5)).toEqual([-.15,.25,-.1,.9,1.25,1.125].map(v => expect.closeTo(v,4)));
    expect(archiveScene(project).scene.nodes[0].animation).toEqual(animation);
  });

  it('retains axis-angle rotations and discloses shear on non-aligned scale channels', async () => {
    const { project, warnings } = await scene;
    expect(warnings.join(' ')).toMatch(/shear/);
    const pose = samplePose(project.nodes[0].animation!.keys, 1).find(k => k[0] === 1)!;
    expect(pose[1]).toBeCloseTo(-Math.sin(.3/2),5);
    expect(pose[4]).toBeCloseTo(Math.cos(.3/2),5);
    expect(pose.slice(5)).toEqual([-.2,0,0,.8,1.375,1.375].map(v => expect.closeTo(v,5)));
  });
});

describe('bounded modifier evaluation', () => {
  const quad: ControlMesh = {
    vertices: [[0,0,0], [1,0,0], [1,1,0], [0,1,0]], faces: [[0,1,2,3]], slots: [3],
    weights: [[[0,1]], [[1,1]], [[1,1]], [[0,1]]],
  };
  function mod(type: string, fields: Record<string, number> = {}) {
    return {
      type: type + 'ModifierData', int: (key: string, fallback = 0) => fields[key] ?? fallback,
      floats: (key: string) => key in fields ? [fields[key]] : undefined, ref: () => undefined, string: () => '',
      embedded: () => undefined,
    } as unknown as BlendRecord;
  }
  const evaluate = (stack: BlendRecord[], warnings = new Set<string>()) =>
    applyModifiers(quad, stack, () => new Matrix4(), [], warnings);

  it('interpolates skin weights across simple subdivision and keeps material indices', () => {
    const result = evaluate([mod('Subsurf', { subdivType: 1 })]);
    expect(result.slots).toEqual([3,3,3,3]);
    expect(result.vertices.at(-1)).toEqual([.5,.5,0]);
    expect(result.weights!.at(-1)).toEqual([[0,.5],[1,.5]]);
  });

  it('welds mirror seams and smooths enabled axes only', () => {
    const mirror = evaluate([mod('Mirror', { flag: 8 })]);
    expect(mirror.vertices).toHaveLength(6);
    expect(mirror.faces).toEqual([[0,1,2,3], [3,5,4,0]]);
    const smoothed = evaluate([mod('Smooth', { flag: 2 })]);
    expect(smoothed.vertices[0]).toEqual([.125,0,0]);
  });

  it.each([['box', 24, 26], ['cylinder', 48, 38]] as const)('bevels sharp %s edges into a closed, consistently wound surface',
    (kind, vertexCount, faceCount) => {
      const input = primitiveMesh(kind);
      const warnings = new Set<string>();
      const result = applyModifiers({ ...input, slots: input.faces.map(() => 0) },
        [mod('Bevel', { value: .1, lim_flags: 8, bevel_angle: .65 })], () => new Matrix4(), [], warnings);
      expect(validateMesh(result).vertices).toHaveLength(vertexCount);
      expect(result.faces).toHaveLength(faceCount);
      expect([...warnings].join(' ')).toContain('single straight segment');
      const edges = new Set<string>();
      for (const f of result.faces) f.forEach((v,i) => {
        const w = f[(i+1) % f.length];
        if (!edges.delete(w + ':' + v)) edges.add(v + ':' + w);
      });
      expect(edges.size).toBe(0);
    });

  it('skips excessive or unknown operations without dropping earlier valid geometry', () => {
    const warnings = new Set<string>();
    const result = evaluate([mod('Triangulate'), mod('Array', { count: 0x7fffffff }), mod('GeometryNodes')], warnings);
    expect(result.faces).toHaveLength(2);
    expect(quad.faces).toHaveLength(1);
    expect([...warnings].join(' ')).toMatch(/Array was skipped.*GeometryNodes was skipped/);
  });
});
