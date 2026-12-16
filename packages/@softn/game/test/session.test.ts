import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { archiveScene, createProject, makeNode, validateProject } from '../src/project';
import { createGameSession, gameStateHash, replayGame, type GameInput, type GameSession } from '../src/session';
import { LogicDebugger } from '../src/graph';

const directory=new URL('../../../../examples/game-studio/sinder/',import.meta.url);
const fixture=()=>validateProject(JSON.parse(readFileSync(new URL('Sinder.game.json',directory),'utf8')));
const options={mode:'headless',clock:'manual',seed:42} as const;
const player=makeNode('box','player',{role:'player'});
const simple={...createProject(),nodes:[player]};
let session:GameSession;
afterEach(()=>{
  session?.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the Sinder island project',()=>{
  it('runs the real scene, completion and rail collision with a frozen clock and no graphics',async()=>{
    const forbid=vi.fn(()=>{throw Error('browser-only operation');});
    vi.stubGlobal('document',{createElement:forbid});
    vi.stubGlobal('requestAnimationFrame',forbid);
    vi.stubGlobal('ResizeObserver',forbid);
    const {scene}=archiveScene(fixture());
    expect(scene.agent).toBe(true);
    session=createGameSession(scene,{},options);
    expect(session.observe().status).toBe('preparing');
    await session.ready;
    expect(session.observe()).toMatchObject({tick:0,runId:1,status:'ready',objectives:[]});
    expect(session.observe().nearby[0]).toMatchObject({id:'sinder',distance:3,available:false});
    const interact=()=>session.perform('game.interact',{target:'sinder'});
    await expect(interact()).rejects.toMatchObject({code:'NOT_AVAILABLE'});
    const {state,ticksApplied}=await session.advance(60,['forward']);
    expect(ticksApplied).toBe(60);
    expect(session.game.time).toBe(1);
    expect(state.player!.position[2]).toBeCloseTo(-1.975,4);
    expect(state.nearby[0]).toMatchObject({id:'sinder',available:true});
    await new Promise(resolve=>setTimeout(resolve,40));
    expect(session.observe()).toEqual(state);
    const {state:done}=await interact();
    expect(done.objectives).toEqual(['meet_sinder']);
    expect(done.events).toEqual([{type:'interaction',target:'sinder',objective:'meet_sinder',message:'Welcome to the quay!'}]);
    await expect(interact()).rejects.toMatchObject({code:'NOT_AVAILABLE'});
    expect(session.observe()).toEqual(done);
    const {state:rail}=await session.advance(120,['forward']);
    expect(rail.player!.position[2]).toBeCloseTo(-3.9052,3);
    expect(session.game.keys.size).toBe(0);
    expect(forbid).not.toHaveBeenCalled();
  });

  it('replays the published commands ten times on fresh physics and detects divergent input',async()=>{
    session=createGameSession(fixture(),{},options);
    await session.ready;
    const replay=JSON.parse(readFileSync(new URL('Sinder.replay.json',directory),'utf8'));
    for(let i=0;i<10;i++){
      const run=await replayGame(session,replay);
      expect(run.runId).toBe(i+2);
      expect(run.tick).toBe(60);
      expect(run.objectives).toEqual(['meet_sinder']);
      expect(gameStateHash(run)).toBe(replay.commands[1].hash);
    }
    replay.commands[0].inputs=['left'];
    await expect(replayGame(session,replay)).rejects.toMatchObject({code:'REPLAY_DIVERGED',tick:60});
    await expect(replayGame(session,{...replay,projectDigest:'different'})).rejects.toMatchObject({code:'INVALID_INPUT'});
  });

  it('uses one jump edge, stops at the last pickup and drops all held inputs',async()=>{
    session=createGameSession(fixture(),{},options);
    await session.ready;
    await session.advance(2);
    const jump=vi.spyOn(session.game,'jump');
    const raised=await session.advance(10,['jump']);
    expect(jump).toHaveBeenCalledTimes(1);
    expect(raised.state.player!.position[1]).toBeGreaterThan(.5);
    session.dispose();
    const collect=vi.fn(),win=vi.fn();
    session=createGameSession({...simple,nodes:[player,makeNode('coin','ticket',{role:'pickup'})]},{collect,win},options);
    await session.ready;
    const finish=await session.advance(10,['jump','right']);
    expect(finish).toMatchObject({ticksApplied:1,state:{terminal:true,inventory:['ticket'],score:1}});
    expect(session.game.keys.size).toBe(0);
    expect(collect).toHaveBeenCalledTimes(1);
    expect(win).toHaveBeenCalledTimes(1);
    await expect(session.advance(1)).rejects.toMatchObject({code:'NOT_AVAILABLE'});
  });

  it('does not leak hidden targets or allow bypassing quest prerequisites',async()=>{
    const npc=makeNode('box','innkeeper',{interaction:{radius:1,objective:'tea',message:'Tea!',requires:'ticket'}});
    const hidden=makeNode('box','key',{hidden:true,interaction:{radius:1,objective:'ticket',message:'Secret'}});
    const project={...simple,nodes:[player,npc,hidden],streaming:{cellSize:4,radius:1}};
    session=createGameSession(archiveScene(project).scene,{},options);
    await session.ready;
    expect(session.observe().nearby.map(t=>t.id)).toEqual(['innkeeper']);
    expect(session.game.interact('innkeeper')).toBe(false);
    expect(session.game.interact('key')).toBe(false);
    session.game.objectives.add('ticket');
    expect(session.game.interact('innkeeper')).toBe(true);
    expect(session.game.interact('innkeeper')).toBe(false);
  });
});

describe('non-spatial orders',()=>{
  it('accepts only available explicit orders and stops on a scripted objective without an avatar',async()=>{
    const use=vi.fn(()=>true);
    session=createGameSession(createProject(),{
      commands:()=>[{id:'open_gate',available:true},{id:'ship',available:false}],
      terminal:game=>game.runTick===3,
      use,
    },options);
    await session.ready;
    expect(session.observe().player).toBeNull();
    expect(session.observe().nearby).toEqual([
      {role:'command',id:'open_gate',available:true},{role:'command',id:'ship',available:false},
    ]);
    expect(session.game.interact()).toBe(false);
    await expect(session.perform('game.interact',{target:'ship'})).rejects.toMatchObject({code:'NOT_AVAILABLE'});
    await session.perform('game.interact',{target:'open_gate'});
    expect(use).toHaveBeenCalledTimes(1);
    expect(use).toHaveBeenCalledWith(session.game,'open_gate');
    const batch=await session.advance(60);
    expect(batch).toMatchObject({ticksApplied:3,state:{tick:3,terminal:true}});
    expect(batch.state.nearby.every(c=>!c.available)).toBe(true);
    expect(session.game.interact('open_gate')).toBe(false);
    await expect(session.advance(1)).rejects.toMatchObject({code:'NOT_AVAILABLE'});
  });

  it('never overrides a spatial target or bypasses its distance check',async()=>{
    const gate=makeNode('box','gate',{position:[10,0,0],interaction:{radius:1,objective:'open',message:'Open'}});
    const use=vi.fn(()=>true);
    session=createGameSession({...simple,nodes:[player,gate]},{
      commands:()=>[{id:'gate',available:true}],use,
    },options);
    await session.ready;
    expect(session.observe().nearby).toMatchObject([{id:'gate',distance:10,available:false}]);
    await expect(session.perform('game.interact',{target:'gate'})).rejects.toMatchObject({code:'NOT_AVAILABLE'});
    expect(use).not.toHaveBeenCalled();
  });
});

describe('manual game clock',()=>{
  it('pumps deferred physics after an interaction restart and waits for the new script',async()=>{
    const walls=Array.from({length:32},(_,i)=>makeNode('box','wall'+i,{
      position:[i*3+3,0,0],body:{type:'static'},
    }));
    let unlock!:()=>void;
    const next=new Promise<void>(resolve=>{unlock=resolve;});
    const scene={...simple,nodes:[player,...walls,makeNode('box','checkpoint',{
      interaction:{objective:'checkpoint',radius:1,message:'Again!'},
    })]};
    session=createGameSession(scene,{
      start(game){if(game.runId===2)return next;},
      interact(game){game.restart();},
    },options);
    await session.ready;
    await expect(session.perform('game.interact',{target:'bad id'})).rejects.toMatchObject({code:'NOT_AVAILABLE'});
    const restart=session.perform('game.interact',{target:'checkpoint'});
    await expect(session.advance(1)).rejects.toMatchObject({code:'BUSY'});
    unlock();
    expect(await restart).toMatchObject({state:{runId:2,status:'ready',tick:0,objectives:[]}});
    expect(session.game.physics.preparing).toBe(false);
    expect((await session.advance(1)).ticksApplied).toBe(1);
  });

  it('bounds a stalled command restart and releases input',async()=>{
    vi.useFakeTimers();
    session=createGameSession(simple,{
      start(game){if(game.runId>1)return new Promise(()=>{});},
      update(game){game.restart();},
    },options);
    await session.ready;
    const failure=expect(session.advance(60,['forward'])).rejects.toMatchObject({code:'TIMEOUT'});
    await vi.advanceTimersByTimeAsync(5000);
    await failure;
    expect(session.game.keys.size).toBe(0);
    expect(session.observe().status).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds commands before changing any simulation state',async()=>{
    expect(()=>createGameSession(simple,{},{...options,clock:'realtime'})).toThrow('INVALID_INPUT');
    expect(()=>createGameSession(simple,{},{...options,requires:['gpu-readback']})).toThrow('UNSUPPORTED_FEATURE: gpu-readback');
    expect(()=>createGameSession(simple,{},{...options,seed:-1})).toThrow('INVALID_INPUT');
    session=createGameSession(simple,{},options);
    await session.ready;
    const before=session.observe();
    for(const ticks of [-1,0,1.1,601,Infinity,NaN])
      await expect(session.advance(ticks,['jump'])).rejects.toMatchObject({code:'INVALID_INPUT'});
    for(const inputs of [['left','right'],['backward','forward'],['jump','jump'],['w'],['__proto__']])
      await expect(session.advance(2,inputs as GameInput[])).rejects.toMatchObject({code:'INVALID_INPUT'});
    await expect(session.perform('game.interact',{target:'player',extra:0})).rejects.toMatchObject({code:'INVALID_INPUT'});
    await expect(session.reset(NaN)).rejects.toMatchObject({code:'INVALID_INPUT'});
    expect(session.observe()).toEqual(before);
    expect(session.game.keys.size).toBe(0);
  });

  it('does not count a pending start, paused debugger, restart or travel as extra ticks',async()=>{
    const debug=new LogicDebugger();
    let unlock!:()=>void;
    const start=new Promise<void>(resolve=>{unlock=resolve;});
    const open=vi.fn();
    session=createGameSession(simple,{debugger:debug,start:()=>start,
      session:{id:'home',levels:[{id:'quay',name:'Quay'}],open},
      update(game){if(game.runTick===3)void game.travel('quay');},
    },options);
    await expect(session.advance(1)).rejects.toMatchObject({code:'NOT_READY'});
    unlock();
    await session.ready;
    debug.pause();
    expect(session.game.stepFixed()).toBe(false);
    await expect(session.advance(1)).rejects.toMatchObject({code:'NOT_READY'});
    debug.resume();
    const receipt=await session.advance(60,['forward']);
    expect(receipt).toMatchObject({ticksApplied:3,state:{tick:3,status:'loading'}});
    expect(open).toHaveBeenCalledExactlyOnceWith('quay',expect.objectContaining({from:'home'}));
    expect(session.game.keys.size).toBe(0);
    expect(session.recording().commands[0].transition).toBe('quay');
    await expect(session.advance(1)).rejects.toMatchObject({code:'NOT_READY'});
    session.dispose();
    session=createGameSession(simple,{update(game){if(game.runTick===4)game.restart();}},options);
    await session.ready;
    expect(await session.advance(60,['forward'])).toMatchObject({ticksApplied:4,state:{tick:0,runId:2}});
  });

  it('waits for required scenery, cancels stale setup and fails on unavailable cells',async()=>{
    const {scene}=archiveScene({...simple,nodes:[player,makeNode('box','bench')],
      streaming:{cellSize:4,focus:'player',radius:1}});
    const bench=makeNode('box','bench');
    let reads=0;
    const loadWorldCell=vi.fn(async()=>++reads===1 ? new Promise<never>(()=>{}) : [bench]);
    session=createGameSession(scene,{loadWorldCell},options);
    const stale=session.ready;
    const reset=await session.reset();
    expect(await stale).toBe(false);
    expect(reset).toMatchObject({status:'ready',tick:0});
    expect(session.game.objects.has('bench')).toBe(true);
    session.dispose();
    vi.spyOn(console,'error').mockImplementation(()=>{});
    session=createGameSession(scene,{loadWorldCell:async()=>[]},options);
    await expect(session.ready).rejects.toMatchObject({code:'UNSUPPORTED_FEATURE',feature:'world-cell'});
    expect(session.observe().status).toBe('failed');
    expect(session.game.disposed).toBe(true);
  });

  it('yields every 30 ticks, interrupts immediately and never leaves a stuck key',async()=>{
    session=createGameSession(simple,{},options);
    await session.ready;
    const controller=new AbortController();
    const first=session.advance(600,['forward'],controller.signal);
    expect(session.observe()).toMatchObject({status:'advancing',tick:30});
    await expect(session.advance(1)).rejects.toMatchObject({code:'BUSY'});
    controller.abort();
    expect(await first).toMatchObject({ticksApplied:30,cancelled:true,state:{tick:30}});
    expect(session.game.keys.size).toBe(0);
    const second=session.advance(120,['left']);
    session.pause();
    expect(await second).toMatchObject({ticksApplied:30,cancelled:true,state:{tick:60,status:'paused'}});
    await expect(session.advance(1)).rejects.toMatchObject({code:'NOT_READY'});
    session.resume();
    expect(await session.advance(1)).toMatchObject({ticksApplied:1,state:{tick:61}});
    const third=session.advance(120,['right']);
    session.dispose();
    expect(await third).toMatchObject({ticksApplied:30,cancelled:true,state:{status:'disposed'}});
    expect(session.game.keys.size).toBe(0);
    await expect(session.reset()).rejects.toMatchObject({code:'NOT_READY'});
  });

  it('recreates script closures, seeded random state, timers and scratch storage',async()=>{
    const values:number[]=[];
    const factory=vi.fn(()=>({
      start(game:GameSession['game']){
        game.temporary.set('step',game.random());
        game.after(1,()=>values.push(game.temporary.get('step') as number));
      },
    }));
    session=createGameSession(simple,factory,options);
    await session.ready;
    const first=session.game;
    await session.advance(59);
    expect(values).toEqual([]);
    await session.advance(1);
    await session.reset(42);
    expect(first.temporary.size).toBe(0);
    await session.advance(60);
    await session.reset(43);
    await session.advance(60);
    expect(factory).toHaveBeenCalledTimes(3);
    expect(values[0]).toBe(values[1]);
    expect(values[2]).not.toBe(values[1]);
  });

  it('times out a stalled script and ignores late completion',async()=>{
    vi.useFakeTimers();
    session=createGameSession(simple,{start:()=>new Promise(()=>{})},options);
    const failed=expect(session.ready).rejects.toMatchObject({code:'TIMEOUT'});
    await vi.advanceTimersByTimeAsync(30000);
    await failed;
    expect(session.game.disposed).toBe(true);
    expect(session.observe().status).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports truncation and does not advertise a wall-clock script as replayable',async()=>{
    const nodes=Array.from({length:70},(_,i)=>makeNode('coin','p'+i,{role:'pickup'}));
    session=createGameSession({...simple,nodes:[player,...nodes],code:'setTimeout(fn, 1)'},{},options);
    await session.ready;
    const state=session.observe();
    expect(state.nearby).toHaveLength(64);
    expect(state.nearby.slice(0,3).map(t=>t.id)).toEqual(['p0','p1','p10']);
    expect(state.truncated).toBe(true);
    expect(state.replayable).toBe(false);
  });
});
