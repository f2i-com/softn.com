import { expect, it } from 'vitest';
import { archiveScene } from '@softn/game';
import { importGodot } from '../src/godot';

const convert = (extra: string) => importGodot(new Map([['test.tscn',new TextEncoder().encode(`[gd_scene format=3]
[sub_resource type="Environment" id="sky"]
background_color = Color(0,0.5,0,1)
ambient_light_energy = 0.22
glow_enabled = true
glow_intensity = 0.35
fog_enabled = true
fog_light_color = Color(0,0,1,1)
fog_density = 0.042
[node name="World" type="Node3D"]
[node name="Env" type="WorldEnvironment" parent="."]
environment = SubResource("sky")
[node name="Cube" type="CSGBox3D" parent="."]
[node name="Pivot" type="Node3D" parent="."]
position = Vector3(1,2,0)
rotation_degrees = Vector3(0,90,0)
${extra}`)]]));

it('preserves Godot ortho projection, parented lamps, shadows and world effects through export', async () => {
  const {project} = await convert(`[node name="Top" type="Camera3D" parent="Pivot"]
position = Vector3(0,0,8)
projection = 1
size = 4.2
[node name="Lamp" type="SpotLight3D" parent="Pivot"]
position = Vector3(0,0,3)
light_color = Color(1,0,0,1)
light_energy = 32
spot_angle = 41
spot_range = 12
shadow_enabled = true
[node name="Glow" type="OmniLight3D" parent="."]
omni_range = 8
[node name="Sunlight" type="DirectionalLight3D" parent="."]
rotation_degrees = Vector3(-90,0,0)`);
  const {scene} = archiveScene(project);
  expect(scene).toMatchObject({sun:0,fill:0.22,bloom:0.35,background:'#008000',fog:{color:'#0000ff',density:0.042}});
  expect(scene.camera?.orthoHeight).toBe(4.2);
  expect(scene.camera?.position[0]).toBeCloseTo(9);
  const [spot,bulb,key] = scene.lights!;
  expect(spot).toMatchObject({type:'spot',color:'#ff0000', intensity:32,angle:41,range:12,shadow:true});
  expect(spot.position[0]).toBeCloseTo(4);
  expect(spot.target[0]).toBeCloseTo(1);
  expect(bulb).toMatchObject({type:'point',range:8});
  expect(key.position[1]).toBeCloseTo(12);
});

it('maps Godot rigid-body axis locks and static conveyor velocities',async () => {
  const {project} = await convert(`[node name="Ball" type="RigidBody3D" parent="."]
axis_lock_linear_z = true
axis_lock_angular_x = true
[node name="Skin" type="CSGSphere3D" parent="Ball"]
[node name="Belt" type="StaticBody3D" parent="."]
constant_linear_velocity = Vector3(3,0,0)
constant_angular_velocity = Vector3(0,2,0)
[node name="Platform" type="CSGBox3D" parent="Belt"]`);
  expect(project.nodes[1].body).toMatchObject({lockLinearAxes:[false,false,true],lockAngularAxes:[true,false,false]});
  expect(project.nodes[2].body).toMatchObject({surfaceVelocity:[3,0,0],surfaceAngularVelocity:[0,2,0]});
});
