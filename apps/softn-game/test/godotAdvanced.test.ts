import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks } from '@softn/game';
import { importGodot } from '../src/godot';
import { gameFiles } from '../src/bundle';
import relay from './fixtures/godot-signals/relay.tscn?raw';

const scene = relay.split('[connection')[0].replace('script = ExtResource("2")', '');
const bytes = (value: string) => new TextEncoder().encode(value);

function convert(script: string, text = scene) {
  return importGodot(new Map([
    ['project.godot', bytes('[physics]\n3d/default_gravity=0.0')],
    ['relay.tscn', bytes(text)], ['relay.gd', bytes(script)],
  ]));
}

async function run(script: string, text = scene) {
  return launch(await convert(script, text));
}

async function launch({ project, warnings }: Awaited<ReturnType<typeof importGodot>>) {
  expect(warnings.join(' ')).not.toMatch(/skipped|failed/);
  const files = gameFiles(project);
  const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(String(files['game.js']));
  const hooks: GameHooks = await import(/* @vite-ignore */ url);
  const game = new Game(project, hooks);
  game.restart();
  return game;
}

describe('mutable state and static scene-tree queries', () => {
  it('edits homogeneous arrays and iterates a bounded snapshot when the source grows', async () => {
    const game = await run(`func _ready():
    var points: Array[Vector3] = []
    points.append(Vector3(0, 1, 2))
    points.push_front(Vector3.RIGHT)
    points[-1].z *= 2
    points[0] += Vector3.UP
    points.reverse()
    for i in range(points.size()):
        points.push_back(points[i])
    points.remove_at(-1)
    $Indicator.position = points.pop_front() + points.front()
    points.clear()
    if points.is_empty():
        $Indicator.position.y += 1
    var values = [4,1,6]
    values.sort()
    for item in values:
        values.append(item)
    if values.has(1):
        $Indicator.position.x = values.size() + values.back()`);
    try { expect(game.objects.get('Indicator_4')!.position.toArray()).toEqual([12,3,4]); }
    finally { game.dispose(); }
  });

  it('updates typed dictionaries, supports identifier keys and keeps entries separate from JS properties', async () => {
    const game = await run(`var props: Dictionary[String, int] = {"lives": 2, "points": 3}
func _ready():
    props.lives += 1
    props["points"] *= 2
    props["__proto__"] = 4
    props["constructor"] = 5
    if props.has("constructor"):
        props.erase("constructor")
    var totals = 0
    for key in props:
        totals += props[key]
    var positions = {1: Vector3.UP, 2: Vector3.RIGHT}
    positions[1].x += 4
    $Indicator.position = positions[1]
    $Indicator.position.x += props.get("missing", 2)
    $Indicator.position.y = totals
    $Indicator.position.z = props.size()`);
    try { expect(game.objects.get('Indicator_4')!.position.toArray()).toEqual([6,13,3]); }
    finally { game.dispose(); }
  });

  it('enumerates direct children and named groups and accesses the first named member', async () => {
    const tree = scene.replace('[node name="Indicator" type="CSGBox3D" parent="."]',
      '[node name="Pads" type="Node3D" parent="."]\n' +
      '[node name="Light" type="CSGBox3D" parent="Pads" groups=["leds"]]\n' +
      '[node name="Indicator" type="CSGBox3D" parent="Pads" groups=["leds"]]');
    const game = await run(`@onready var first := get_tree().get_first_node_in_group("leds")
func _ready():
    for lamp in $Pads.get_children():
        lamp.position.y += 1
    for lamp in get_tree().get_nodes_in_group("leds"):
        lamp.rotate_y(0.5)
        if lamp.is_in_group("leds"):
            lamp.show()
    first.position.x = get_tree().get_nodes_in_group("leds").size()`, tree);
    try {
      const light = game.objects.get('Light_4')!;
      const indicator = game.objects.get('Indicator_5')!;
      expect(light.position.toArray()).toEqual([2,1,0]);
      expect(indicator.position.toArray()).toEqual([2,2,0]);
      expect(indicator.rotation.y).toBeCloseTo(.5);
    } finally { game.dispose(); }
  });

  it.each([
    'var items = [1,2]\nfunc _ready():\n    items.append(Vector3.UP)',
    'var items = {"a":1}\nfunc _ready():\n    items["a"] = Vector3.UP',
    'const items = [1,2]\nfunc _ready():\n    items[0] = 4',
    'var items = [1,2]\nfunc _ready():\n    items[0] = window.secret',
    'var items = [1,2]\nfunc _ready():\n    items.append(window.secret)',
    'var items = [1,2]\nfunc _ready():\n    items = 7',
    'var items = {"x": 1}\nfunc _ready():\n    for key in items:\n        var s = key + key',
    'var items = [1,2]\nfunc _ready():\n    for i in items:\n        for j in items:\n            pass',
    'var items = {"x": [1, 2]}\nfunc _ready():\n    pass',
  ])('rejects malformed collection input: %s', async source => {
    const { project, warnings } = await convert(source);
    expect(project.code).toBeUndefined();
    expect(warnings.join(' ')).toContain('GDScript skipped');
  });
});

describe('game-time coroutines', () => {
  it('chains eased property tweens with parallel rotations, a delay and a completion signal', async () => {
    const game = await run(`func _ready():
    var object: Node3D = $Indicator
    var pulse: Tween = create_tween()
    pulse.tween_property(object, "position:y", 3, 0.2).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN)
    pulse.parallel().tween_property($Indicator, "rotation_degrees:y", 180, 0.4)
    pulse.tween_interval(0.1)
    pulse.tween_property($Indicator, "scale", Vector3(3, 4, 5), 0.2)
    await pulse.finished
    $Indicator.hide()`);
    try {
      const mesh = game.objects.get('Indicator_4')!;
      const startScale = mesh.scale.x;
      game.step(.1);
      expect(mesh.position.y).toBeCloseTo(1.5);
      expect(mesh.rotation.y).toBeCloseTo(Math.PI / 4);
      for (let i = 0; i < 4; i++) game.step(.1);
      expect(mesh.scale.x).toBeCloseTo(startScale);
      expect(mesh.position.y).toBeCloseTo(3);
      expect(mesh.rotation.y).toBeCloseTo(Math.PI);
      game.step(.1);
      expect(mesh.scale.x).toBeCloseTo((startScale + 3) / 2);
      expect(mesh.visible).toBe(true);
      game.step(.1);
      expect(mesh.scale.toArray()).toEqual([3,4,5]);
      expect(mesh.visible).toBe(false);
    } finally { game.dispose(); }
  });

  it('suspends through helper methods and loops, retaining locals and cancelling pending calls on restart', async () => {
    const game = await run(`extends Node3D
func _ready() -> void:
    for i in range(2):
        var offset: Vector3 = await lift(i + 1)
        $Indicator.position += offset
        await get_tree().process_frame
        $Indicator.position.z += 1.0
func lift(amount: float) -> Vector3:
    await get_tree().create_timer(0.2).timeout
    return Vector3.UP * amount`);
    try {
      const indicator = game.objects.get('Indicator_4')!;
      game.step(.1);
      expect(indicator.position.y).toBe(1);
      game.restart();
      game.step(.1);
      expect(indicator.position.y).toBe(1);
      game.step(.1);
      expect(indicator.position.toArray()).toEqual([2,2,0]);
      game.step(.1);
      expect(indicator.position.toArray()).toEqual([2,2,1]);
      for (let i=0;i<3;i++) game.step(.1);
      expect(indicator.position.toArray()).toEqual([2,4,2]);
    } finally { game.dispose(); }
  });

  it('resumes multiple listeners on an emitted signal and handles a timer with a scene alias', async () => {
    const game = await run(`signal step(distance: float)
@onready var clock = $Clock
func _ready():
    walk()
    walk()
    clock.start()
    await clock.timeout
    step.emit(3)
    await get_tree().physics_frame
    step.emit(10)
func walk():
    var size := await step
    $Indicator.position.x += size
    size = await step
    $Indicator.position.y += size`);
    try {
      const indicator = game.objects.get('Indicator_4')!;
      game.step(.1);
      game.step(.1);
      expect(indicator.position.x).toBe(2);
      game.step(.1);
      expect(indicator.position.toArray()).toEqual([8,1,0]);
      game.step(.1);
      expect(indicator.position.toArray()).toEqual([8,21,0]);
    } finally { game.dispose(); }
  });

  it('binds a contact signal result to a usable node and waits for exits', async () => {
    const game = await run(`func _ready():
    $Indicator.hide()
    var body: Node3D = await $Sensor.body_entered
    if body.name == "Ball":
        $Indicator.show()
    await $Sensor.body_exited
    $Indicator.hide()`);
    try {
      const indicator = game.objects.get('Indicator_4')!;
      expect(indicator.visible).toBe(false);
      game.step(.1);
      expect(indicator.visible).toBe(true);
      for (let i=0;i<7;i++) game.step(.1);
      expect(indicator.visible).toBe(false);
    } finally { game.dispose(); }
  });

  it.each([
    'func _ready():\n    await get_tree().quit()',
    'func _ready():\n    var t = create_tween()\n    t.tween_property($Indicator, "__proto__:x", 0, 1)',
    'func _ready():\n    var t = create_tween()\n    t.tween_property($Indicator, "position", 1, 1)',
    'func _ready():\n    await get_tree().create_timer(Vector3.UP).timeout',
    'func _ready():\n    var bad = await $Clock.timeout',
    'func _ready():\n    await $Sensor.no_event',
    'func _ready():\n    await loop()\nfunc loop():\n    await loop()',
    'func _ready():\n    var n = run()\nfunc run():\n    await get_tree().process_frame\n    return 1',
  ])('rejects unsupported or unbounded waits: %s', async script => {
    const {project,warnings} = await convert(script);
    expect(project.code).toBeUndefined();
    expect(warnings.join(' ')).toContain('GDScript skipped');
  });
});

describe('Echo Garden example', () => {
  it.each(['scn','tscn'])('plays the complete .%s memory game including a mistake, encore and restart', async ext => {
    const zip = readFileSync(new URL('../../../examples/game-studio/Echo-Garden.zip', import.meta.url));
    const files = new Map(Object.entries(unzipSync(new Uint8Array(zip))));
    const imported = await importGodot(files, 'Echo-Garden/garden.' + ext);
    const game = await launch(imported);
    const object = (name: string) => game.objects.get(imported.project.nodes.find(n => n.name === name)!.id)!;
    const hud = { textContent: '' };
    const press = (key: string) => {
      game.keys.add(key);
      game.step(.1);
      game.keys.delete(key);
      game.step(.1);
    };
    try {
      vi.stubGlobal('document', { getElementById: (id: string) => id === 'message' ? hud : null });
      game.restart();
      expect(hud.textContent).toBe('Watch the flowers');
      expect(object('Prize').visible).toBe(false);
      for (let i = 0; i < 9; i++) game.step(.1);
      expect(object('Coral').position.y).toBeGreaterThan(1);
      for (let i = 0; i < 40; i++) game.step(.1);
      expect(hud.textContent).toContain('Repeat with arrows');
      press('w');
      expect(hud.textContent).toContain('Replay 1');
      for (let i = 0; i < 55; i++) game.step(.1);
      for (const key of ['a','d','w','d']) press(key);
      for (let i = 0; i < 6; i++) game.step(.1);
      expect(hud.textContent).toContain('Garden in bloom!');
      expect(hud.textContent).toContain('Space for encore');
      expect(object('Prize').position.y).toBeCloseTo(2.85);
      expect(object('Light4').visible).toBe(true);
      press(' ');
      expect(hud.textContent).toContain('Encore  ·  Watch the flowers');
      expect(object('Light4').visible).toBe(false);
      for (let i = 0; i < 50; i++) game.step(.1);
      for (const key of ['d','w','d','a']) press(key);
      expect(hud.textContent).toContain('Encore complete!');
      press(' ');
      expect(hud.textContent).toContain('Encore complete!');
      for (let i = 0; i < 6; i++) game.step(.1);
      expect(object('Prize').scale.x).toBeCloseTo(1);
      game.restart();
      expect(object('Light4').visible).toBe(false);
      expect(object('Prize').visible).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      game.dispose();
    }
  });
});
