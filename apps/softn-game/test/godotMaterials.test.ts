import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Game, materialShader, type GameHooks, type GameNode } from '@softn/game';
import { gameFiles } from '../src/bundle';
import { importGodot } from '../src/godot';
import * as images from '../src/importShader';

afterEach(() => { vi.restoreAllMocks(); });

const bytes = (text: string) => new TextEncoder().encode(text);
const fields = (node: GameNode) => Object.fromEntries(node.shader!.graph!.nodes.map(n => [n.id,n]));

function convert(type: string, settings: string) {
  const names = ['albedo','normal','light','packed','rough','metal'];
  const files = new Map(names.map((name,i) => ['images/' + name + '.png', Uint8Array.of(10+i,20+i,30+i,40+i)]));
  // Replace only the browser bitmap decoder. The importer sees a distinct
  // RGBA sample for each source so repacking can be checked byte-for-byte.
  vi.spyOn(images, 'readTexture').mockImplementation(async blob => {
    const pixel = new Uint8Array(await blob.arrayBuffer());
    return { width: 1, height: 1, rgba: btoa(String.fromCharCode(...pixel)) };
  });
  files.set('main.tscn', bytes(`[gd_scene format=3]
[ext_resource type="Material" path="res://paint/surface.tres" id="surface"]
[node name="Card" type="CSGBox3D"]
material = ExtResource("surface")`));
  files.set('paint/surface.tres', bytes(`[gd_resource type="${type}" format=3]
${names.map(n => '[ext_resource type="Texture2D" path="../images/' + n + '.png" id="' + n + '"]').join('\n')}
[resource]
${settings}`));
  return importGodot(files);
}

describe('Godot standard materials', () => {
  it('retains a simple native material when no graph is needed', async () => {
    const {project} = await convert('StandardMaterial3D','albedo_color = Color(0, 0.5, 1, 0.3)\nmetallic = 0.65\nroughness = 0.25');
    expect(project.nodes[0]).toMatchObject({ color:'#0080ff', metalness:.65, roughness:.25 });
    expect(project.nodes[0].shader).toBeUndefined();
  });

  it('shares packed channels, preserves editable linear factors and transforms the first UV set', async () => {
    const {project} = await convert('StandardMaterial3D',`albedo_texture = ExtResource("albedo")
albedo_color = Color(0.5, 0.5, 1, 0.6)
roughness_texture = ExtResource("packed")
roughness_texture_channel = 1
roughness = 0.4
metallic_texture = ExtResource("packed")
metallic_texture_channel = 2
metallic = 0.8
uv1_scale = Vector3(3, 2, 1)
uv1_offset = Vector3(0.2, 0.5, 0)
transparency = 2
alpha_scissor_threshold = 0.3`);
    const card = project.nodes[0], graph = fields(card);
    expect(images.readTexture).toHaveBeenCalledTimes(2);
    expect(card.shader!.program!.maps).toHaveLength(1);
    expect(card.shader!.program!.maps![0]!.linear).toBe(true);
    expect(card.shader!.program!.transparent).toBe(true);
    expect(graph.tint.values.A).toEqual([expect.closeTo(.214,3),expect.closeTo(.214,3),1]);
    expect(graph.uv1.values).toMatchObject({ Scale:[3,2,1], Location:[.2,-1.5,0] });
    expect(graph.roughnessFactor.links.A).toEqual({ node:'roughnessChannels', port:'Y' });
    expect(graph.metallicFactor.links.A).toEqual({ node:'roughnessChannels', port:'Z' });
    expect(graph.roughnessFactor.values.B).toBe(.4);
    expect(graph.metallicFactor.values.B).toBe(.8);
    expect(graph.opacity.links.A.port).toBe('Alpha');
    expect(graph.cutout.operation).toBe('Greater than');
    expect(graph.cutout.values.B).toBe(.3);
  });

  it('converts legacy SpatialMaterial emission, negative normals and transparent tint', async () => {
    const {project} = await convert('SpatialMaterial',`flags_transparent = true
albedo_color = Color(1, 0, 0, 0.4)
normal_enabled = true
normal_texture = ExtResource("normal")
normal_scale = -0.7
emission_enabled = true
emission = Color(0, 1, 1, 1)
emission_texture = ExtResource("light")
emission_operator = 1
emission_energy = 3
texture_repeat = false
texture_filter = 0`);
    const card = project.nodes[0], graph = fields(card);
    expect(graph.material.values).toMatchObject({ Alpha:.4, Strength:3 });
    expect(graph.glow.operation).toBe('Multiply');
    expect(graph.normalMap.values.Strength).toBe(.7);
    expect(graph.invertNormal.values.B).toEqual([-1,-1,1]);
    expect(graph.normalSnap.operation).toBe('Snap');
    expect(graph.normalMax.operation).toBe('Minimum');
    expect(card.shader!.program!.fragment).toContain('studioNormal(');
    expect(card.shader!.program!.transparent).toBe(true);
  });

  it('fits six source maps into four sampler slots by repacking the chosen ORM channels', async () => {
    const {project} = await convert('StandardMaterial3D',`albedo_texture = ExtResource("albedo")
normal_enabled = true
normal_texture = ExtResource("normal")
emission_enabled = true
emission_texture = ExtResource("light")
ao_enabled = true
ao_texture = ExtResource("packed")
ao_texture_channel = 2
roughness_texture = ExtResource("rough")
roughness_texture_channel = 3
metallic_texture = ExtResource("metal")
metallic_texture_channel = 0
metallic = 1`);
    const {texture,maps} = project.nodes[0].shader!.program!;
    expect([texture,...maps!].map(t => t!.linear)).toEqual([false,true,false,true]);
    expect(Array.from(atob(maps![2]!.rgba),c=>c.charCodeAt(0))).toEqual([33,44,15,255]);
    expect(fields(project.nodes[0]).occlusion.image).toBe(3);
  });

  it('keeps the object and tint when a local texture is missing', async () => {
    const {project,warnings} = await convert('StandardMaterial3D','albedo_texture = ExtResource("absent")\nalbedo_color = Color(1,0,0,1)');
    expect(project.nodes[0].color).toBe('#ff0000');
    expect(warnings.join(' ')).toContain('Missing or unsupported albedo texture');
  });
});

describe('Neon Run', () => {
  it.each(['scn','tscn'])('converts the %s scene and steers through six gates after recovering from a miss', async ext => {
    const zip = readFileSync(new URL('../../../examples/game-studio/Neon-Run.zip', import.meta.url));
    const files = new Map(Object.entries(unzipSync(new Uint8Array(zip))));
    vi.spyOn(images, 'readTexture').mockImplementation(async blob => {
      const view = new DataView(await blob.arrayBuffer());
      expect(view.getUint32(0)).toBe(0x89504e47);
      const width = view.getUint32(16), height = view.getUint32(20);
      return { width, height, rgba: btoa('\x7f'.repeat(width * height * 4)) };
    });
    const { project, warnings } = await importGodot(files, 'Neon-Run/run.' + ext);
    expect(warnings.join(' ')).not.toMatch(/skipped|failed|could not load/i);
    expect(images.readTexture).toHaveBeenCalledTimes(6);
    const road = project.nodes.find(n => n.name === 'Highway')!;
    const program = road.shader!.program!;
    expect(program.texture).toMatchObject({ width:192, height:192, linear:false });
    expect(program.maps!.map(t => t!.linear)).toEqual([true,false,true]);
    expect(fields(road).uv1.values.Scale).toEqual([1,-8,1]);
    expect(materialShader(road.shader!.graph!,road.mesh?.vertices,program.texture,0,program.maps).program).toEqual(program);
    const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(String(gameFiles(project)['game.js']));
    const hooks: GameHooks = await import(/* @vite-ignore */ url);
    const game = new Game(project, hooks);
    const step = (n: number) => { for (let i=0; i<n; i++) game.step(.1); };
    const steer = (key: string) => { game.keys.add(key); step(1); game.keys.clear(); };
    try {
      game.restart();
      const gate = game.objects.get(project.nodes.find(n => n.name === 'Gate')!.id)!;
      steer(' ');
      step(8);
      expect(gate.position.x).toBeCloseTo(-2.3);
      step(22);
      expect(gate.position.x).toBeCloseTo(-2.3);
      for (const key of ['a','d','d','a','a']) {
        const prior = gate.position.x;
        steer(key);
        for (let i=0; i<25 && gate.visible && gate.position.x === prior; i++) step(1);
      }
      expect(gate.visible).toBe(false);
      game.restart();
      expect(gate.visible).toBe(true);
      expect(gate.position.x).toBe(0);
    } finally { game.dispose(); }
  });
});
