import {readFileSync} from 'node:fs';
import {unzipSync} from 'fflate';
import {describe,expect,it} from 'vitest';
import {Game,type GameHooks,type GameProject} from '@softn/game';
import {gameFiles} from '../src/bundle';
import {importGodot} from '../src/godot';

const archive=readFileSync(new URL('../../../examples/game-studio/Neon-Vault.zip',import.meta.url));
const files=new Map(Object.entries(unzipSync(new Uint8Array(archive))));
const source=new TextDecoder().decode(files.get('Neon-Vault/dash.tscn'));
async function convert(text:string,script?:string) {
  const test=new Map(files);
  test.set('Neon-Vault/dash.tscn',new TextEncoder().encode(text));
  if (script) test.set('Neon-Vault/dash.gd',new TextEncoder().encode(script));
  return importGodot(test,'Neon-Vault/dash.tscn');
}
async function play(project:GameProject) {
  const url='data:text/javascript;charset=utf-8,'+encodeURIComponent(String(gameFiles(project)['game.js']));
  const hooks:GameHooks=await import(/* @vite-ignore */ url);
  const game=new Game(project,hooks);
  game.restart();
  return game;
}

describe('Godot one-shots and scaled clocks',()=>{
  it.each(['scn','tscn'])('plays the native %s Neon Vault at independent rates with a custom RESET',async ext=>{
    const {project,warnings}=await importGodot(files,'Neon-Vault/dash.'+ext);
    expect(warnings.join(' ')).not.toMatch(/skipped|unsupported|failed/i);
    const graph=project.motion!;
    const state=graph.states!.find(s=>s.name==='Pilot')!;
    expect(graph.reference).toBe('RESET');
    expect(state.oneShot).toMatchObject({input:'Pilot/Course',clip:'Leap',timeScale:'JumpRate',eventTargets:[''],
      fadeIn:expect.closeTo(.07),fadeOut:expect.closeTo(.085)});
    expect(state.layer?.mode).toBe('additive');
    expect(project.code).toMatch(/game.requestMotion/);
    const game=await play(project);
    const object=(name:string)=>game.objects.get(project.nodes.find(n=>n.name===name)!.id)!;
    const tick=(count:number)=>{for(let i=0;i<count;i++) game.step(.025);};
    try {
      const rest=object('Hull').position.y;
      game.keys.add('s');
      tick(76);
      expect(game.motionState()?.parameters.Course).toBeCloseTo(.55);
      // The outer state's clock has already reached 1.9 s. A linked
      // TimeScale advances the course by just over one second.
      expect(object('Green').visible).toBe(false);
      game.keys.delete('s');
      for (const star of ['Star1','Star2','Star3']) {
        for (let i=0;i<158 && !object('Green').visible;i++) tick(1);
        expect(object('Green').visible).toBe(true);
        game.keys.add(' ');
        tick(1);
        game.keys.clear();
        expect(game.motionState()?.shots.Pilot.active).toBe(true);
        tick(23);
        expect(game.motionState()?.shots.Pilot.time).toBeCloseTo(.575);
        // Subtract .22 at the peak of Leap. Road has its own small bob.
        expect(object('Hull').position.y-rest).toBeGreaterThan(2.10);
        expect(object('Hull').position.y-rest).toBeLessThan(2.22);
        expect(object('Jets').visible).toBe(true);
        tick(35);
        expect(object(star).visible).toBe(true);
        expect(game.motionState()?.shots.Pilot.active).toBe(false);
        expect(object('Jets').visible).toBe(false);
      }
      expect(game.motionState()?.parameters.Course).toBe(0);
      game.restart();
      expect(object('Star3').visible).toBe(false);
      expect(game.motionState()?.shots.Pilot.active).toBe(false);
    } finally {game.dispose();}
  });

  it('honors Godot request constants, default rates, manual fades and aborts',async()=>{
    const {project,warnings}=await convert(source.replace('parameters/Course/scale=1.0',''),[
      'extends Node3D',
      '@onready var t = $Pilot',
      'func _ready():',
      '    t.set("parameters/Vault/request", AnimationNodeOneShot.ONE_SHOT_REQUEST_FIRE)',
      'func _process(dt):',
      '    if t.get("parameters/Vault/active") and Input.is_action_pressed("ui_left"):',
      '        t["parameters/Vault/request"] = AnimationNodeOneShot.ONE_SHOT_REQUEST_FADE_OUT',
      '    if Input.is_action_pressed("ui_right"):',
      '        t.set("parameters/Vault/request", AnimationNodeOneShot.ONE_SHOT_REQUEST_ABORT)',
    ].join('\n'));
    expect(warnings.join(' ')).not.toMatch(/GDScript skipped/);
    expect(project.motion!.parameters!.Course).toBe(1);
    const game=await play(project);
    try {
      game.step(.1);
      expect(game.motionState()?.shots.Pilot.weight).toBe(1);
      game.keys.add('a');
      game.step(.025);
      game.keys.clear();
      game.step(.05);
      expect(game.motionState()?.shots.Pilot).toMatchObject({active:true,fadingOut:true});
      game.keys.add('d');
      game.step(.01);
      expect(game.motionState()?.shots.Pilot.active).toBe(false);
    } finally {game.dispose();}
  });

  it('retains clips on faulty wiring and explains repeat and envelope approximations',async()=>{
    const cycle=await convert(source.replace('&"Vault",0,&"Course"','&"Vault",0,&"Vault"'));
    expect(cycle.warnings.join(' ')).toMatch(/Circular/);
    expect(cycle.project.motion!.clips).toHaveLength(3);
    const fx=await convert(source.replace('fadein_time=0.07',[
      'autorestart=true','autorestart_delay=0.6','autorestart_random_delay=0.5','fadein_time=0.07',
    ].join('\n')));
    expect(fx.project.motion!.states?.find(s=>s.oneShot)?.oneShot?.restart).toBeCloseTo(.6);
    expect(fx.warnings.join(' ')).toMatch(/fixed repeat/);
  });
});
