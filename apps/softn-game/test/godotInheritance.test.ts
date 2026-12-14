import { describe, expect, it } from 'vitest';
import { Game, type GameHooks } from '@softn/game';
import { importGodot } from '../src/godot';
import { gameFiles } from '../src/bundle';

const scene = `[gd_scene format=3]
[ext_resource type="Script" path="res://actors/player.gd" id="player"]
[node name="Player" type="CSGBox3D"]
script = ExtResource("player")
unit = 5
[node name="Lamp" type="CSGBox3D" parent="."]`;

function convert(player: string, sources: Record<string,string> = {}, text = scene) {
  const files = {
    'project.godot': 'config_version=5',
    'main.tscn': text,
    'actors/player.gd': player,
    ...sources,
  };
  return importGodot(new Map(Object.entries(files).map(([name,value]) =>
    ['game/' + name, new TextEncoder().encode(value)])), 'game/main.tscn');
}

async function play(...args: Parameters<typeof convert>) {
  const {project, warnings} = await convert(...args);
  expect(warnings.join(' ')).not.toMatch(/skipped|failed/);
  const source = String(gameFiles(project)['game.js']);
  const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(source);
  const hooks: GameHooks = await import(/* @vite-ignore */ url);
  const game = new Game(project, hooks);
  game.restart();
  return game;
}

describe('project-local GDScript inheritance', () => {
  const base = `class_name Counter extends Node3D
@export var unit := 2
signal changed(amount: float)
func _ready() -> void:
    changed.connect(move)
    changed.emit(amount())
func move(step: float) -> void:
    position.x += step
func amount() -> int:
    return unit
func gain() -> float:
    await get_tree().process_frame
    return 3.0
func _input(event: InputEvent) -> void:
    if event.is_action_pressed("ui_up"):
        position.x += 10.0`;
  const middle = `extends Counter
func amount() -> int:
    return super() + 2
func gain() -> float:
    return await super()`;
  const leaf = `extends "../controllers/mid.gd"
func amount() -> int:
    return super.amount() * 2
func _ready() -> void:
    super()
    var extra := await gain()
    position.y = extra
func _input(key: InputEvent) -> void:
    super(key)
    if key.is_action_pressed("ui_up"):
        position.z += 1.0`;

  it('resolves global classes, relative paths, overrides and both super call forms across three levels', async () => {
    const game = await play(leaf, { 'controllers/mid.gd': middle, 'shared/counter.gd': base });
    try {
      const pos = game.objects.get('Player_1')!.position;
      expect(pos.toArray()).toEqual([14,0,0]);
      game.keys.add('w');
      game.step(.1);
      expect(pos.toArray()).toEqual([24,3,1]);
      game.step(.1);
      expect(pos.toArray()).toEqual([24,3,1]);
      game.restart();
      expect(pos.toArray()).toEqual([14,0,0]);
    } finally { game.dispose(); }
  });

  it('keeps inherited fields, signals and overrides separate on each scene instance', async () => {
    const game = await play(`extends "res://core/counter.gd"
func amount() -> int:
    return super() * 3`, { 'core/counter.gd': base }, scene + `
script = ExtResource("player")
unit = 7`);
    try {
      expect(game.objects.get('Player_1')!.position.x).toBe(15);
      expect(game.objects.get('Lamp_2')!.position.x).toBe(21);
      game.keys.add('w');
      game.step(.1);
      expect(game.objects.get('Player_1')!.position.x).toBe(25);
      expect(game.objects.get('Lamp_2')!.position.x).toBe(31);
    } finally { game.dispose(); }
  });

  it('distinguishes user-declared classes ending in 3D from engine nodes', async () => {
    const game = await play('extends Counter3D', { 'lib/base.gd': base.replace('Counter', 'Counter3D') });
    try { expect(game.objects.get('Player_1')!.position.x).toBe(5); }
    finally { game.dispose(); }
  });

  it.each([
    ['extends "res://missing.gd"', {}, 'missing base'],
    ['extends "res://actors/player.gd"', {}, 'circular'],
    ['extends "../../other.gd"', {}, 'outside project'],
    ['extends "https://external.test/base.gd"', {}, 'local .gd'],
    ['extends "res://unsafe.js"', {}, 'local .gd'],
    ['extends Counter', { 'first.gd': base, 'second.gd': base }, 'ambiguous'],
    ['extends Counter\nfunc amount(value: int) -> int:\n    return value', { 'first.gd': base }, 'incompatible'],
    ['extends Counter\nfunc move(step: float) -> void:\n    super.unknown()', { 'first.gd': base }, 'no parent'],
    ['extends Counter\nfunc amount() -> int:\n    return recurse()',
      { 'first.gd': base + '\nfunc recurse() -> int:\n    return amount()' }, 'recursive'],
    ['extends "res://0.gd"', Object.fromEntries(Array.from({length: 8}, (_,i) => [i + '.gd', 'extends "res://' + (i+1) + '.gd"'])), 'eight script layers'],
  ] as [string,Record<string,string>,string][])('rejects unsupported or unsafe base scripts (%s)', async (script,sources,reason) => {
    const { project, warnings } = await convert(script,sources);
    expect(project.code).toBeUndefined();
    expect(warnings.join(' ')).toContain(reason);
  });
});

describe('bound and deferred callables', () => {
  it('queries, removes and reinstalls named connections without redispatching the current event', async () => {
    const game = await play(`signal charge(value: int)
func _ready():
    wire()
    charge.emit(1)
    charge.emit(2)
    charge.disconnect(apply)
    if not charge.is_connected(apply):
        $Lamp.hide()
    charge.emit(4)
func wire():
    if not charge.is_connected(apply):
        charge.connect(apply)
func apply(value: int):
    position.x += value
    charge.disconnect(apply)
    wire()`);
    try {
      expect(game.objects.get('Player_1')!.position.x).toBe(3);
      expect(game.objects.get('Lamp_2')!.visible).toBe(false);
    } finally { game.dispose(); }
  });

  it('copies vector bindings and payloads, forwards nodes and removes a one-shot listener before delivery', async () => {
    const game = await play(`signal move(delta: Vector3)
func apply(step: Vector3, offset: Vector3, lamp: Node3D):
    step.z += offset.z
    lamp.position = step
func _ready():
    var direction := Vector3.RIGHT
    var offset := Vector3(0,0,3)
    move.connect(apply.bind(offset, $Lamp), Object.CONNECT_DEFERRED | CONNECT_ONE_SHOT)
    offset.z = 10
    move.emit(direction)
    direction.x = 9
    move.emit(direction)`);
    try {
      const lamp = game.objects.get('Lamp_2')!;
      expect(lamp.position.toArray()).toEqual([0,0,0]);
      game.step(.1);
      expect(lamp.position.toArray()).toEqual([1,0,3]);
      game.restart();
      game.step(.1);
      expect(lamp.position.toArray()).toEqual([1,0,3]);
    } finally { game.dispose(); }
  });

  it('accepts ignored arguments, bound constants and numeric flags in scene connections', async () => {
    const game = await play(`signal hit(points: int, direction: Vector3)
func _ready():
    hit.connect(total.unbind(1))
    hit.emit(2, Vector3.UP)
    hit.emit(4, Vector3.RIGHT)
func total(points: int):
    position.x += points
func reward(points: int, direction: Vector3, more: Vector3, multiplier: int):
    $Lamp.position += (direction + more) * points * multiplier`, {}, scene + `
[connection signal="hit" from="." to="." method="reward" flags=7 binds=[Vector3(0, 0, 1), 3]]`);
    try {
      const lamp = game.objects.get('Lamp_2')!;
      expect(game.objects.get('Player_1')!.position.x).toBe(6);
      expect(lamp.position.toArray()).toEqual([0,0,0]);
      game.step(.1);
      expect(lamp.position.toArray()).toEqual([0,6,6]);
    } finally { game.dispose(); }
  });

  it('flushes one deferred generation per update and clears queued calls on restart', async () => {
    const game = await play(`func _ready():
    call_deferred(&"move", 3, Vector3.UP)
    move.call_deferred(2, Vector3.RIGHT)
func move(n: int, delta: Vector3):
    position += delta * n
    next.call_deferred($Lamp, delta)
func next(node: Node3D, delta: Vector3):
    node.position += delta`);
    try {
      const player = game.objects.get('Player_1')!;
      const lamp = game.objects.get('Lamp_2')!;
      for (let i=0; i<2; i++) {
        expect(player.position.toArray()).toEqual([0,0,0]);
        game.step(.1);
        expect(player.position.toArray()).toEqual([2,3,0]);
        expect(lamp.position.toArray()).toEqual([0,0,0]);
        if (i === 0) game.restart();
      }
      game.step(.1);
      expect(lamp.position.toArray()).toEqual([1,1,0]);
    } finally { game.dispose(); }
  });

  it('caps deferred work even across many bounded loops', async () => {
    const game = await play(`func _ready():
    for i in range(64):
        tick.call_deferred()
        tick.call_deferred()
        tick.call_deferred()
func tick():
    position.x += 1`);
    try {
      game.step(.1);
      game.step(.1);
      expect(game.objects.get('Player_1')!.position.x).toBe(128);
    } finally { game.dispose(); }
  });

  it.each([
    'changed.connect(on_change.bind(window.location))',
    'changed.connect(on_change.bind(Vector3.UP))',
    'changed.connect(on_change.bind(1), CONNECT_REFERENCE_COUNTED)',
    'changed.connect(on_change.unbind(2))',
    'changed.disconnect(unknown)',
    'var connected = changed.is_connected(unknown)',
    'call_deferred("arbitrary", 1)',
    'call_deferred(name, 1)',
    'on_change.call_deferred(1, window.secret)',
    '_ready.call_deferred()',
  ])('rejects unchecked dispatch and invalid bindings (%s)', async line => {
    const {project,warnings} = await convert(`signal changed(value: int)
func _ready():
    ${line}
func on_change(value: int, step: float):
    position.x = value * step`);
    expect(project.code).toBeUndefined();
    expect(warnings.join(' ')).toContain('GDScript skipped');
  });
});
