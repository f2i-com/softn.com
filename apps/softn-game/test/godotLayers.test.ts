import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { Game,createRig,makeNode,primitiveMesh,rigModel,type GameHooks,type GameProject } from '@softn/game';
import { gameFiles } from '../src/bundle';
import { importGodot } from '../src/godot';
import { methodKeys } from '../src/godot/animationLayer';

const zip=readFileSync(new URL('../../../examples/game-studio/Signal-Forge.zip',import.meta.url));
const entries=new Map(Object.entries(unzipSync(new Uint8Array(zip))));
const source=new TextDecoder().decode(entries.get('Signal-Forge/forge.tscn'));
const convert=(scene:string)=>importGodot(new Map([...entries,['Signal-Forge/forge.tscn',new TextEncoder().encode(scene)]]),
  'Signal-Forge/forge.tscn');
async function play(project:GameProject) {
  const url='data:text/javascript;charset=utf-8,'+encodeURIComponent(String(gameFiles(project)['game.js']));
  const hooks:GameHooks=await import(/* @vite-ignore */ url);
  const game=new Game(project,hooks);
  game.restart();
  return game;
}

describe('Godot track filters, additive layers and animation methods',()=>{
  it.each(['scn','tscn'])('plays native Signal Forge %s and receives the masked press and impact callbacks',async ext=>{
    const {project,warnings}=await importGodot(entries,'Signal-Forge/forge.'+ext);
    expect(warnings.join(' ')).not.toMatch(/skipped|failed|unsupported/i);
    const graph=project.motion!;
    expect(graph.current).toBe('Drive');
    const state=graph.states![0];
    expect(state.layer?.mode).toBe('additive');
    expect(state.layer?.mask).toHaveLength(17);
    expect(graph.clips.find(c=>c.name==='Blow')?.events).toEqual([{name:'Impact',time:expect.closeTo(1.385)}]);
    const markers=graph.clips.find(c=>c.name==='Clock')?.events;
    expect(markers?.map(m=>m.name)).toEqual(['open_gate','strike','unload']);
    expect(markers?.[1]).toMatchObject({target:'',args:[1]});
    expect(project.code).toContain('export function motionEvent');
    const game=await play(project);
    const object=(name:string)=>game.objects.get(project.nodes.find(n=>n.name===name)!.id)!;
    const tick=(n:number)=>{for(let i=0;i<n;i++)game.step(.05);};
    try {
      const ram=object('Casting'), beam=object('Bridge');
      // A missed signal advances the clock and leaves the press unloaded.
      tick(40);
      expect(object('One').visible).toBe(false);
      for (const name of ['One','Two','Three']) {
        tick(7);
        expect(object('Green').visible).toBe(true);
        game.keys.add(' ');
        tick(2);
        game.keys.clear();
        expect(game.motionState()?.parameters.Piston).toBe(1);
        tick(19);
        expect(object(name).visible).toBe(true);
        expect(object('Flare').visible).toBe(true);
        expect(ram.position.y).toBeCloseTo(3.36-1.144,2);
        expect(beam.position.y).toBeCloseTo(4.66);
        tick(12);
        expect(game.motionState()?.parameters.Piston).toBe(0);
        expect(object('Flare').visible).toBe(false);
      }
      game.restart();
      expect(object('Three').visible).toBe(false);
    } finally { game.dispose(); }
  });

  it('supports signed Add3 over its middle input and keeps the base outside a Blend2 filter',async()=>{
    const triple=source.replace('AnimationNodeAdd2','AnimationNodeAdd3')
      .replace('node_connections =','nodes/Reverse/node = SubResource("smash")\nnode_connections =')
      .replace('&"Piston",0,&"Idle",&"Piston",1,&"Impact"','&"Piston",0,&"Reverse",&"Piston",1,&"Idle",&"Piston",2,&"Impact"');
    const {project}=await convert(triple);
    const game=new Game(project);
    try {
      game.setMotionParameter('Piston',-.5);
      expect(game.motionState()?.weights).toEqual([{clip:'Clock',weight:1},{clip:'Blow',weight:.5}]);
    } finally {game.dispose();}
    const masked=await convert(source.replace('AnimationNodeAdd2','AnimationNodeBlend2').replace('add_amount','blend_amount'));
    expect(masked.project.motion!.states![0].layer).toMatchObject({mode:'override'});
    const second=new Game(masked.project);
    try {
      second.setMotionParameter('Piston',1);
      second.seekMotion(1.39);
      const x=(name:string)=>second.objects.get(masked.project.nodes.find(n=>n.name===name)!.id)!;
      expect(x('Casting').position.y).toBeCloseTo(3.36-1.057);
      expect(x('Bridge').position.y).toBeCloseTo(4.66);
    } finally {second.dispose();}
  });

  it('imports a named glTF bone track and bone-only filter through a Skeleton3D path',async()=>{
    vi.stubGlobal('ProgressEvent',Event);
    const rig=createRig(primitiveMesh('box'),2,1);
    rig.bones[1].name='Wrist';
    const gltf=rigModel(rig,makeNode('box','material')).source;
    const text=source
      .replace('[sub_resource','[ext_resource type="PackedScene" path="res://mech.gltf" id="mech"]\n[sub_resource')
      .replace('[sub_resource type="AnimationLibrary"',[
        'tracks/2/type = "rotation_3d"',
        'tracks/2/path = NodePath("Mech/Armature/Skeleton3D:Wrist")',
        'tracks/2/keys = PackedFloat32Array(0,1,0,0,0,1, 1,1,0,0,0.70710678,0.70710678)',
        '[sub_resource type="AnimationLibrary"',
      ].join('\n'))
      .replace('filters = ["Ram:position"]','filters = ["Mech/Armature/Skeleton3D:Wrist"]')
      .replace('[node name="Player"', '[node name="Mech" parent="." instance=ExtResource("mech")]\n[node name="Player"');
    const files=new Map(entries);
    files.set('Signal-Forge/forge.tscn',new TextEncoder().encode(text));
    files.set('Signal-Forge/mech.gltf',new TextEncoder().encode(gltf));
    try {
      const {project,warnings}=await importGodot(files,'Signal-Forge/forge.tscn');
      expect(warnings.join(' ')).not.toMatch(/unique|skipped/i);
      const id=project.nodes.find(n=>n.name==='Mech')!.id;
      const track=project.motion!.clips.find(c=>c.name==='Blow')!.tracks.find(t=>t.node===id)!;
      expect(track.pose![1]).toMatchObject({bone:1,rotation:[expect.closeTo(0),expect.closeTo(0),expect.closeTo(90)]});
      expect(project.motion!.states![0].layer?.mask).toEqual([{node:id,channels:[],bones:[1]}]);
    } finally {vi.unstubAllGlobals();}
  });

  it('retains unknown marker names as data, refuses expressions and never dispatches arbitrary methods',async()=>{
    const {project,warnings}=await convert(source.replace('&"strike"','&"constructor"'));
    expect(warnings.join(' ')).toContain('no matching translated method');
    expect(project.code).not.toContain('constructor');
    expect(project.motion?.clips.find(c=>c.name==='Clock')?.events?.[1].name).toBe('constructor');
    for (const value of ['call_user_code()', '["nested"]','{"key":"value"}','null']) {
      expect(()=>methodKeys('{"times":[0],"values":[{"method":"fire","args":['+value+']}]}','',1)).toThrow();
    }
    expect(methodKeys('{"times":[0],"values":[{"method":"fire","args":["tag",false,5]}]}','',1)[0].args)
      .toEqual(['tag',false,5]);
  });
});
