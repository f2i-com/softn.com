/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { archiveScene, validateProject } from '@softn/game';
import { importGodot } from '../src/godot';
import * as textures from '../src/importShader';

const source = readFileSync(new URL('./fixtures/Screen-read.tscn',import.meta.url),'utf8');
const convert = (text: string) => importGodot(new Map([
  ['main.tscn',new TextEncoder().encode(text)],
  ['photo.png',new Uint8Array([1])],
]));

it('converts Godot screen samplers and preserves the scene-colour pass in an archive', async () => {
  for (const input of [source,source.replace(/uniform sampler2D.*;/,'').replace('textureLod(screen','textureLod(SCREEN_TEXTURE')]) {
    const { project,warnings } = await convert(input);
    expect(warnings.join(' ')).toContain('opaque scene');
    const p = archiveScene(validateProject(project)).scene.nodes[2].shader!.program!;
    expect(p.sceneColor).toBe(true);
    expect(p.fragment).toContain('textureLod(softnSceneColor, (gl_FragCoord.xy / softnViewport)');
    expect(p.texture).toBeUndefined();
  }
});

it('keeps four local samplers alongside the screen texture and rejects a fifth', async () => {
  const image = vi.spyOn(textures,'readTexture').mockResolvedValue({width:1,height:1,rgba:'/////w=='});
  try {
    const withMaps = (count: number) => {
      const keys = Array.from({length:count},(_,i) => 'layer'+i);
      return source.replace('[sub_resource', '[ext_resource type="Texture2D" path="res://photo.png" id="photo"]\n[sub_resource')
        .replace('void fragment()', keys.map((k,i) => `uniform sampler2D ${k}${i===1?' : hint_normal':''};`).join('\n')+'\nvoid fragment()')
        .replace('shader = SubResource("view")',s => s+'\n'+keys.map(k => 'shader_parameter/'+k+' = ExtResource("photo")').join('\n'));
    };
    const { project } = await convert(withMaps(4));
    const p = project.nodes[2].shader!.program!;
    expect(p.sceneColor).toBe(true);
    expect(p.maps).toHaveLength(3);
    expect(p.maps?.[0]?.linear).toBe(true);
    expect(p.fragment).toContain('uniform sampler2D imageMap3;');
    expect(image).toHaveBeenCalledTimes(4);
    expect((await convert(withMaps(5))).warnings.join(' ')).toContain('four local image samplers');
  } finally { image.mockRestore(); }
});

it('reports unsupported depth reads instead of binding them to colour', async () => {
  const { project,warnings } = await convert(source.replace('hint_screen_texture','hint_depth_texture'));
  expect(project.nodes[2].shader).toBeUndefined();
  expect(warnings.join(' ')).toContain('Shader conversion failed');
});
