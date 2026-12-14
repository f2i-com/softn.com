import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { Game, validateProject, type GameHooks, type GameProject } from '@softn/game';
import { gameFiles } from '../src/bundle';
import { importGodot } from '../src/godot';
import { curveFor, sample } from '../src/godot/animationCurve';

async function session(project: GameProject) {
  const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(String(gameFiles(project)['game.js']));
  const hooks: GameHooks = await import(/* @vite-ignore */ url);
  const game = new Game(project, hooks);
  game.restart();
  const step = (n: number) => { for (let i=0; i<n; i++) game.step(.1); };
  const press = (key: string) => { game.keys.add(key); step(1); game.keys.clear(); step(1); };
  const object = (name: string) => game.objects.get(project.nodes.find(n => n.name === name)!.id)!;
  return { game, step, press, object };
}

const scene = `[gd_scene format=3]
[ext_resource type="AnimationLibrary" path="res://library.tres" id="lib"]
[ext_resource type="Script" path="res://run.gd" id="script"]
[node name="Game" type="Node3D"]
script = ExtResource("script")
[node name="Root" type="Node3D" parent="."]
position = Vector3(2,0,0)
[node name="Tip" type="CSGBox3D" parent="Root"]
position = Vector3(1,0,0)
size = Vector3(.5,.75,.75)
[node name="Indicator" type="CSGSphere3D" parent="."]
[node name="Pilot" type="AnimationPlayer" parent="."]
libraries = {&"swings": ExtResource("lib")}
root_node = NodePath("../Root")
autoplay = &"swings/go"`;

const library = `[gd_resource type="AnimationLibrary" format=3]
[sub_resource type="Animation" id="go"]
length = 1.0
tracks/0/type = "value"
tracks/0/path = NodePath(".:rotation_degrees:z")
tracks/0/keys = {"times": PackedFloat32Array(0,1), "update": 0, "values": [0,180]}
tracks/1/type = "scale_3d"
tracks/1/path = NodePath("Tip")
tracks/1/keys = PackedFloat32Array(0,1,1,1,1, 1,1,2,1,1)
[resource]
_data = {&"go": SubResource("go")}`;

const code = `extends Node3D
@onready var animation = $Pilot
func _ready():
    animation.animation_finished.connect(complete)
    if animation.is_playing() and animation.current_animation == &"swings/go":
        animation.pause()
        animation.seek(0.5, true)
        $Indicator.position.y = animation.current_animation_length + animation.current_animation_position

func _process(dt):
    if Input.is_action_just_pressed("ui_accept"):
        animation.play()
    elif Input.is_action_just_pressed("ui_cancel"):
        animation.stop()

func complete(clip: StringName):
    if clip == &"swings/go":
        $Indicator.position.x += 1`;

function convert(source = code, tracks = library) {
  return importGodot(new Map(Object.entries({ 'main.tscn':scene, 'library.tres':tracks, 'run.gd':source })
    .map(([path,value]) => [path,new TextEncoder().encode(value)])));
}

describe('Godot AnimationPlayer', () => {
  it('samples authored transitions, non-linear handles and short arcs independently of frame rate', () => {
    const curve = (type:string,keys:string,field = 'position',interp = 1) => curveFor(
      { type,keys,interp:String(interp) },'',field,'x',1,false,() => {})!;
    const eased = curve('value','{"times":[0,1],"transitions":[-2,1],"values":[0,4]}');
    expect(sample(eased,.25)[0]).toBeCloseTo(.5);
    expect(sample(eased,.75)[0]).toBeCloseTo(3.5);
    const arc = curve('value','{"times":[0,1],"values":[350,10]}','rotation_degrees',3);
    expect(sample(arc,.5)[0]).toBeCloseTo(360);
    const bezier = curve('bezier','{"times":[0,1],"points":[0,0,0,0.2,0,1,-0.2,-1,0,0]}');
    expect(sample(bezier,.5)[0]).toBeCloseTo(.125,4);
  });

  it('samples cubic intervals and wraps keyed segments crossing the playback boundary', () => {
    const cubic = curveFor({ type:'value',interp:'2',keys:'{"times":[0,1,2],"values":[0,2,2]}' },
      '','position','x',2,false,() => {})!;
    expect(sample(cubic,.25)[0]).toBeCloseTo(.40625,5);
    const cycle = curveFor({ type:'value',keys:'{"times":[0.25,0.75],"values":[0,1]}' },
      '','position','x',1,true,() => {})!;
    expect(sample(cycle,0)[0]).toBeCloseTo(.5);
    expect(sample(cycle,1)[0]).toBeCloseTo(.5);
    expect(sample(cycle,.875)[0]).toBeCloseTo(.75);
  });

  it('lets a script attached directly to its AnimationPlayer inspect playback and change runtime speed', async () => {
    const local = scene.replace('script = ExtResource("script")','') + '\nscript = ExtResource("script")';
    const script = [
      'extends AnimationPlayer',
      'func _ready():',
      '    if has_animation("swings/go") and is_playing():',
      '        speed_scale = 2.5',
      '        seek(0.25, true)',
      '        if assigned_animation == "swings/go" and get_playing_speed() > 2:',
      '            get_node("../Indicator").position.x = get_current_animation_length() + get_current_animation_position()',
    ].join('\n');
    const files = new Map(Object.entries({ 'main.tscn':local, 'library.tres':library, 'run.gd':script })
      .map(([path,value]) => [path,new TextEncoder().encode(value)]));
    const { project,warnings } = await importGodot(files);
    expect(warnings.join(' ')).not.toMatch(/skipped/i);
    const { game,step,object } = await session(project);
    try {
      expect(object('Indicator').position.x).toBeCloseTo(1.25);
      step(1);
      expect(game.motionState()?.time).toBeCloseTo(.5);
      expect(project.motion?.speed).toBe(1);
    } finally { game.dispose(); }
  });

  it.each(['scn','tscn'])('runs three independent Orbit Works players with queues, speed changes and mirrored Bezier keys from %s', async ext => {
    const zip = readFileSync(new URL('../../../examples/game-studio/Orbit-Works.zip', import.meta.url));
    const files = new Map(Object.entries(unzipSync(new Uint8Array(zip))));
    const { project,warnings } = await importGodot(files,'Orbit-Works/works.' + ext);
    expect(warnings.join(' ')).not.toMatch(/skipped|failed|missing|no usable/i);
    expect(project.motionLayers?.map(l => l.name)).toEqual(['Dock','Generator']);
    const [dock,wheel] = project.motionLayers!;
    expect(project.motion?.clips[0]).toMatchObject({ name:'Shuttle',loop:true,duration:expect.closeTo(7.2) });
    expect(wheel.graph.current).toBe('Rotate');
    const before = JSON.stringify(project);
    const { game,step,press,object } = await session(project);
    try {
      const crate = object('Cargo'),arm = object('Punch');
      expect(game.hasMotion('Shuttle',dock.id)).toBe(false);
      expect(game.hasMotion('Lift',dock.id)).toBe(true);
      expect(game.setMotionSpeed(-1,wheel.id)).toBe(false);
      expect(game.playMotion('Shuttle',0,'missing')).toBe(false);
      press(' ');
      expect(game.motionState(dock.id)?.playing).toBe(false);
      game.seekMotion(.9);
      const x = crate.position.x;
      game.seekMotion(6.3);
      expect(crate.position.x).toBeCloseTo(x,4);
      for (const [i,signal] of ['First','Second','Third'].entries()) {
        game.seekMotion(1.63);
        expect(object(signal).visible).toBe(false);
        press(' ');
        expect(game.motionState()?.playing).toBe(false);
        expect(game.motionState(dock.id)?.current).toBe('Lower');
        const wheelTime = game.motionState(wheel.id)!.time;
        expect(crate.position.x).toBeCloseTo(0);
        expect(arm.position.y).toBeGreaterThan(4.04); // Ease-in movement.
        step(6);
        expect(game.motionState(dock.id)?.current).toBe('Lift');
        expect(arm.position.y).toBeLessThan(2.86);
        expect(game.motionState(wheel.id)?.time).not.toBe(wheelTime);
        expect(crate.position.x).toBeCloseTo(0);
        step(8);
        expect(object(signal).visible).toBe(true);
        expect(game.motionState(wheel.id)?.speed).toBeCloseTo(1 + .55*(i+1));
        if (i < 2) expect(game.motionState()?.speed).toBeCloseTo(1 + .28*(i+1));
      }
      expect(game.motionState()?.playing).toBe(false);
      expect(game.motionState(wheel.id)?.playing).toBe(true);
      expect(JSON.stringify(project)).toBe(before);
      game.restart();
      expect(game.motionState(wheel.id)).toMatchObject({ playing:true,time:0,speed:1 });
      expect(game.motionState(dock.id)?.playing).toBe(false);
      expect(object('First').visible).toBe(false);
      expect(crate.position.x).toBeCloseTo(-3.4);
    } finally { game.dispose(); }
    expect(() => validateProject({ ...project,motionLayers:[dock,dock] })).toThrow(/duplicate layer/);
    expect(() => validateProject({ ...project,motionLayers:Array(16).fill(wheel) })).toThrow(/15 additional/);
    expect(() => validateProject({ ...project,motionLayers:[{...wheel,graph:{ clips:[] }}] })).toThrow(/clip count/);
  });

  it('does not cross-deliver player signals or finish a queued animation before the last clip', async () => {
    const zip = readFileSync(new URL('../../../examples/game-studio/Orbit-Works.zip', import.meta.url));
    const files = new Map(Object.entries(unzipSync(new Uint8Array(zip))));
    const script = [
      'extends Node3D',
      'func _ready():',
      '    $Dock.animation_changed.connect(switched)',
      '    $Generator.animation_finished.connect(wrong)',
      '    $Dock.play("Lower")',
      '    $Dock.queue("Lift")',
      '    var finished: StringName = await $Dock.animation_finished',
      '    if finished == "Lift":',
      '        $Second.show()',
      'func switched(before: StringName, after: StringName):',
      '    if before == "Lower" and after == "Lift":',
      '        $First.show()',
      'func wrong(_name):',
      '    $Third.show()',
    ].join('\n');
    files.set('Orbit-Works/works.gd',new TextEncoder().encode(script));
    const { project,warnings } = await importGodot(files);
    expect(warnings.join(' ')).not.toMatch(/skipped/i);
    const { game,step,object } = await session(project);
    try {
      step(7);
      expect(object('First').visible).toBe(true);
      expect(object('Second').visible).toBe(false);
      step(8);
      expect(object('Second').visible).toBe(true);
      expect(object('Third').visible).toBe(false);
    } finally { game.dispose(); }
  });

  it.each(['scn','tscn'])('imports and plays both Star Port flights from %s, including held motion and restart', async ext => {
    const zip = readFileSync(new URL('../../../examples/game-studio/Star-Port.zip', import.meta.url));
    const files = new Map(Object.entries(unzipSync(new Uint8Array(zip))));
    const { project, warnings } = await importGodot(files, 'Star-Port/port.' + ext);
    expect(warnings.join(' ')).not.toMatch(/skipped|failed|could not load/i);
    expect(project.motion?.clips.map(c => c.name)).toEqual(['East','West']);
    expect(project.motion?.playing).toBe(false);
    const { game, step, press, object } = await session(project);
    try {
      const cabin = object('Cabin'), flame = object('Exhaust');
      expect(cabin.position.x).toBeCloseTo(-2.68);
      expect(flame.visible).toBe(false);
      press(' ');
      step(15);
      expect(cabin.position.y).toBeGreaterThan(4);
      expect(cabin.rotation.z).toBeLessThan(-.4);
      expect(flame.visible).toBe(true);
      press('p');
      const held = cabin.position.clone();
      step(10);
      expect(cabin.position.equals(held)).toBe(true);
      expect(game.motionState()?.playing).toBe(false);
      press('p');
      step(25);
      expect(cabin.position.x).toBeCloseTo(2.68);
      expect(flame.visible).toBe(false);
      press(' ');
      expect(game.motionState()?.current).toBe('West');
      step(40);
      expect(cabin.position.x).toBeCloseTo(-2.68);
      game.restart();
      expect(game.motionState()).toMatchObject({ playing:false,current:'East',time:0 });
      press(' ');
      expect(game.motionState()?.current).toBe('East');
    } finally { game.dispose(); }
  });

  it('resolves named external libraries and relative NodePaths, rotates children and emits a typed finish signal once', async () => {
    const { project,warnings } = await convert();
    expect(warnings.join(' ')).not.toMatch(/skipped|failed/i);
    expect(project.motion).toMatchObject({ current:'swings/go',playing:true });
    const { game,press,step,object } = await session(project);
    try {
      const tip = object('Tip'), indicator = object('Indicator');
      expect(game.motionState()).toMatchObject({ playing:false,time:.5 });
      expect(indicator.position.y).toBeCloseTo(1.5);
      expect(tip.position.x).toBeCloseTo(2);
      expect(tip.position.y).toBeCloseTo(1);
      expect(tip.scale.x).toBeCloseTo(.75);
      press(' ');
      step(20);
      expect(indicator.position.x).toBe(1);
      expect(tip.position.x).toBeCloseTo(1);
      expect(tip.scale.x).toBeCloseTo(1);
      press('escape');
      expect(tip.position.x).toBeCloseTo(3);
      expect(game.motionState()).toMatchObject({ time:0,playing:false });
    } finally { game.dispose(); }
  });

  it('queues clips, clears pending playback on restart and delivers animation_started to a typed receiver', async () => {
    const script = [
      'extends Node3D',
      '@onready var player = $Pilot',
      'func _ready():',
      '    player.animation_started.connect(on_start)',
      '    if player.has_animation(&"swings/go"):',
      '        player.play("swings/go", 0.2)',
      '        player.queue("swings/go")',
      '        player.clear_queue()',
      '        player.queue("swings/go")',
      'func on_start(name: StringName):',
      '    if name == "swings/go":',
      '        $Indicator.position.y += 1',
    ].join('\n');
    const { project,warnings } = await convert(script);
    expect(warnings.join(' ')).not.toMatch(/skipped/i);
    const { game,step,object } = await session(project);
    try {
      const indicator = object('Indicator');
      expect(indicator.position.y).toBe(1);
      game.restart();
      step(12);
      expect(indicator.position.y).toBe(2);
      expect(game.motionState()?.playing).toBe(true);
      step(14);
      expect(indicator.position.y).toBe(2);
      expect(game.motionState()?.playing).toBe(false);
    } finally { game.dispose(); }
  });

  it('decodes a legacy combined Spatial transform as position, orientation and scale', async () => {
    const legacy = [
      '[gd_scene format=2]',
      '[sub_resource type="Animation" id=1]',
      'length = 2.0',
      'tracks/0/type = "transform"',
      'tracks/0/path = NodePath("Crate")',
      'tracks/0/keys = PoolRealArray( 0,1, 0,0,0, 0,0,0,1, 1,1,1, 2,1, 4,2,0, 0,0,1,0, 2,1,1 )',
      '[node name="Legacy" type="Spatial"]',
      '[node name="Crate" type="CSGBox" parent="."]',
      '[node name="Pilot" type="AnimationPlayer" parent="."]',
      'anims/Swing = SubResource( 1 )',
      'autoplay = "Swing"',
    ].join('\n');
    const { project } = await importGodot(new Map([['legacy.tscn',new TextEncoder().encode(legacy)]]));
    const { game,object } = await session(project);
    try {
      expect(game.motionState()).toMatchObject({ current:'Swing',playing:true });
      game.seekMotion(1);
      const crate = object('Crate');
      expect(crate.position.x).toBeCloseTo(2);
      expect(crate.rotation.z).toBeCloseTo(Math.PI/2);
      expect(crate.scale.x).toBeCloseTo(3);
    } finally { game.dispose(); }
  });

  it('rejects free-form playback expressions and skips malformed keys without copying them into JavaScript', async () => {
    const { project,warnings } = await convert(code.replace('animation.play()', 'animation.play(globalThis.inject())'),
      library.replace('0,1,1,1,1, 1,1,2,1,1','0,1,1,1,1, 1,1,2,1,NaN'));
    expect(warnings.join(' ')).toContain('unsupported animation tracks');
    expect(warnings.join(' ')).toContain('expected a literal animation name');
    expect(project.code ?? '').not.toContain('inject');
  });
});
