import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateProject } from '@softn/game';
import { godotScenes, importGodot } from '../src/godot';

const bytes = (text: string) => new TextEncoder().encode(text);
const files = (entries: Record<string, string>) =>
  new Map(Object.entries(entries).map(([key, text]) => [key, bytes(text)]));

const level = `[gd_scene format=3 uid="uid://example"]
[ext_resource type="PackedScene" path="res://assets/marble.tscn" id="1"]
[sub_resource type="StandardMaterial3D" id="mat"]
albedo_color = Color(0.5, 0, 0, 1)
[node name="Main" type="Node3D"]
transform = Transform3D(0, 0, 1,
 0, 1, 0, -1, 0, 0, 5, 0, 0)
[node name="Left" parent="." instance=ExtResource("1")]
position = Vector3(-2, 1, 3)
[node name="Right" parent="." instance=ExtResource("1")]
position = Vector3(2, 1, 3)
[node name="Ball" parent="Right" index="0"]
material_override = SubResource("mat")
[node name="Camera" type="Camera3D" parent="."]
position = Vector3(0, 0, 8)
current = true`;

const marble = `[gd_scene format=3]
[ext_resource type="Material" path="res://assets/blue.tres" id="1"]
[sub_resource type="SphereMesh" id="mat"]
material = ExtResource("1")
[sub_resource type="SphereShape3D" id="hit"]
[sub_resource type="PhysicsMaterial" id="rubber"]
bounce = 0.85
[node name="Marble" type="RigidBody3D"]
mass = 3
linear_velocity = Vector3(1, 2, 3)
physics_material_override = SubResource("rubber")
[node name="Ball" type="MeshInstance3D" parent="."]
mesh = SubResource("mat")
[node name="Hit" type="CollisionShape3D" parent="."]
shape = SubResource("hit")`;

const project = {
  'Example/project.godot': `config_version=5
[application]
config/name="Marbles ; 3D"
run/main_scene="uid://example"
[physics]
3d/default_gravity = 18`,
  'Example/levels/test.tscn': level,
  'Example/assets/marble.tscn': marble,
  'Example/assets/blue.tres': `[gd_resource type="StandardMaterial3D" format=3]
[resource]
albedo_color = Color(0, 0.5, 1, 1)
roughness = 0.17
metallic = 0.45`,
};

afterEach(() => vi.unstubAllGlobals());

describe('Godot scene import', () => {
  it('resolves main scene UIDs, repeated packed scenes, overrides, material scopes and camera transforms', async () => {
    const selection = files(project);
    expect(godotScenes(selection)).toEqual(['Example/levels/test.tscn', 'Example/assets/marble.tscn']);
    const { project: result, warnings } = await importGodot(selection);
    expect(result.name).toBe('Marbles ; 3D');
    expect(result.physics).toEqual({ gravity: 18, floor: null });
    expect(result.camera?.position).toEqual([13, 0, 0]);
    expect(result.camera?.target).toEqual([0, 0, 0]);
    expect(warnings.join(' ')).toMatch(/camera/);
    const [a, b] = result.nodes;
    expect(a).toMatchObject({
      position: [8, 1, 2], color: '#0080ff', kind: 'sphere', metalness: 0.45, roughness: 0.17,
      body: { type: 'dynamic', mass: 3, shape: 'sphere', restitution: 0.85, velocity: [1, 2, 3] },
    });
    expect(a.rotation[1]).toBeCloseTo(90);
    expect(b).toMatchObject({ position: [8, 1, -2], color: '#800000' });
    expect(b.id).not.toBe(a.id);
    expect(validateProject(JSON.parse(JSON.stringify(result)))).toEqual(result);
    const child = await importGodot(selection, 'Example/assets/marble.tscn');
    expect(child.project.nodes).toHaveLength(1);
    expect(child.warnings).toEqual([]);
  });

  it('recognizes loose individually-selected files and scene paths from project.godot', async () => {
    const selection = files({
      'project.godot': '[application]\nrun/main_scene="res://levels/test.tscn"',
      'test.tscn': level,
      'marble.tscn': marble,
      'blue.tres': project['Example/assets/blue.tres'],
    });
    expect(godotScenes(selection)[0]).toBe('test.tscn');
    expect((await importGodot(selection)).project.nodes[0].color).toBe('#0080ff');
  });

  it('converts Godot 3 numeric resource IDs, scoped static colliders and inherited visibility', async () => {
    const { project: result } = await importGodot(files({ 'floor.tscn': `[gd_scene load_steps=4 format=2]
[sub_resource type="CubeMesh" id=1]
size = Vector3( 4, 1, 9 )
[sub_resource type="BoxShape" id=2]
extents = Vector3( 2, 0.5, 4.5 )
[node name="Floor" type="StaticBody"]
transform = Transform( 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -2, 0 )
visible = false
[node name="Box" type="MeshInstance" parent="."]
mesh = SubResource( 1 )
[node name="Hit" type="CollisionShape" parent="."]
shape = SubResource( 2 )` }));
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0]).toMatchObject({ kind: 'box', hidden: true, position: [0, -2, 0],
      scale: [4, 1, 9], role: 'solid', body: { type: 'static', shape: 'box' } });
  });

  it('imports OBJ without automatic resizing and skips unsupported code and remote files', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { project: result, warnings } = await importGodot(files({
      'demo.tscn': `[gd_scene format=3]
[ext_resource type="ArrayMesh" path="res://triangle.obj" id="1"]
[ext_resource type="Script" path="res://logic.gd" id="2"]
[ext_resource type="PackedScene" path="https://example.invalid/asset.glb" id="3"]
[node name="Surface" type="MeshInstance3D"]
script = ExtResource("2")
mesh = ExtResource("1")
[node name="Other" parent="." instance=ExtResource("3")]
[connection signal="ready" from="." to="." method="_ready"]`,
      'logic.gd': 'extends Node3D\nfunc _ready(): print("test")',
      'triangle.obj': 'v 0 0 0\nv 30 0 0\nv 0 0 5\nf 1 2 3',
    }));
    expect(result.nodes[0].mesh?.vertices[1]).toEqual([30, 0, 0]);
    expect(result.code).toBeUndefined();
    expect(warnings.join(' ')).toMatch(/signals?.*Missing file.*GDScript/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('embeds glTF and resolves the correct sidecar relative to the model', async () => {
    // Node lacks the DOM progress event used by Three.js FileLoader.
    vi.stubGlobal('ProgressEvent', Event);
    const selection = files({
      'root/world.tscn': `[gd_scene format=3]
[ext_resource type="PackedScene" path="models/tri.gltf" id="1"]
[node name="Tri" instance=ExtResource("1")]`,
      'root/models/tri.gltf': JSON.stringify({
        asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, count: 3, componentType: 5126, type: 'VEC3', min: [0, 0, 0], max: [3, 1, 0] }],
        bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36, uri: '../shared/triangle.bin' }],
      }),
      'root/unrelated/triangle.bin': 'wrong',
    });
    selection.set('root/shared/triangle.bin', new Uint8Array(new Float32Array([0, 0, 0, 3, 0, 0, 0, 1, 0]).buffer));
    const { project: result, warnings } = await importGodot(selection);
    expect(result.nodes[0].model?.source).toContain('data:application/octet-stream;base64,');
    expect(result.nodes[0].model?.size).toEqual([3, 1, 0]);
    expect(warnings).toEqual([]);
  });

  it('keeps collider-only sensors and preserves collision offsets independently of the visual', async () => {
    const { project: result, warnings } = await importGodot(files({ 'area.tscn': `[gd_scene format=3]
[sub_resource type="BoxMesh" id="box"]
[sub_resource type="BoxShape3D" id="solid"]
[sub_resource type="SphereShape3D" id="sensor"]
radius = 2
[node name="Wall" type="StaticBody3D"]
[node name="Shape" type="CollisionShape3D" parent="."]
position = Vector3(2, 0, 0)
shape = SubResource("solid")
[node name="Block" type="MeshInstance3D" parent="."]
mesh = SubResource("box")
[node name="Zone" type="Area3D" parent="."]
collision_layer = 4
collision_mask = 5
[node name="Sensor" type="CollisionShape3D" parent="Zone"]
shape = SubResource("sensor")` }));
    expect(result.nodes[1]).toMatchObject({ kind: 'sphere', scale: [4, 4, 4],
      body: { sensor: true, shape: 'sphere', layer: 3, mask: 5 } });
    expect(result.nodes[0].body?.colliders).toMatchObject([{ shape: 'box', offset: [2, 0, 0], size: [1, 1, 1] }]);
    expect(warnings.join(' ')).toContain('visible');
  });

  it('imports native primitive dimensions and editable plane, capsule and torus surfaces', async () => {
    const { project: result } = await importGodot(files({ 'meshes.tscn': `[gd_scene format=3]
[sub_resource type="PlaneMesh" id="floor"]
size = Vector2(40, 20)
[sub_resource type="CapsuleMesh" id="pill"]
[sub_resource type="TorusMesh" id="ring"]
[sub_resource type="CylinderMesh" id="cone"]
top_radius = 0
[node name="Meshes" type="Node3D"]
[node name="Plane" type="MeshInstance3D" parent="."]
mesh = SubResource("floor")
[node name="Pill" type="MeshInstance3D" parent="."]
mesh = SubResource("pill")
[node name="Ring" type="MeshInstance3D" parent="."]
mesh = SubResource("ring")
[node name="Cone" type="MeshInstance3D" parent="."]
mesh = SubResource("cone")
[node name="Cube" type="CSGBox3D" parent="."]
size = Vector3(2, 3, 4)` }));
    expect(result.nodes.map(node => node.kind)).toEqual(['mesh', 'mesh', 'mesh', 'cone', 'box']);
    expect(result.nodes[0].mesh?.vertices[0]).toEqual([-20, 0, 10]);
    expect(result.nodes[3].scale).toEqual([1, 2, 1]);
    expect(result.nodes[4].scale).toEqual([2, 3, 4]);
  });

  it('resolves relative joint paths and converts hinge stops and motors into editable body settings', async () => {
    const result = await importGodot(files({ 'swing.tscn': `[gd_scene format=3]
[sub_resource type="BoxMesh" id="box"]
[node name="World" type="Node3D"]
[node name="Weight" type="RigidBody3D" parent="."]
position = Vector3(1, 0, 0)
[node name="Cube" type="MeshInstance3D" parent="Weight"]
mesh = SubResource("box")
[node name="Axle" type="HingeJoint3D" parent="."]
node_a = NodePath("../Weight")
angular_limit/enable = true
angular_limit/upper = 0.785398163
motor/enable = true
motor/target_velocity = 4
[node name="Bad" type="PinJoint3D" parent="."]
node_a = NodePath("../Missing")` }));
    const joint = result.project.nodes[0].body!.joint!;
    expect(joint).toMatchObject({ type: 'hinge', axis: [0,0,1], anchor: [-1,0,0], targetAnchor: [0,0,0], motorSpeed: 4 });
    expect(joint.limits![1]).toBeCloseTo(45);
    expect(result.warnings.join(' ')).toMatch(/Bad joint skipped/);
  });

  it('rejects cycles, invalid text and unsupported scenes', async () => {
    await expect(importGodot(files({ 'cycle.tscn': `[gd_scene format=3]
[ext_resource type="PackedScene" path="res://cycle.tscn" id="1"]
[node name="Root" instance=ExtResource("1")]` }))).rejects.toThrow(/Circular/);
    await expect(importGodot(files({ 'bad.tscn': '[gd_scene format=3' }))).rejects.toThrow(/Unclosed/);
    await expect(importGodot(files({ 'level.scn': 'binary' }))).rejects.toThrow(/\.scn/);
    await expect(importGodot(files({ '2d.tscn': '[gd_scene format=3]\n[node name="Panel" type="Node2D"]' })))
      .rejects.toThrow(/No supported 3D objects/);
  });
});
