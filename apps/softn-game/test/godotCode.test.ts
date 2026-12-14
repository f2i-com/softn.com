import { describe, expect, it } from 'vitest';
import { Game, type GameHooks } from '@softn/game';
import { gameFiles } from '../src/bundle';
import { importGodot } from '../src/godot';

const encode = (s: string) => new TextEncoder().encode(s);
function project(code: string, shaderCode: string, embedded = false) {
  const scene = `[gd_scene format=3]
${embedded ? '[sub_resource type="GDScript" id="1"]\nscript/source = ' + JSON.stringify(code) :
    '[ext_resource type="Script" path="res://rotate.gd" id="1"]'}
[ext_resource type="Shader" path="res://glass.gdshader" id="2"]
[sub_resource type="ShaderMaterial" id="metal"]
shader = ExtResource("2")
shader_parameter/pulse = 0.3
shader_parameter/tint = Color(1, 0.5, 0.25, 1)
[node name="Spinner" type="CSGBox3D"]
script = ${embedded ? 'Sub' : 'Ext'}Resource("1")
material = SubResource("metal")
speed = 2.0`;
  return importGodot(new Map([['rotate.gd', encode(code)], ['glass.gdshader', encode(shaderCode)],
    ['main.tscn', encode(scene)]]));
}
const shader = `shader_type spatial;
render_mode unshaded;
uniform float pulse : hint_range(0.0, 1.0) = 0.8;
uniform vec4 tint : source_color = vec4(1.0);
varying float rate;
float twice(float x) { return x * 2.0; }
void vertex() {
    rate = sin(twice(TIME) + UV.y);
    if (rate > 0.0) { VERTEX.x += rate * pulse; }
}
void fragment() {
    ALBEDO = tint.rgb * rate;
    ALPHA = 0.8;
}`;
const script = `extends Node3D
@export var speed: float = 0.5
var elapsed := 0.0
func _ready() -> void:
    position = Vector3(0, 2, 0)
    rotation_degrees.y = 90.0

func _physics_process(delta: float):
    var direction = Input.get_axis("ui_left", "ui_right")
    position += Vector3.RIGHT * direction * delta

func _process(delta):
    if Input.is_action_just_pressed("ui_accept"):
        hide()
    elif elapsed > 1.0:
        show()
    else:
        pass
    elapsed += delta
    rotate_y(speed * delta)
    position.y = 2.0 + sin(elapsed)`;

describe('Godot code conversion', () => {
  it.each([false, true])('translates state, actions, callbacks and vectors into the exported JS (inline %s)', async embedded => {
    const { project: converted, warnings } = await project(script, shader, embedded);
    expect(warnings.join(' ')).not.toMatch(/skipped|failed/i);
    const files = gameFiles(converted) as Record<string, string>;
    expect(files['game.js']).toEqual(converted.code);
    expect(files['game.js']).toContain('let v_speed = 2');
    const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(files['game.js']);
    const hooks: GameHooks = await import(/* @vite-ignore */ url);
    const game = new Game(converted, hooks);
    const self = game.objects.get('Spinner_1')!;
    try {
      game.restart();
      expect(self.position.y).toBe(2);
      expect(self.rotation.y).toBeCloseTo(Math.PI / 2);
      game.keys.add('arrowright');
      game.keys.add(' ');
      game.step(.1);
      expect(self.position.x).toBeCloseTo(.1);
      expect(self.position.y).toBeCloseTo(2 + Math.sin(.1));
      expect(self.rotation.y).toBeCloseTo(Math.PI / 2 + .2);
      expect(self.visible).toBe(false);
      for (let i = 0; i < 12; i++) game.step(.1);
      expect(self.visible).toBe(true);
      game.restart();
      game.step(.05);
      expect(self.position.y).toBeCloseTo(2 + Math.sin(.05));
    } finally { game.dispose(); }
  });

  it('keeps both stages, helpers, custom varyings and instance uniform overrides', async () => {
    const { project: converted } = await project(script, shader);
    const program = converted.nodes[0].shader?.program;
    expect(program?.vertex).toContain('out float rate;');
    expect(program?.vertex).toContain('sin(twice(time) + UV.y)');
    expect(program?.fragment).toContain('in float rate;');
    expect(program?.fragment).toContain('ALBEDO = gd_tint.rgb * rate;');
    expect(program?.fragment).not.toContain('VERTEX.x +=');
    expect(program?.transparent).toBe(true);
    expect(program?.uniforms.gd_pulse).toBe(.3);
    expect(program?.uniforms.gd_tint).toEqual([1, expect.closeTo(.214, 3), expect.closeTo(.051, 3), 1]);
    expect(JSON.parse(gameFiles(converted)['scene.json']).nodes[0].shader.program).toEqual(program);
  });

  it.each(['var x = window.location', 'rotate_y(1); fetch("a")', 'while true:', 'hide() # x\n    do_something()',
    'x = self.constructor.constructor', 'visible = "bad"', 'var x = 1.1.1', 'var x = ' + '0+'.repeat(200) + '0'])(
    'rejects unsupported syntax without passing through any code (%s)', async line => {
      const result = await project('func _ready():\n    ' + line, shader + '\n#define TEST 1');
      expect(result.project.code).toBeUndefined();
      expect(result.project.nodes[0].shader).toBeUndefined();
      expect(result.warnings.join(' ')).toMatch(/Shader conversion failed.*GDScript skipped.*line/);
    });
});
