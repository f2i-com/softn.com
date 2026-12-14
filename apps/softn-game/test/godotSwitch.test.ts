import {readFileSync} from 'node:fs';
import {unzipSync} from 'fflate';
import {describe,expect,it} from 'vitest';
import {Game,type GameHooks,type GameProject} from '@softn/game';
import {gameFiles} from '../src/bundle';
import {importGodot} from '../src/godot';

const archive=readFileSync(new URL('../../../examples/game-studio/Beacon-Bay.zip',import.meta.url));
const files=new Map(Object.entries(unzipSync(new Uint8Array(archive))));
const source=new TextDecoder().decode(files.get('Beacon-Bay/bay.tscn'));
async function convert(scene:string,script?:string) {
  const copy=new Map(files);
  copy.set('Beacon-Bay/bay.tscn',new TextEncoder().encode(scene));
  if(script) copy.set('Beacon-Bay/bay.gd',new TextEncoder().encode(script));
  return importGodot(copy,'Beacon-Bay/bay.tscn');
}
async function play(project:GameProject) {
  const url='data:text/javascript;charset=utf-8,'+encodeURIComponent(String(gameFiles(project)['game.js']));
  const hooks:GameHooks=await import(/* @vite-ignore */ url);
  const game=new Game(project,hooks);
  game.restart();
  return game;
}

describe('Godot transition inputs and seek requests',()=>{
  it('retains clips when a selector has ambiguous input names',async()=>{
    const {project,warnings}=await convert(source.replace('input_1/name="West"','input_1/name="East"'));
    expect(warnings.join(' ')).toContain('Invalid motion input selector');
    expect(project.motion?.states).toBeUndefined();
    expect(project.motion?.clips).toHaveLength(4);
  });

  it('reads an initial index, permits StringName requests and warns about custom fades',async()=>{
    const {project,warnings}=await convert(source
      .replace('[sub_resource type="AnimationNodeTransition"', '[sub_resource type="Curve" id="curve"]\n\n$&')
      .replace('xfade_time=','xfade_curve=SubResource("curve")\nxfade_time=')
      .replace('parameters/Flash/seek_request=', 'parameters/Compass/current_index=1\nparameters/Flash/seek_request='),
    'extends Node3D\n@onready var tree: AnimationTree = $Beacon\n' +
    'func _ready():\n    if tree.get("parameters/Compass/current_index") == 1:\n' +
    '        tree.set("parameters/Compass/transition_request", &"East")\n');
    expect(warnings.join(' ')).toContain('linear weight');
    const state=project.motion!.states!.find(s=>s.name==='Beacon/Compass')!;
    expect(state.selector?.initial).toBe('West');
    const game=await play(project);
    try {
      game.step(.05);
      expect(game.motionState()?.inputs[state.name].name).toBe('East');
    } finally {game.dispose();}
  });

  it.each(['scn','tscn'])('plays three rescues with the native %s Compass and Flash',async ext=>{
    const {project,warnings}=await importGodot(files,'Beacon-Bay/bay.'+ext);
    expect(warnings.join(' ')).not.toMatch(/skipped|unsupported|failed/i);
    const graph=project.motion!;
    const compass=graph.states!.find(s=>s.name==='Beacon/Compass')!.selector!;
    expect(compass.fade).toBeCloseTo(.391);
    expect(compass.inputs.map(item=>item.name)).toEqual(['Harbour','West','East']);
    expect(graph.states!.find(s=>s.name==='Beacon/Flash')).toMatchObject({seekable:true,seekTime:1});
    expect(project.code).toContain('game.setMotionInput');
    expect(project.code).toContain('game.seekMotionInput');
    const game=await play(project);
    const object=(name:string)=>game.objects.get(project.nodes.find(n=>n.name===name)!.id)!;
    const tick=(count:number)=>{for(let i=0;i<count;i++) game.step(.05);};
    try {
      tick(5);
      const rest=object('Echo').scale.x;
      for(const [key,heading,target] of [['d','East','EastSafe'],['a','Harbour','MidSafe'],['a','West','WestSafe']]){
        game.keys.add(key); tick(3); game.keys.clear();
        expect(game.motionState()?.inputs['Beacon/Compass']).toMatchObject({name:heading,fading:true});
        tick(12);
        expect(game.motionState()?.inputs['Beacon/Compass'].fading).toBe(false);
        game.keys.add(' '); tick(4); game.keys.clear();
        expect(game.motionState()?.times['Beacon/Flash']).toBeCloseTo(.15);
        expect(object('Echo').scale.x).toBeGreaterThan(rest);
        tick(16);
        expect(object(target).visible).toBe(true);
      }
      game.restart();
      expect(object('EastSafe').visible).toBe(false);
    } finally {game.dispose();}
  });
});
