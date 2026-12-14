import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { Game, type GameHooks, type GameProject } from '@softn/game';
import { gameFiles } from '../src/bundle';
import { importGodot } from '../src/godot';

const native = (ext:string) => readFileSync(new URL('./fixtures/Drift-Drive.' + ext,import.meta.url));
const source = native('tscn').toString('utf8');
const bytes = (s:string) => new TextEncoder().encode(s);
const convert = (text:string) => importGodot(new Map([['motion.tscn',bytes(text)]]));
async function play(project:GameProject) {
  const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(String(gameFiles(project)['game.js']));
  const hooks: GameHooks = await import(/* @vite-ignore */ url);
  const game = new Game(project,hooks);
  game.restart();
  return game;
}

describe('Godot nested animation graphs', () => {
  it.each(['scn','tscn'])('imports native %s state machines with 2D inputs under a BlendTree', async ext => {
    const { project,warnings } = await importGodot(new Map([['motion.'+ext,new Uint8Array(native(ext))]]));
    expect(warnings.join(' ')).not.toMatch(/skipped|failed|unsupported/i);
    const g = project.motion!;
    expect(g.current).toBe('Glide');
    expect(g.parameters).toMatchObject({ Thrust:.25,Lift:.5,Power:.5,Heading:expect.closeTo(-.6),boost:0 });
    expect(g.transitions?.[0]).toMatchObject({ from:'Glide',to:'Shift',parameter:'boost',fade:expect.closeTo(.12) });
    expect(g.transitions?.[1]).toMatchObject({ from:'Shift',to:'Glide',exitTime:1 });
    const game = new Game(project);
    try {
      const skiff = game.objects.get(project.nodes[0].id)!;
      game.seekMotion(1);
      // Native Godot 4.5.1 blends the plane (.25,.5) with 50% Rise.
      expect(skiff.position.x).toBeCloseTo(.5);
      expect(skiff.position.y).toBeCloseTo(1.5);
      game.setMotionParameter('boost',1);
      game.step(.02);
      expect(game.motionState()).toMatchObject({ current:'Shift',transition:{from:'Glide',weight:0} });
      game.setMotionParameter('boost',0);
      game.seekMotion(1);
      expect(skiff.position.x).toBeCloseTo(3.2);
      expect(skiff.position.y).toBeCloseTo(.4);
      game.seekMotion(1.99);
      game.step(.05);
      expect(game.motionState()?.current).toBe('Glide');
    } finally { game.dispose(); }
  });

  it.each(['scn','tscn'])('flies three Sky Courier gates from %s with script-driven nested parameters', async ext => {
    const zip = readFileSync(new URL('../../../examples/game-studio/Sky-Courier.zip',import.meta.url));
    const files = new Map(Object.entries(unzipSync(new Uint8Array(zip))));
    const { project,warnings } = await importGodot(files,'Sky-Courier/sky.' + ext);
    expect(warnings.join(' ')).not.toMatch(/skipped|failed|unsupported/i);
    expect(project.motion?.states?.map(s => s.name)).toEqual(['Cruise/Bank','Cruise/Updraft','Cruise','Rush']);
    expect(project.code).toContain('game.setMotionParameter');
    const game = await play(project);
    const step = (frames:number) => { for (let i=0;i<frames;i++) game.step(.05); };
    const item = (name:string) => game.objects.get(project.nodes.find(n => n.name === name)!.id)!;
    try {
      expect(item('EastLight').visible).toBe(true);
      expect(item('WestLight').visible).toBe(false);
      for (const [i,key] of ['d','a','d'].entries()) {
        game.keys.add(key);
        step(12);
        expect(item('Fuselage').position.x).toBeCloseTo(key === 'd' ? 2.82 : -2.82);
        game.keys.add(' ');
        step(3);
        expect(game.motionState()?.current).toBe('Rush');
        game.keys.clear();
        step(7);
        expect(item('Fuselage').position.y).toBeGreaterThan(3.3);
        step(25);
        expect(game.motionState()?.current).toBe('Cruise');
        expect(item('EastLight').visible).toBe(i !== 0);
        expect(item('WestLight').visible).toBe(i !== 1);
      }
      game.restart();
      expect(item('WestLight').visible).toBe(false);
      expect(game.motionState()?.current).toBe('Cruise');
    } finally { game.dispose(); }
  });

  it('handles typed parameter assignments and explicit state travel without evaluating expressions', async () => {
    const text = source
      .replace('[sub_resource','[ext_resource type="Script" path="res://move.gd" id="script"]\n[sub_resource')
      .replace('[node name="Bay" type="Node3D"]','[node name="Bay" type="Node3D"]\nscript = ExtResource("script")');
    const gd = [
      'extends Node3D',
      '@onready var controller = $Steering',
      '@onready var machine = controller["parameters/playback"]',
      'func _ready():',
      '    controller.set("parameters/Glide/Pitch/blend_position", Vector2(0.5, 0.25))',
      '    var v = controller["parameters/Glide/Pitch/blend_position"]',
      '    controller["parameters/Shift/blend_position"] = v.x',
      '    machine.travel("Shift")',
    ].join('\n');
    const {project,warnings} = await importGodot(new Map([['main.tscn',bytes(text)],['move.gd',bytes(gd)]]));
    expect(warnings.join(' ')).not.toMatch(/skipped/i);
    const game = await play(project);
    try {
      expect(game.motionState()).toMatchObject({current:'Shift',parameters:{Thrust:.5,Lift:.25,Heading:.5}});
    } finally { game.dispose(); }
  });

  it('reports parent state while a nested playback alias travels between child states', async () => {
    const text = source
      .replace('[sub_resource','[ext_resource type="Script" path="res://move.gd" id="script"]\n[sub_resource')
      .replace('tree_root = SubResource("AnimationNodeStateMachine_hiyam")','tree_root = SubResource("Root")')
      .replaceAll('parameters/','parameters/Flying/')
      .replace('[node name="Bay" type="Node3D"]',[
        '[sub_resource type="AnimationNodeStateMachine" id="Root"]',
        'states/Flying/node = SubResource("AnimationNodeStateMachine_hiyam")',
        'transitions = ["Start", "Flying", SubResource("AnimationNodeStateMachineTransition_wtb5t")]',
        '[node name="Bay" type="Node3D"]',
        'script = ExtResource("script")',
      ].join('\n'));
    const script = [
      'extends Node3D',
      '@onready var controller = $Steering',
      '@onready var fly = controller.get("parameters/Flying/playback")',
      'func _ready():',
      '    fly.travel("Shift")',
      '    if controller.get("parameters/playback").get_current_node() == "Flying" and fly.get_current_node() == "Shift":',
      '        controller["parameters/Flying/Shift/blend_position"] = 0.75',
    ].join('\n');
    const {project,warnings} = await importGodot(new Map([['main.tscn',bytes(text)],['move.gd',bytes(script)]]));
    expect(warnings.join(' ')).not.toMatch(/skipped/i);
    expect(project.motion?.current).toBe('Flying/Glide');
    const game = await play(project);
    try {
      expect(game.motionState()).toMatchObject({current:'Flying/Shift',parameters:{Heading:.75}});
    } finally { game.dispose(); }
  });

  it('imports signed Blend3 controls around the middle input',async()=>{
    const text = source.replace('type="AnimationNodeBlend2"','type="AnimationNodeBlend3"')
      .replace('node_connections =','nodes/Push/node = SubResource("leaf1")\nnode_connections =')
      .replace('&"Power", 1, &"Arc"]','&"Power", 1, &"Arc", &"Power", 2, &"Push"]');
    const {project} = await convert(text);
    const game = new Game(project);
    try {
      expect(game.motionState()?.weights).toEqual([{clip:'Rise',weight:.5},{clip:'Drive',weight:.5}]);
      game.setMotionParameter('Power',-1);
      expect(game.motionState()?.weights).toEqual([{clip:'Idle',weight:.25},{clip:'Drive',weight:.25},{clip:'Rise',weight:.5}]);
    } finally { game.dispose(); }
  });

  it('diagnoses wiring cycles, invalid links and expression-driven transitions while retaining clips', async () => {
    const cycle = await convert(source.replace('&"Power", 0, &"Pitch"','&"Power", 0, &"Power"'));
    expect(cycle.warnings.join(' ')).toMatch(/Circular/);
    expect(cycle.project.motion?.states).toBeUndefined();
    expect(cycle.project.motion?.clips).toHaveLength(3);
    const invalid = await convert(source.replace('&"Power", 0, &"Pitch"','&"Power", 0, &"Missing"'));
    expect(invalid.warnings.join(' ')).toMatch(/Missing animation node/);
    const expression = await convert(source.replace('advance_condition = &"boost"','advance_expression = "move_to_danger()"'));
    expect(expression.warnings.join(' ')).toMatch(/expression-based/);
    expect(expression.project.motion?.transitions).toHaveLength(1);
    expect(JSON.stringify(expression.project)).not.toContain('move_to_danger');
    const loop = await convert(source.replace('advance_condition = &"boost"','').replace('switch_mode = 2','switch_mode = 0'));
    expect(loop.warnings.join(' ')).toMatch(/unconditional immediate/);
  });
});
