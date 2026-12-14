import { describe, expect, it } from 'vitest';
import { Game } from '@softn/game';
import { importGodot } from '../src/godot';
import rail from './fixtures/godot-physics/rail.tscn?raw';
import packed from './fixtures/godot-physics/rail.scn?url&inline';

// The original fixture was saved in both formats by Godot 4.5.1. With no
// gravity and velocity +8, the pod stops at x=1. Swapping A and B gives 2.5.
const bytes = (s: string) => new TextEncoder().encode(s);
function convert(scene: string | Uint8Array) {
  return importGodot(new Map([
    ['project.godot', bytes('[physics]\n3d/default_gravity=0')],
    typeof scene === 'string' ? ['rail.tscn', bytes(scene)] : ['rail.scn', scene],
  ]));
}

describe('Godot moving bodies and constraints', () => {
  it('recovers multiple shapes in visual space and adjusts the joint anchor to the compound center', async () => {
    const source = rail.replace('linear_velocity = Vector3(8, 0, 0)', 'gravity_scale = -0.25')
      .replace('[node name="Track"', '[node name="Bar" type="CollisionShape3D" parent="Rider"]\n' +
        'shape = SubResource("BoxShape3D_d273v")\nposition = Vector3(1.5,0,0)\nrotation_degrees = Vector3(0,0,90)\n' +
        'scale = Vector3(0.5,1,1)\n\n[node name="Track"');
    const { project, warnings } = await convert(source);
    expect(warnings).toEqual([]);
    const pod = project.nodes[0];
    expect(pod.body?.gravityScale).toBe(-.25);
    expect(pod.body?.colliders).toMatchObject([
      { shape: 'capsule', radius: .3, height: expect.closeTo(1.8) },
      { shape: 'box', offset: [1.5,0,0], rotation: [expect.closeTo(0),expect.closeTo(0),expect.closeTo(90)],
        size: [expect.closeTo(3.5),expect.closeTo(.2),1] },
    ]);
    expect(pod.body?.joint?.anchor?.[0]).toBeLessThan(-.5);
    const game = new Game(project);
    expect(game.physics.overlapSphere([1.5,2,0],.1)).toEqual([pod.id]);
    expect(game.physics.overlapSphere([.8,2,0],.1)).toEqual([]);
    game.step(.1);
    expect(game.objects.get(pod.id)!.position.x).toBeCloseTo(0,5);
    game.dispose();
  });

  it('warns when more than eight parts require a fallback', async () => {
    const source = rail.replace('[node name="Track"', Array.from({ length: 8 }, (_, i) =>
      '[node name="Extra' + i + '" type="CollisionShape3D" parent="Rider"]\n' +
      'shape = SubResource("BoxShape3D_d273v")\n').join('\n') + '\n[node name="Track"');
    const { project, warnings } = await convert(source);
    expect(warnings.join(' ')).toContain('visual bounds');
    expect(project.nodes[0].body?.colliders).toBeUndefined();
  });

  it.each([
    ['text', rail, 1],
    ['binary', Uint8Array.from(atob(packed.split(',')[1]), c => c.charCodeAt(0)), 1],
    ['reversed', rail.replace('node_a', 'node_other').replace('node_b', 'node_a').replace('node_other', 'node_b'), 2.5],
  ] as const)('matches measured Godot travel for the %s rail', async (_, scene, stop) => {
    const { project, warnings } = await convert(scene);
    expect(warnings).toEqual([]);
    const [pod, base] = project.nodes;
    expect(base.body).toMatchObject({ shape: 'box', type: 'kinematic' });
    expect(pod.body).toMatchObject({ shape: 'capsule', type: 'dynamic', capsuleRadius: expect.closeTo(.3),
      joint: { type: 'slider', target: base.id, anchor: [0, -.5, 0], targetAnchor: [0, .5, 0], limits: [-1, 2.5] } });
    const game = new Game(project);
    try {
      game.restart();
      for (let i = 0; i < 45; i++) game.step(1 / 60);
      expect(game.objects.get(pod.id)?.position.x).toBeCloseTo(stop, 2);
      expect(game.physics.sliderPosition(pod.id)).toBeCloseTo(stop === 1 ? -1 : 2.5, 2);
      game.physics.setVelocity(base.id, [0, 2, 0]);
      for (let i = 0; i < 30; i++) game.step(1 / 60);
      expect(game.objects.get(pod.id)?.position.y).toBeCloseTo(2, 2);
    } finally { game.dispose(); }
  });

  it('uses the joint local X axis and a world anchor and warns about lossy slider parameters', async () => {
    const text = rail.replace('node_a = NodePath("../Rider")', '').replace('../Track', '../Rider')
      .replace('Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.5, 0)', 'Transform3D(0,-1,0, 1,0,0, 0,0,1, 0,0.5,0)');
    const { project, warnings } = await convert(text + '\nangular_limit/upper_angle = 1\nlinear_limit/damping = .2');
    const joint = project.nodes[0].body?.joint;
    expect(joint).toMatchObject({ type: 'slider', axis: [0, -1, 0], targetAnchor: [0, .5, 0] });
    expect(joint?.target).toBeUndefined();
    expect(warnings.join(' ')).toMatch(/lock rotation.*damping/);
  });

  it('keeps scaled collider-only capsules and handles mesh-only kinematic bodies', async () => {
    const { project, warnings } = await convert(`[gd_scene format=3]
[sub_resource type="CapsuleShape3D" id="hit"]
radius = .2
[sub_resource type="CapsuleMesh" id="pod"]
[node name="Root" type="Node3D"]
[node name="Zone" type="Area3D" parent="."]
[node name="Shape" type="CollisionShape3D" parent="Zone"]
scale = Vector3(2,2,2)
shape = SubResource("hit")
[node name="Frozen" type="RigidBody3D" parent="."]
freeze = true
freeze_mode = 1
[node name="Pod" type="MeshInstance3D" parent="Frozen"]
mesh = SubResource("pod")`);
    expect(project.nodes[0].body).toMatchObject({ type: 'kinematic', shape: 'capsule', capsuleRadius: .5 });
    expect(project.nodes[1].body).toMatchObject({ sensor: true, shape: 'capsule', capsuleRadius: .4 });
    expect(warnings.join(' ')).toContain('missing collision shapes');
  });

  it('aligns the local collider axis with legacy Godot 3 capsule geometry', async () => {
    const { project, warnings } = await convert(`[gd_scene format=2]
[sub_resource type="CapsuleShape" id=1]
height = 3
[sub_resource type="CapsuleMesh" id=2]
mid_height = 3
[node name="Old" type="RigidBody"]
mode = 3
[node name="Shape" type="CollisionShape" parent="."]
shape = SubResource(1)
[node name="Pod" type="MeshInstance" parent="."]
mesh = SubResource(2)`);
    expect(warnings).toEqual([]);
    const [pod] = project.nodes;
    expect(pod.body).toMatchObject({ type: 'kinematic', shape: 'capsule', capsuleRadius: 1 });
    expect(pod.rotation[0]).toBeCloseTo(90);
    expect(Math.max(...pod.mesh!.vertices.map(v => v[1]))).toBeCloseTo(2.5);
  });
});
