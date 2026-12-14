import { describe, expect, it } from 'vitest';
import { Game, type GameHooks } from '@softn/game';
import { importGodot } from '../src/godot';
import { gameFiles } from '../src/bundle';
import config from './fixtures/godot-signals/project.godot?raw';
import receiver from './fixtures/godot-signals/receiver.gd?raw';
import relay from './fixtures/godot-signals/relay.gd?raw';
import text from './fixtures/godot-signals/relay.tscn?raw';
import binary from './fixtures/godot-signals/relay.scn?url&inline';

const bytes = (s: string) => new TextEncoder().encode(s);
function convert(script: string, scene = text) {
  return importGodot(new Map([
    ['project.godot', bytes(config)],
    ['relay.gd', bytes(script)],
    ['receiver.gd', bytes(receiver)],
    scene === binary ? ['relay.scn', Uint8Array.from(atob(binary.split(',')[1]), c => c.charCodeAt(0))] :
      ['relay.tscn', bytes(scene)],
  ]));
}

async function run(script: string, scene = text) {
  const { project, warnings } = await convert(script, scene);
  expect(warnings.join(' ')).not.toMatch(/skipped|failed/);
  const files = gameFiles(project);
  const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(String(files['game.js']));
  const hooks: GameHooks = await import(/* @vite-ignore */ url);
  const game = new Game(project, hooks);
  game.restart();
  return game;
}

// Reference runs in Godot 4.5.1 give Y=2 and a visible indicator after
// 100 ms, Y=5 after 400 ms and a hidden indicator after 800 ms.
describe('Godot action, timer and signal conversion', () => {
  it.each(['text', 'binary'])('preserves connected events and switches enum states in %s scenes', async format => {
    const game = await run(relay, format === 'text' ? text : binary);
    try {
      const indicator = game.objects.get('Indicator_4')!;
      const target = game.objects.get('Receiver_3')!;
      expect(indicator.visible).toBe(false);
      game.step(.1);
      expect(indicator.visible).toBe(true);
      expect(indicator.rotation.y).toBeCloseTo(.1);
      expect(target.position.y).toBe(2);
      game.keys.add('b');
      game.step(.1);
      expect(target.position.x).toBe(0);
      game.step(.1);
      game.step(.1);
      expect(indicator.rotation.x).toBeGreaterThan(0);
      expect(indicator.visible).toBe(true);
      expect(target.position.y).toBe(5);
      expect(target.position.x).toBe(0);
      game.keys.clear();
      for (let i = 0; i < 4; i++) game.step(.1);
      expect(indicator.visible).toBe(false);
      game.keys.add('b');
      game.step(.1);
      expect(target.position.x).toBe(1);
      game.restart();
      expect(indicator.visible).toBe(false);
      game.step(.1);
      expect(target.position.y).toBe(2);
      expect(target.position.x).toBe(-2);
    } finally { game.dispose(); }
  });

  it('supports autostart timers, pause, stop, vector input and unhandled key edges', async () => {
    const scene = text.split('[connection')[0].replace('one_shot = true', 'autostart = true')
      .replace('script = ExtResource("2")', '');
    const game = await run(`extends Node3D
@onready var clock = $Clock
func _ready():
    clock.timeout.connect(on_tick)
func on_tick():
    $Indicator.position.y += 1
func _unhandled_input(key):
    if key.is_action_released(&"boost"):
        clock.stop()
    if key.is_action_pressed("ui_accept"):
        clock.paused = not clock.paused
func _process(dt):
    var input: Vector2 = Input.get_vector(
        "ui_left", "ui_right",
        "ui_up", "ui_down")
    $Indicator.position.x += input.x * dt`, scene);
    try {
      const indicator = game.objects.get('Indicator_4')!;
      game.keys.add('d');
      game.keys.add('w');
      game.step(.1);
      expect(indicator.position.x).toBeCloseTo(2 + Math.SQRT1_2 * .1);
      for (let i = 0; i < 4; i++) game.step(.1);
      expect(indicator.position.y).toBe(3);
      game.keys.add(' ');
      for (let i = 0; i < 5; i++) game.step(.1);
      expect(indicator.position.y).toBe(3);
      game.keys.clear();
      game.step(.1);
      game.keys.add(' ');
      game.keys.add('b');
      game.step(.1);
      game.keys.clear();
      for (let i = 0; i < 5; i++) game.step(.1);
      expect(indicator.position.y).toBe(3);
    } finally { game.dispose(); }
  });

  it('bounds cyclic custom signals and isolates emitted vector values', async () => {
    const scene = text.split('[connection')[0].replace('script = ExtResource("2")', '');
    const game = await run(`signal bump(offset: Vector3)
func _ready():
    bump.connect(again)
    bump.connect(apply)
    emit_signal("bump", Vector3.UP)
func again(offset):
    offset.y += 10
    bump.emit(offset)
func apply(offset):
    $Indicator.position += offset`, scene);
    try {
      expect(game.objects.get('Indicator_4')!.position.y).toBe(2);
    } finally { game.dispose(); }
  });

  it('restores persistent force and torque on restart and lets callbacks change both', async () => {
    const scene = text.split('[connection')[0].replace('script = ExtResource("2")', '')
      .replace('linear_velocity = Vector3(3, 0, 0)', 'constant_force = Vector3(0, 5, 0)');
    const game = await run(`@onready var marble = $Ball
func _ready():
    marble.add_constant_central_force(Vector3.UP * 5.0)
    marble.constant_torque.z = 0.2
func _process(_dt):
    if marble.constant_force.y > 0:
        marble.constant_force = Vector3.ZERO
        marble.add_constant_torque(Vector3(0, 0, -0.2))`, scene);
    try {
      for (let i = 0; i < 2; i++) {
        game.step(.1);
        const spin = game.physics.angularVelocity('Marble_2')![2];
        expect(game.physics.velocity('Marble_2')![1]).toBeCloseTo(1);
        expect(spin).toBeGreaterThan(0);
        game.step(.1);
        expect(game.physics.velocity('Marble_2')![1]).toBeCloseTo(1);
        expect(game.physics.angularVelocity('Marble_2')![2]).toBeCloseTo(spin);
        game.restart();
      }
    } finally { game.dispose(); }
  });

  it('maps legacy connect and nested scene signal paths relative to each instance', async () => {
    const source = relay.replace('$Sensor.body_exited.connect(_on_exit)', '$Sensor.connect("body_exited", self, "_on_exit")');
    const world = `[gd_scene format=3]
[ext_resource type="PackedScene" path="res://relay.tscn" id="relay"]
[node name="World" type="Node3D"]
[node name="First" parent="." instance=ExtResource("relay")]
[node name="Second" parent="." instance=ExtResource("relay")]
position = Vector3(0, 5, 0)`;
    const { project, warnings } = await importGodot(new Map([
      ['world.tscn', bytes(world)], ['relay.tscn', bytes(text)], ['relay.gd', bytes(source)],
      ['receiver.gd', bytes(receiver)], ['project.godot', bytes(config)],
    ]), 'world.tscn');
    expect(warnings.join(' ')).not.toContain('skipped');
    const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(project.code!);
    const hooks: GameHooks = await import(/* @vite-ignore */ url);
    const game = new Game(project, hooks);
    try {
      game.restart();
      for (let i = 0; i < 8; i++) game.step(.1);
      expect(game.objects.get('Receiver_3')!.position.y).toBe(5);
      expect(game.objects.get('Receiver_7')!.position.y).toBe(10);
      expect(game.objects.get('Indicator_4')!.visible).toBe(false);
      expect(game.objects.get('Indicator_8')!.visible).toBe(false);
    } finally { game.dispose(); }
  });

  it('iterates fixed waypoint lists and reads typed elements with calculated and negative indices', async () => {
    const scene = text.split('[connection')[0].replace('script = ExtResource("2")', '');
    const game = await run(`const path: Array[Vector3] = [
    Vector3.RIGHT,
    Vector3(0, 2, 0),
    Vector3(0, 0, 4),
]
var next = 0
func _ready():
    var weights = [1, 2, 3]
    for weight in weights:
        $Indicator.position.y += weight
    for i in range(path.size()):
        $Indicator.position += path[i]
    $Indicator.position -= path[-1]
func _process(_dt):
    $Indicator.position += path[next]
    next = (next + 1) % path.size()`, scene);
    try {
      const indicator = game.objects.get('Indicator_4')!;
      expect(indicator.position.toArray()).toEqual([3, 9, 0]);
      for (let i = 0; i < 4; i++) game.step(.1);
      expect(indicator.position.toArray()).toEqual([5, 11, 4]);
    } finally { game.dispose(); }
  });

  it.each([
    'const xs = [1, 2]\nfunc _ready():\n    xs.append(3)',
    'const mixed = [Vector3.UP, 1]\nfunc _ready():\n    pass',
    'var xs = [1, 2]\nfunc _ready():\n    xs = 0',
    'var xs = [1, 2]\nfunc _ready():\n    $Indicator.position.y = xs[window.x]',
    'signal empty\nfunc _ready():\n    empty.emit(100)',
    'func _ready():\n    $Clock.timeout.connect(missing_method)',
    'func _input(event):\n    if event.is_action_pressed("absent"):\n        pass',
    'func _ready():\n    match 1:\n        window.foo():\n            pass',
    'func _ready():\n    $Clock.time_left = 1',
    'func _ready():\n    $Clock.start(Vector3.UP)',
  ])('skips invalid event code without running it (%s)', async script => {
    const result = await convert(script, text.split('[connection')[0].replace('script = ExtResource("2")', ''));
    expect(result.project.code).toBeUndefined();
    expect(result.warnings.join(' ')).toContain('GDScript skipped');
  });
});
