import { startGameDriver, type Game, type GameHooks, type GameTarget, type GameCommand, type InteractionEvent } from './game';
import { type GameProject, type Vec3 } from './project';
import { sha256 } from '../../bundle-format/src/sha256';

export const gameRuntimeBuild='@softn/game@0.0.63';
const gameInputKeys={forward:'w',backward:'s',left:'a',right:'d',jump:' '} as const;
export type GameInput=keyof typeof gameInputKeys;
export type GameStatus='preparing'|'ready'|'advancing'|'loading'|'paused'|'failed'|'disposed';
export interface GameSessionOptions {
  mode:'rendered'|'headless';
  clock:'realtime'|'manual';
  canvas?:HTMLCanvasElement;
  seed?:number;
  /** Prefer the host's verified digest, which includes script and archive assets. */
  projectDigest?:string;
  runtimeBuild?:string;
  /** Set false for external data, wall-clock timers or uncontrolled random sources. */
  replayable?:boolean;
  /** Gameplay features the author knows cannot be simulated. */
  requires?:('gpu-readback'|'unmanaged-dom'|'collision-data')[];
  /** For differential testing. Not included in a normal recording. */
  onTick?(state:GameObservation):void;
}
export interface GameObservation {
  status:GameStatus;
  runId:number;
  scene:string;
  tick:number;
  terminal:boolean;
  score:number;
  player:{id:string;position:Vec3;rotation:Vec3}|null;
  inventory:string[];
  objectives:string[];
  nearby:((GameTarget & {distance:number;role:'npc'|'solid'|'pickup'}) | (GameCommand & {role:'command'}))[];
  truncated:boolean;
  events:InteractionEvent[];
  publicState?:Record<string,unknown>;
  replayable:boolean;
}
export interface GameBatch {
  ticksApplied:number;
  cancelled:boolean;
  state:GameObservation;
}
type ReplayInput={ticks:number;inputs:GameInput[]}|{target:string};
export interface GameReplay {
  version:1;
  projectDigest:string;
  runtimeBuild:string;
  tickRate:60;
  seed:number;
  replayable:boolean;
  commands:(ReplayInput & {tick:number;hash:string;transition?:string})[];
}
export interface GameSession {
  readonly game:Game;
  readonly ready:Promise<boolean>;
  observe():GameObservation;
  advance(ticks:number,inputs?:readonly GameInput[],signal?:AbortSignal):Promise<GameBatch>;
  perform(action:string,args:Record<string,unknown>):Promise<GameBatch>;
  reset(seed?:number):Promise<GameObservation>;
  recording():GameReplay;
  pause():void;
  resume():void;
  dispose():void;
}

function sessionFault(code:string,feature?:string) {
  return Object.assign(new Error(feature ? code+': '+feature : code),{code,feature});
}
const yieldGameTurn=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
const validGameSeed=(n:number)=>Number.isInteger(n) && n>=0 && n<=0xffffffff;
function validateGameBatch(ticks:number,inputs:readonly GameInput[]) {
  if(!Number.isInteger(ticks) || ticks<1 || ticks>600 || !Array.isArray(inputs) ||
    inputs.length>5 || new Set(inputs).size!==inputs.length ||
    Array.from(inputs).some(k=>typeof k!=='string' || !Object.prototype.hasOwnProperty.call(gameInputKeys,k)) ||
    inputs.includes('left') && inputs.includes('right') ||
    inputs.includes('forward') && inputs.includes('backward'))throw sessionFault('INVALID_INPUT');
}

function gameDigest(value:unknown) {
  const json=JSON.stringify(value,(_,part)=> {
    if(!part || Array.isArray(part) || typeof part!=='object')return part;
    const copy:Record<string,unknown>=Object.create(null);
    for(const k of Object.keys(part).sort())copy[k]=part[k];
    return copy;
  });
  return Array.from(sha256(new TextEncoder().encode(json)),b=>b.toString(16).padStart(2,'0')).join('');
}

/** Only simulation data participates. Two independently authorised runs can be compared. */
export function gameStateHash(state:GameObservation) {
  const {runId:_runId,status:_status,replayable:_replayable,...simulation}=state;
  return gameDigest(simulation);
}

/** No command can change the end of this run. After a loss Logic may still start the next one. */
const isOver=(game:Game)=>game.terminal && !game.goesOn;

function gameSnapshot(game:Game,status:GameStatus,runId:number,replayable:boolean):GameObservation {
  const player=game.player;
  const nearby:(GameTarget & {distance:number;role:'npc'|'solid'|'pickup'})[]=[];
  function add(t:GameTarget,role:'npc'|'solid'|'pickup') {
    if(!player)return;
    const [x,y,z]=t.position;
    nearby.push({...t,role,distance:Math.hypot(x-player.position.x,y-player.position.y,z-player.position.z)});
  }
  const prepared=status!=='preparing' && status!=='failed' && status!=='disposed';
  const terminal=prepared ? isOver(game) : game.won;
  const active=status!=='paused' && status!=='loading' && !terminal;
  if(prepared) {
    for(const t of game.interactions())add({...t,available:t.available && active},'npc');
    for(const node of [...game.pickups,...game.solids]) {
      const object=game.objects.get(node.id);
      if(object?.visible)add({id:node.id,position:object.position.toArray(),available:false},
        node.role==='solid'?'solid':'pickup');
    }
  }
  nearby.sort((a,b)=>a.distance-b.distance || (a.id<b.id ? -1 : 1));
  const targets:GameObservation['nearby']=nearby;
  if(prepared && !player)for(const c of game.commands())targets.push({id:c.id,role:'command',available:c.available && active});
  const state:GameObservation={
    status,runId,scene:game.levelId,tick:game.runTick,terminal,score:game.totalScore,
    player:player && prepared ? {id:game.playerId,position:player.position.toArray(),
      rotation:[player.rotation.x,player.rotation.y,player.rotation.z]} : null,
    inventory:[...game.inventory].sort(),objectives:[...game.objectives].sort(),
    nearby:targets.slice(0,64),truncated:targets.length>64,events:game.events.map(e=>({...e})),replayable,
  };
  if(prepared && game.hooks.publicState)state.publicState=game.hooks.publicState(game);
  return state;
}

/** No frames or elapsed wall time are required to finish a manual startup. */
async function settleGame(game:Game) {
  while(!game.disposed) {
    while(!game.disposed && game.preparingPhysics) {
      game.preparePhysics();
      if(game.preparingPhysics)await yieldGameTurn();
    }
    if(game.disposed)return;
    const run=game.runId;
    await game.scriptReady;
    if(game.disposed)return;
    // A start hook may itself restart the level after asynchronous work.
    if(game.runId!==run)continue;
    if(game.project.streaming) {
      game.updateWorld();
      while(!game.disposed && game.runId===run && game.worldStats.pending) {
        await yieldGameTurn();
        if(!game.disposed)game.updateWorld();
      }
      if(game.worldStats.errors)throw sessionFault('UNSUPPORTED_FEATURE','world-cell');
    }
    if(game.runId===run)return;
  }
}

/** Game Studio and SDK sessions use the same Game, physics, graph and hook order.
 * A factory recreates stateful script closures on reset. Project code is never evaluated here. */
export function createGameSession(project:GameProject, hooks:GameHooks|(()=>GameHooks),
    options:GameSessionOptions):GameSession {
  const manual=options.clock==='manual', headless=options.mode==='headless';
  let seed=options.seed ?? 42;
  if(!validGameSeed(seed) || (!manual && options.clock!=='realtime') ||
     (headless ? !manual : options.mode!=='rendered' || !options.canvas))throw sessionFault('INVALID_INPUT');
  if(headless && options.requires?.length)throw sessionFault('UNSUPPORTED_FEATURE',options.requires[0]);
  if(headless && project.nodes.some(node=>node.kind==='mesh' && !node.mesh || node.kind==='gltf' && !node.model))
    throw sessionFault('UNSUPPORTED_FEATURE','collision-data');
  const deterministic=manual && options.replayable!==false && !project.backend &&
    !project.levels?.some(l=>l.url) && !/\b(?:Math\.random|Date\.now|performance\.now|setTimeout|setInterval|fetch)\s*\(/.test(project.code ?? '');
  let driver:ReturnType<typeof startGameDriver>;
  let generation=0, runBase=0, paused=false, interrupted=false, disposed=false, failed=false;
  let preparing=false, advancing=false;
  let commands:GameReplay['commands']=[];
  let replayable=deterministic, projectDigest=options.projectDigest;
  let stopSetup:(()=>void)|undefined;
  const status=():GameStatus=>{
    if(disposed)return 'disposed';
    if(failed)return 'failed';
    const g=driver.game;
    if(g.disposed)return 'disposed';
    if(preparing || g.preparingPhysics)return 'preparing';
    if(g.loadingLevel || g.nextLevel)return 'loading';
    // A game can freeze its clock during dialogue while still accepting a
    // semantic "continue" choice. A host pause always takes precedence.
    if(paused || g.hooks.debugger?.blocked || (g.paused && !g.interactions().some(t=>t.available)))return 'paused';
    return advancing ? 'advancing' : 'ready';
  };
  const observe=()=>gameSnapshot(driver.game,status(),runBase+driver.game.runId,replayable);
  const stop=()=>{
    stopSetup?.();
    driver.dispose();
  };
  const bounded=async<T>(work:Promise<T>,milliseconds:number)=>{
    let timeout:ReturnType<typeof setTimeout>|undefined;
    let cancel!:()=>void;
    const deadline=new Promise<false>((resolve,reject)=>{
      stopSetup=cancel=()=>resolve(false);
      timeout=setTimeout(()=>reject(sessionFault('TIMEOUT')),milliseconds);
    });
    try {
      return await Promise.race([deadline,work]);
    } finally {
      if(timeout!==undefined)clearTimeout(timeout);
      if(stopSetup===cancel)stopSetup=undefined;
    }
  };
  const boot=async(instance:ReturnType<typeof startGameDriver>,token:number)=>{
    try {
      const ready=await bounded(instance.ready.then(async started=>{
        if(!started)return false;
        await settleGame(instance.game);
        return !instance.game.disposed;
      }),30000);
      if(!ready || disposed || generation!==token)return false;
      instance.draw();
      instance.play();
      return true;
    } catch(error) {
      if(generation!==token || disposed)return false;
      failed=true;
      instance.dispose();
      throw error;
    } finally {
      if(generation===token)preparing=false;
    }
  };
  const start=()=>{
    preparing=true;
    paused=failed=interrupted=false;
    commands=[];
    replayable=deterministic;
    try {
      driver=startGameDriver(project,typeof hooks==='function' ? hooks() : hooks,
        headless ? undefined : options.canvas,options.clock,seed);
    } catch(error) {
      preparing=false;
      failed=true;
      throw error;
    }
    return boot(driver,++generation);
  };
  let ready=start();
  function admit(interaction=false) {
    if(advancing)throw sessionFault('BUSY');
    const game=driver.game;
    if(!manual || status()!=='ready' || !interaction && game.paused)throw sessionFault('NOT_READY');
    if(isOver(game))throw sessionFault('NOT_AVAILABLE');
    return game;
  }
  function record(input:ReplayInput,state:GameObservation) {
    if(commands.length>=1024){replayable=state.replayable=false;return;}
    const transition=driver.game.nextLevel;
    commands.push({...input,tick:state.tick,hash:gameStateHash(state),...(transition && {transition})});
  }
  // Both an interaction and a tick can restart physics or activate cells.
  // There is no next display frame to finish this work in a manual session.
  async function finishBatch(game:Game,run:number) {
    if(disposed || game.disposed || game.nextLevel || game.loadingLevel)return;
    if(game.runId!==run || game.worldStats.pending || game.worldStats.errors)
      await bounded(settleGame(game),5000);
    if(!disposed && !game.disposed && !game.nextLevel)driver.draw();
  }
  async function advance(ticks:number,inputs:readonly GameInput[]=[],signal?:AbortSignal):Promise<GameBatch> {
    validateGameBatch(ticks,inputs);
    const game=admit(),start=game.acceptedTicks;
    let run=game.runId;
    const held=[...inputs];
    advancing=true;
    interrupted=false;
    try {
      if(!signal?.aborted) {
        // Asked for between two commands, by a start rule for example. It belongs to this one.
        if(game.restartAsked()) {
          await finishBatch(game,run);
          run=game.runId;
        }
        for(const input of held)game.setKey(gameInputKeys[input],true);
        if(held.includes('jump'))game.jump();
      }
      for(let n=0;n<ticks;n++) {
        if(signal?.aborted || interrupted || game.paused || status()!=='advancing' || game.runId!==run || isOver(game))break;
        if(!game.stepFixed())break;
        // In 2D a jump is as high as the button is held.
        if(n===0 && held.includes('jump') && !game.flat)game.setKey(' ',false);
        options.onTick?.(observe());
        if(game.disposed || game.loadingLevel || isOver(game) || game.runId!==run)break;
        if((n+1)%30===0 && n+1<ticks)await yieldGameTurn();
      }
      await finishBatch(game,run);
    } catch(error) {
      failed=true;
      driver.dispose();
      throw error;
    } finally {
      game.clearInput();
      advancing=false;
    }
    const ticksApplied=game.acceptedTicks-start;
    const state=observe();
    if(ticksApplied && !disposed)record({ticks:ticksApplied,inputs:held},state);
    return {ticksApplied,cancelled:!!signal?.aborted || interrupted || disposed,state};
  }
  async function perform(action:string,args:Record<string,unknown>):Promise<GameBatch> {
    if(action!=='game.interact')throw sessionFault('UNKNOWN_ACTION');
    if(!args || Array.isArray(args) || typeof args.target!=='string' || !args.target || args.target.length>80 ||
        Object.keys(args).length!==1 || !Object.prototype.hasOwnProperty.call(args,'target'))throw sessionFault('INVALID_INPUT');
    const game=admit(true),run=game.runId;
    if(!observe().nearby.some(t=>t.available && t.id===args.target))throw sessionFault('NOT_AVAILABLE');
    try {
      advancing=true;
      if(game.interact(args.target)) {
        game.restartAsked();
        await finishBatch(game,run);
        advancing=false;
        const state=observe();
        if(!disposed)record({target:args.target},state);
        return {ticksApplied:0,cancelled:disposed,state};
      }
    } catch(error) {
      // An interaction can throw after applying a reward. Never admit a
      // second write into the potentially partially committed simulation.
      failed=true;
      driver.dispose();
      throw error;
    } finally {
      advancing=false;
    }
    throw sessionFault('NOT_AVAILABLE');
  }
  async function reset(next=seed) {
    if(!validGameSeed(next))throw sessionFault('INVALID_INPUT');
    if(disposed || advancing)throw sessionFault(disposed?'NOT_READY':'BUSY');
    runBase+=driver.game.runId;
    stop();
    seed=next;
    ready=start();
    if(!await ready)throw sessionFault('CANCELLED');
    return observe();
  }
  return {
    get ready(){return ready;},
    get game(){return driver.game;},
    advance,perform,reset,observe,
    pause(){if(!disposed){paused=interrupted=true;driver.suspend(true);}},
    resume(){if(!disposed){paused=false;driver.suspend(false);}},
    dispose(){if(!disposed){disposed=true;interrupted=true;stop();commands=[];}},
    recording(){
      projectDigest??=gameDigest(project);
      return {version:1,projectDigest,runtimeBuild:options.runtimeBuild ?? gameRuntimeBuild,
        tickRate:60,seed,replayable,commands:commands.map(c=>'inputs' in c ? {...c,inputs:[...c.inputs]} : {...c})};
    },
  };
}

/** Execute data only. Refuse recordings from other projects or incompatible builds. */
export async function replayGame(session:GameSession,replay:GameReplay,signal?:AbortSignal) {
  const local=session.recording();
  if(!local.replayable || replay?.replayable!==true || replay.version!==1 || replay.tickRate!==60 ||
      replay.runtimeBuild!==local.runtimeBuild || replay.projectDigest!==local.projectDigest ||
      !Array.isArray(replay.commands) || replay.commands.length>1024 || !validGameSeed(replay.seed))
    throw sessionFault('INVALID_INPUT');
  for(const command of replay.commands) {
    const fields=['tick','hash','transition'];
    if(!command || typeof command!=='object' || !Number.isSafeInteger(command.tick) || command.tick<0 ||
        typeof command.hash!=='string' || !/^[a-f0-9]{64}$/.test(command.hash) ||
        (command.transition!==undefined && (typeof command.transition!=='string' ||
          !/^[a-z][a-z0-9_-]{0,39}$/.test(command.transition))))throw sessionFault('INVALID_INPUT');
    if('target' in command) {
      fields.push('target');
      if(typeof command.target!=='string' || !/^[\w-]{1,80}$/.test(command.target))throw sessionFault('INVALID_INPUT');
    } else {
      fields.push('ticks','inputs');
      validateGameBatch(command.ticks,command.inputs);
    }
    if(Object.keys(command).some(k=>!fields.includes(k)))throw sessionFault('INVALID_INPUT');
  }
  if(signal?.aborted)throw sessionFault('CANCELLED');
  let state=await session.reset(replay.seed);
  for(const command of replay.commands) {
    if(signal?.aborted)throw sessionFault('CANCELLED');
    const result='target' in command ? await session.perform('game.interact',{target:command.target}) :
      await session.advance(command.ticks,command.inputs,signal);
    if(result.cancelled)throw sessionFault('CANCELLED');
    state=result.state;
    if(command.tick!==state.tick || command.transition!==session.game.nextLevel || gameStateHash(state)!==command.hash)
      throw Object.assign(sessionFault('REPLAY_DIVERGED'),{tick:state.tick});
  }
  return state;
}
