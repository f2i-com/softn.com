/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { archiveScene } from '@softn/game';
import { importBlender } from '../src/blender';
import { importGodot } from '../src/godot';
import { unzipProject } from '../src/projectFiles';

it('transfers the focus plane from the Blender carnival camera through export',async()=>{
  const bytes=Uint8Array.from(readFileSync(new URL('../../../examples/game-studio/Clockwork-Carnival.blend',import.meta.url)));
  const {project,warnings}=await importBlender('Clockwork-Carnival.blend',bytes);
  expect(project.lens?.focusDistance,warnings.join('\n')).toBeCloseTo(21.359,3);
  expect(archiveScene(project).scene.lens?.aperture).toBeCloseTo(10);
});

it('keeps a Godot camera focus interval and environment adjustments together',async()=>{
  const source=`[gd_scene format=3]
[sub_resource type="Environment" id="env"]
tonemap_mode = 3
tonemap_exposure = 0.5
adjustment_enabled = true
adjustment_saturation = 1.4
adjustment_contrast = 1.2
ssr_enabled = true
ssao_enabled = true
ssao_radius = 1.3
volumetric_fog_enabled = true
volumetric_fog_density = 0.035
volumetric_fog_albedo = Color(1, 0, 0, 1)
volumetric_fog_length = 30
[sub_resource type="CameraAttributesPractical" id="focus"]
dof_blur_far_enabled = true
dof_blur_far_distance = 13.0
dof_blur_near_enabled = true
dof_blur_near_distance = 7.0
dof_blur_amount = 0.5
[sub_resource type="BoxMesh" id="box"]
[node name="Root" type="Node3D"]
[node name="Scene" type="WorldEnvironment" parent="."]
environment = SubResource("env")
[node name="View" type="Camera3D" parent="."]
attributes = SubResource("focus")
[node name="Crate" type="MeshInstance3D" parent="."]
mesh = SubResource("box")`;
  const {project}=await importGodot(unzipProject(zipSync({'view.tscn':strToU8(source)})));
  expect(project.lens).toMatchObject({aperture:12,focusRange:3,focusDistance:10,
    reflections:.45,occlusionRadius:1.3,mist:.035,mistColor:'#ff0000',mistDistance:30,
    filmic:true,contrast:1.2,saturation:1.4,exposure:-1});
});

it('reads packed environment textures, Background power and world mapping from Blender',async()=>{
  const bytes=Uint8Array.from(readFileSync(new URL('../../../examples/game-studio/Solarium.blend',import.meta.url)));
  const {project,warnings}=await importBlender('Solarium.blend',bytes);
  expect(project.environment?.preset,warnings.join('\n')).toBe('custom');
  expect(project.environment?.rotation).toBeCloseTo(-20);
  expect(project.environment?.intensity).toBeCloseTo(.83);
  expect(project.environment?.rgbe).toHaveLength(699052);
  expect(project.sun).toBe(0);
  expect(project.nodes.find(n=>n.name==='Silver')?.metalness).toBeCloseTo(.98);
});

function environment(source:string, hdr?:Uint8Array) {
  const contents='[gd_scene format=3]\n'+source+'\n[sub_resource type="Environment" id="3"]\n'+
    'sky = SubResource("2")\nbackground_mode = 2\nsky_rotation = Vector3(0,1.570796,0)\n'+
    'background_energy_multiplier = 0.6\nssao_enabled = true\nssao_intensity = 1.25\n'+
    '[sub_resource type="SphereMesh" id="4"]\n[node name="Test" type="Node3D"]\n'+
    '[node name="Sky" type="WorldEnvironment" parent="."]\nenvironment = SubResource("3")\n'+
    '[node name="Ball" type="MeshInstance3D" parent="."]\nmesh = SubResource("4")\n';
  return importGodot(unzipProject(zipSync({'main.tscn':strToU8(contents),...hdr && {'sun.hdr':hdr}})));
}
const panorama='[ext_resource type="Texture2D" id="1" path="res://sun.hdr"]\n'+
  '[sub_resource type="PanoramaSkyMaterial" id="1"]\npanorama = ExtResource("1")\nenergy_multiplier = 2\n'+
  '[sub_resource type="Sky" id="2"]\nsky_material = SubResource("1")';

it('resolves a Godot Sky through a material and local archive file',async()=>{
  const hdr=new Uint8Array([...strToU8('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n'),244,5,0,131,255,64,7,129]);
  const {project,warnings}=await environment(panorama,hdr);
  expect(project.environment,warnings.join('\n')).toMatchObject({background:true,preset:'custom',intensity:1.2});
  expect(project.environment?.rotation).toBeCloseTo(90);
  expect(project.occlusion).toBe(1.25);
  expect(atob(archiveScene(project).assets['environment.rgbe']).charCodeAt(3)).toBe(131);
});

it('keeps objects editable when a Godot panorama is missing or invalid',async()=>{
  for (const hdr of [undefined,new Uint8Array(8)]) {
    const {project,warnings}=await environment(panorama,hdr);
    expect(project.environment).toBeUndefined();
    expect(project.nodes[0].name).toBe('Ball');
    expect(warnings.join(' ')).toMatch(/Sky skipped/);
  }
});

it('bakes distinct upper and lower colours in Godot procedural skies',async()=>{
  const {project}=await environment('[sub_resource type="ProceduralSkyMaterial" id="1"]\n'+
    'sky_top_color = Color(1,0,0,1)\nground_bottom_color = Color(0,0,1,1)\n'+
    '[sub_resource type="Sky" id="2"]\nsky_material = SubResource("1")');
  const data=atob(project.environment!.rgbe!);
  expect(data.charCodeAt(0)).toBeGreaterThan(data.charCodeAt(2));
  expect(data.charCodeAt(data.length-2)).toBeGreaterThan(data.charCodeAt(data.length-4));
});
