import { describe, expect, it } from 'vitest';
import { Game, type GameHooks } from '@softn/game';
import { importGodot } from '../src/godot';
import { gameFiles } from '../src/bundle';

const code = `extends Node3D
@onready var mover: Node3D = $Mover
@onready var lamp = get_node("Ring/Lamp")
var counter = 0
func _ready():
    lamp.hide()
    for i in range(6):
        if i == 1:
            continue
        if i == 4:
            break
        counter += i
    mover.position.y = counter

func _process(dt):
    var strength = Input.get_action_strength("ui_right")
    move_to(Vector3(3.0, 0.0, 4.0), strength * dt)
    if Input.is_action_just_released("ui_right"):
        $Ring/Lamp.show()
        get_node("Ring/Lamp").rotate_y(0.5)
    lamp.position.x = mover.position.distance_to(Vector3.ZERO)

func move_to(direction: Vector3, delta: float) -> void:
    mover.position += step_for(direction, delta)
    lamp.position.z = direction.dot(Vector3.FORWARD)

func step_for(direction: Vector3, delta: float) -> Vector3:
    if direction.length() < 0.01:
        return Vector3.ZERO
    return direction.normalized() * delta * 10.0`;
const shader = `shader_type spatial;
render_mode world_vertex_coords;
group_uniforms Lighting;
uniform mat3 palette = mat3(1.0);
uniform ivec2 cells = ivec2(3, 5);
uniform bvec2 flags = bvec2(true, false);
instance uniform float glow = 0.4;
varying flat int column;
void vertex() {
    column = VERTEX_ID % cells.y;
    VERTEX.y += glow * sin(TIME + NODE_POSITION_WORLD.x);
}
void fragment() {
    vec3 color = vec3(0.0);
    for (int i = 0; i < 3; ++i) {
        color += palette[i] * cos(TIME + 0.2 * float(i));
    }
    vec3 view_ray = (INV_PROJECTION_MATRIX * vec4(0., 0., 1., 1.)).xyz;
    float facing = dot(CAMERA_DIRECTION_WORLD, normalize(MODEL_NORMAL_MATRIX * NORMAL));
    ALBEDO = abs(color) * (0.5 + abs(facing));
    EMISSION = flags.x ? vec3(float(column) * glow + view_ray.x) : vec3(0.);
}`;
const scene = `[gd_scene format=3]
[ext_resource type="Script" path="res://play.gd" id="1"]
[ext_resource type="Shader" path="res://cells.gdshader" id="2"]
[sub_resource type="ShaderMaterial" id="panel"]
shader = ExtResource("2")
shader_parameter/palette = Basis(1, 2, 3, 4, 5, 6, 7, 8, 9)
[node name="Group" type="Node3D"]
script = ExtResource("1")
[node name="Mover" type="CSGBox3D" parent="."]
material = SubResource("panel")
instance_shader_parameters/glow = 0.8
[node name="Ring" type="Node3D" parent="."]
[node name="Lamp" type="CSGSphere3D" parent="Ring"]`;

function convert(script = code, material = shader) {
  const selection = { 'main.tscn': scene, 'play.gd': script, 'cells.gdshader': material };
  return importGodot(new Map(Object.entries(selection).map(([name, source]) => [name, new TextEncoder().encode(source)])));
}

describe('Godot gameplay translation', () => {
  it('runs helper calls, bounded loops, input edges and named child operations on independent objects', async () => {
    const { project, warnings } = await convert();
    expect(warnings.join(' ')).not.toMatch(/skipped|failed/);
    const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(String(gameFiles(project)['game.js']));
    const hooks: GameHooks = await import(/* @vite-ignore */ url);
    const game = new Game(project, hooks);
    try {
      const mover = game.objects.get('Mover_1')!;
      const lamp = game.objects.get('Lamp_2')!;
      game.restart();
      expect(lamp.visible).toBe(false);
      expect(mover.position.y).toBe(5);
      game.keys.add('d');
      game.step(.1);
      expect(mover.position.x).toBeCloseTo(.6);
      expect(mover.position.z).toBeCloseTo(.8);
      expect(lamp.position.x).toBeCloseTo(Math.sqrt(26));
      expect(lamp.position.z).toBeCloseTo(-4);
      game.keys.clear();
      game.step(.1);
      game.step(.1);
      expect(lamp.visible).toBe(true);
      expect(lamp.rotation.y).toBeCloseTo(.5);
      game.restart();
      expect(mover.position.y).toBe(5);
      expect(lamp.visible).toBe(false);
    } finally { game.dispose(); }
  });

  it('preserves typed uniforms and world-space built-ins while isolating loop control', async () => {
    const { project } = await convert();
    const program = project.nodes[0].shader?.program;
    expect(program?.uniforms).toMatchObject({
      gd_palette_col0: [1, 4, 7], gd_palette_col1: [2, 5, 8], gd_palette_col2: [3, 6, 9],
      gd_cells: [3, 5], gd_flags: [1, 0], gd_glow: .8,
    });
    expect(program?.vertex).toContain('flat out int column;');
    expect(program?.vertex).toContain('modelMatrix * vec4(position');
    expect(program?.fragment).toContain('inverse(projectionMatrix)');
    expect(program?.fragment).toContain('gdLoop0 < 3');
    expect(program?.fragment).toContain('int i = 0 + gdLoop0;');
    expect(program?.fragment).toContain('bvec2(gd_flags).x');
  });

  it('limits work across non-recursive helper calls made from separate loops', async () => {
    const result = await convert(`@onready var mover = $Mover
func _ready():
    for i in range(64):
        many()
func many():
    for i in range(64):
        mover.position.x += 1`);
    expect(result.project.code).toBeUndefined();
    expect(result.warnings.join(' ')).toContain('execution limit');
  });

  it.each([
    'func _ready():\n    recur()\nfunc recur():\n    recur()',
    'func _ready():\n    a()\nfunc a():\n    b()\nfunc b():\n    a()',
    'func _ready():\n    for i in range(65):\n        pass',
    'func _ready():\n    for i in range(8):\n        i = 0',
    'func _ready():\n    for i in range(64):\n        for j in range(64):\n            pass',
    'func _ready():\n    get_node("../Outside").show()',
    'func _ready():\n    $Mover.constructor(this)',
    'func _ready():\n    $Mover.position.x = window.alert(2)',
    'func _ready():\n    step()\nfunc step() -> float:\n    if true:\n        return 42',
    'func _ready():\n    $Mover.position.x = unsafe()\nfunc unsafe() -> float:\n    return eval("a")',
  ])('skips invalid controller %s', async source => {
    const result = await convert('@onready var node = $Mover\n' + source);
    expect(result.project.code).toBeUndefined();
    expect(result.warnings.join(' ')).toContain('GDScript skipped');
  });

  it.each([
    'for (;;) {}',
    'for (int i=0; i<128; ++i) {}',
    'for (int i=0; i<10; --i) {}',
    'for (int i=0; i<int(TIME); ++i) {}',
    'for (int i=0; i<2; ++i) { for (int j=0; j<2; ++j) {} }',
    'for (int i=0; i<2; ++i) { gdLoop0 = 0; }',
    'while (true) {}',
  ])('rejects an unsafe shader loop %s', async loop => {
    const result = await convert(code, 'shader_type spatial; void fragment() {' + loop + '}');
    expect(result.project.nodes[0].shader).toBeUndefined();
    expect(result.warnings.join(' ')).toContain('Shader conversion failed');
  });
});
