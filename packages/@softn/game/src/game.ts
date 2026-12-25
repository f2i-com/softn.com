import { Box3, Matrix4, type Object3D } from 'three';
import { levelState, type LevelSession, type PlayerStats } from './levels';
import { settingValues } from './settings';
import { AdaptiveResolution } from './resolution';
import { createRenderer, disposeGameRenderer, frameCamera, GameScene, movementYaw, pictureHeight, renderGameFrame } from './scene';
import { objectBounds } from './bounds';
import { Sightline } from './sightline';
import { landscapeField } from './terrain-field';
import { validateProject, type GameNode, type GameProject, type Vec3 } from './project';
import { PhysicsWorld, type PhysicsContact, type SpatialStats } from './physics';
import type { InstanceStats } from './instancing';
import type { DrawTiming, WorldStats } from './scene';
import type { WorldLoader } from './streaming';
import { createGraphHooks, validNumberName, type LogicDebugger } from './graph';
import { GameSounds, type SoundOutput } from './sound';
import { PlayerInput, type InputDevice } from './controls';
import { pageGamepads, type GamepadButtonName } from './gamepad';
import { attachedTo } from './attach';
import { FlatWorld } from './flat';
import { NavigationWorld } from './navigation';
import type { MotionEvent } from './motion';
import { FollowCamera, followDefaults, validFollow, type CameraFollow } from './follow';

export interface FrameTiming extends InstanceStats {
  renderer:'webgpu'|'webgl2';
  fallback?:string;
  /** Most recent WebGPU visibility sample. Counts inputs, without GPU readback. */
  visibility?:{instances:number;batches:number;reused?:number;workgroups?:number;occluders?:number;lodInstances?:number};
  /** Lifetime WebGPU hits on this device, sampled periodically by the worker. */
  shaderCache?:{warmPipelines:number;moduleHits:number;readyPipelines:number};
  /** Adaptive scene work allowance in milliseconds. Omitted with fixed scheduling. */
  budgetMs?:number;
  /** Latest completed asynchronous physics setup, including restarts. */
  physicsPreparation?:{slices:number;longestMs:number};
  world:WorldStats;
  landscape:GameScene['landscapeStats'];
  animation:GameScene['animationStats'];
  particles:number;
  /** One-way cloth meshes currently simulated by the WebGPU worker. */
  gpuCloth:number;
  spatial:SpatialStats;
  /** Wall time since the previous presentation request. All times are milliseconds. */
  interval:number;
  /** Entire game update including physics and callbacks. */
  update:number;
  physics:number;
  /** Time spent issuing rendering commands. GPU work may finish later. */
  submit:number;
  /** CPU portions of submit. Excludes restoring temporary scene state. */
  drawTiming?:DrawTiming;
  scale:number;
  quality:'performance'|'full';
  /** The worker could reuse the last image because nothing visible changed. */
  reused:boolean;
}

export interface GameTarget {
  id:string;
  position:Vec3;
  available:boolean;
}
export type GameCommand = Pick<GameTarget,'id'|'available'>;
export interface InteractionEvent {
  type:'interaction';
  target:string;
  objective:string;
  message:string;
}

export interface GameHooks {
  /** Studio supplies a ZIPP session automatically. Native SDK hosts may provide their own router. */
  session?:LevelSession;
  /** Optional loader for the indexed cells of an exported world. */
  loadWorldCell?:WorldLoader;
  frameTiming?(timing:FrameTiming):void;
  /** Approximate progress from 0 to 1 for a deferred setup or reset. */
  physicsProgress?(progress:number):void;
  debugger?: LogicDebugger;
  start?(game: Game): void;
  update?(game: Game, delta: number): void;
  collect?(game: Game, pickup: GameNode): void;
  /** Called after the built-in interaction has committed its objective. */
  interact?(game:Game, node:GameNode):void;
  /** Opt in additional targets from a custom controller's own rules. */
  interactions?(game:Game):GameTarget[];
  /** Strategy games without a player may expose named, non-spatial orders. */
  commands?(game:Game):GameCommand[];
  use?(game:Game,target:string):boolean;
  /** End a manual run on a game-specific objective, even without pickups. */
  terminal?(game:Game):boolean;
  /** Publish only approved game data, never the script store or game object. */
  publicState?(game:Game):Record<string,unknown>;
  win?(game: Game): void;
  /** The game has been lost, by a Logic block or by `game.finish('lose')`. */
  lose?(game: Game): void;
  /** 2D games: the player has been hurt or has fallen. A life is gone by now. */
  hurt?(game: Game): void;
  /** 2D games: an object has been jumped on or shot down. */
  defeat?(game: Game, node: GameNode): void;
  /** 2D games: the player has fired a shot. */
  shoot?(game: Game): void;
  /** A line for the player. The host shows it as plain text. */
  message?(game: Game, text: string): void;
  /** A button of the project's display was pressed. */
  press?(game: Game, button: string): void;
  /** A button of a gamepad has gone down, in a pause too. Return true to keep it from the game. */
  gamepad?(game: Game, button: GamepadButtonName): boolean | void;
  /** The player has gone over to the keys, a touch screen or a gamepad. The moment to write a hint anew. */
  device?(game: Game, device: InputDevice): void;
  /** Somewhere to play the project's sounds and music. Silent without it. */
  audio?: SoundOutput;
  /** A Logic block or a script has played a clip of `project.sounds`. */
  sound?(game: Game, clip: string, volume: number): void;
  contact?(game: Game, event: PhysicsContact): void;
  motionEvent?(game:Game, event:MotionEvent):void;
}

/** A deterministic step API. Game state lives outside the editable document. */
export class Game extends GameScene {
  /** Let hooks own player movement and facing. Physics bodies still simulate. */
  manualPlayer = false;
  /** Freeze simulation clocks but keep the update hook alive for menus. */
  paused = false;
  /** Set it while your script reads its files: the long frames of that time then say nothing about the speed of this computer. */
  loading = false;
  readonly keys = new Set<string>();
  /** Keys, a touch stick, the pointer and a gamepad together. Read it in `update`. */
  readonly input:PlayerInput;
  private readonly heldDuringSetup=new Set<string>();
  private readonly unsampled=new Set<string>();
  private readonly tapReleases=new Set<string>();

  /** Deliver even a complete press/release between animation frames once. */
  setKey(key:string,pressed:boolean) {
    if(this.disposed || this.traveling)return;
    if(this.preparingPhysics) {
      // A held key or touch might never deliver another down event. Ignore
      // completed taps while loading and don't synthesize jump actions.
      if(pressed)this.heldDuringSetup.add(key);
      else this.heldDuringSetup.delete(key);
      return;
    }
    if(pressed){
      this.tapReleases.delete(key);
      if(!this.keys.has(key))this.unsampled.add(key);
      this.keys.add(key);
    }else{
      if(this.unsampled.has(key))this.tapReleases.add(key);
      this.keys.delete(key);
    }
  }
  clearInput(){
    this.heldDuringSetup.clear();
    this.keys.clear();
    this.unsampled.clear();
    this.tapReleases.clear();
    this.input?.clear();
    this.graph?.clearKeys();
  }
  readonly pickups: GameNode[];
  readonly playerNode?: GameNode;
  readonly solids: GameNode[];
  readonly physics: PhysicsWorld;
  readonly navigation: NavigationWorld;
  /** Movement, tiles and shots of a 2D game. */
  readonly flat?: FlatWorld;
  /** What the player wears. */
  private worn?:Object3D[];
  /** A 2D game that has a goal is not won by its coins. */
  private readonly hasGoal: boolean;
  private readonly graph: ReturnType<typeof createGraphHooks>;
  private readonly interactive:GameNode[];
  readonly objectives=new Set<string>();
  readonly inventory=new Set<string>();
  readonly events:InteractionEvent[]=[];
  /** This map belongs to this game alone. It is never persisted or sent to the host. */
  readonly temporary=new Map<string,unknown>();
  private randomState=0;
  /** Seeded per game. Never changes Math.random for other apps or Three.js. */
  random() {
    this.randomState=(Math.imul(1664525,this.randomState)+1013904223)>>>0;
    return this.randomState/4294967296;
  }
  private readonly timers=new Map<()=>void,number>();
  /** Schedule in simulation seconds. Pausing, restart and disposal affect these timers too. */
  after(seconds:number,callback:()=>void) {
    if(this.ended || !Number.isFinite(seconds) || seconds<0 || this.timers.size>=1024)
      throw new Error('Invalid game timer.');
    const run=()=>callback();
    this.timers.set(run,this.time+seconds);
    if(this.losing)this.afterwards.add(run);
    return ()=>this.timers.delete(run);
  }
  /** Timers a script set in its `lose` hook. One of them may start the game again. */
  private readonly afterwards=new Set<()=>void>();
  private losing=false;
  /** Count only updates that actually advanced time, including a final travel tick. */
  private accepted=0;
  get acceptedTicks(){return this.accepted;}
  private tick=0;
  get runTick(){return this.tick;}
  score = 0;
  /** Numbers shared by logic, the display and scripts. A restart sets them back to
   * the values the player arrived with, and travel takes them to the next level. */
  readonly numbers=new Map<string,number>();
  setNumber(name:string,value:number) {
    if(!validNumberName(name) || !Number.isFinite(value) || !this.numbers.has(name) && this.numbers.size>=64)return false;
    this.numbers.set(name,Math.min(1e9,Math.max(-1e9,value)));
    return true;
  }
  /** Show the player a line of text. */
  say(text:string) { this.hooks.message?.(this,String(text).slice(0,200)); }
  playSound(clip:string,volume=1) {
    if(!this.project.sounds || !Object.prototype.hasOwnProperty.call(this.project.sounds,clip))return false;
    const gain=Math.min(1,Math.max(0,volume)) || 0;
    this.sounds?.once(clip,gain);
    this.hooks.sound?.(this,clip,gain);
    return true;
  }
  private readonly sounds?:GameSounds;
  /** @internal Music and repeating sounds stand still with the clock. */
  holdSounds(held:boolean) { this.sounds?.hold(held); }
  private result?:'win'|'lose';
  /** Whether the pickups have been announced as a win. Until then a rule may still decide otherwise. */
  private announced=false;
  /** Set by `finish`. Collecting every pickup wins without it, as `won` tells. */
  get outcome(){return this.result;}
  /** End this run. The world goes on, so an effect or a wait can finish, but the
   * player no longer answers the keys. The first result counts until a restart. */
  finish(result:'win'|'lose') {
    if(this.result || this.announced && this.won || this.ended || this.traveling || this.pendingStart)return false;
    this.result=result;
    const event=result==='win' ? 'win' : 'lose';
    this.losing=result==='lose';
    try{this.tell(event);}
    finally{this.losing=false;}
    return true;
  }
  private tell(event:'win'|'lose') {
    const run=this.run;
    this.hooks[event]?.(this);
    if(this.inRun(run))this.graph[event]?.(this);
  }
  /** Press a button of the display, by its ID. */
  press(button:string) {
    if(this.paused || this.disposed || this.traveling || this.pendingStart || this.hooks.debugger?.blocked ||
      !this.project.hud?.items.some(item=>item.kind==='button' && item.id===button))return false;
    const run=this.run;
    this.hooks.press?.(this,button);
    if(this.inRun(run))this.graph.press?.(this,button);
    return true;
  }
  private again=false;
  /** Restart at the end of this step, or before the next one when no step is running.
   * A rule can ask for it at any moment, even on start. */
  restartSoon() { this.again=true; }
  /** @internal Carry out the restart a rule has asked for. */
  restartAsked() {
    if(!this.again || this.paused || this.hooks.debugger?.blocked)return false;
    this.restart();
    return true;
  }
  /** @internal A finished run that goes on by itself: a second try after a loss, or the way to a level. */
  get goesOn() {
    const lost=this.result==='lose';
    if(!lost)return this.graph.waitsFor(['travel']);
    for(const timer of this.afterwards)if(this.timers.has(timer))return true;
    return this.again || this.graph.waitsFor(['restart','travel']);
  }
  readonly levelId:string;
  readonly previousLevel?:string;
  readonly playerId:string;
  readonly stats:PlayerStats;
  private readonly arrivalScore:number;
  private traveling=false;
  private destination?:string;
  get nextLevel(){return this.destination;}
  get totalScore(){return this.arrivalScore+this.score;}
  get loadingLevel(){return this.traveling;}
  async travel(id:string,patch:PlayerStats={}):Promise<boolean>{
    if(this.traveling || this.disposed || this.preparingPhysics)return false;
    const session=this.hooks.session;
    if(!session || id===this.levelId || !(id==='home' || session.levels.some(item=>item.id===id)))return false;
    this.traveling=true;
    this.destination=id;
    this.clearInput();
    try {
      const state=levelState(this.playerId,this.totalScore,{...this.stats,...patch},this.levelId);
      await session.open(id,state);
      return true;
    } catch(error) {
      this.destination=undefined;
      if(!this.disposed)session.error?.(String(error));
      return false;
    } finally {
      this.traveling=false;
    }
  }
  private view?:FollowCamera;
  /** Change how the camera follows the player until the next restart. A mode on its
   * own takes that mode's usual distance. Pass null to leave the camera where it is. */
  followCamera(settings:Partial<CameraFollow>|null={}) {
    const player=this.player;
    if(!settings){this.view=undefined;return true;}
    const current=this.view?.settings ?? this.project.camera?.follow;
    const next={...(settings.mode && settings.mode!==current?.mode ? followDefaults[settings.mode] : current ?? followDefaults.behind),...settings};
    if(!player || !validFollow(next) || next.mode==='first-person' && !('fov' in this.camera))return false;
    const land=this.project.landscape && landscapeField(this.project.landscape);
    this.view=new FollowCamera(this.playerNode!,next,!!this.project.controls?.look,land && ((x,z)=>land.height(x,z)));
    this.view.snap(this.camera,player);
    this.sightline?.reset();
    this.fitView();
    return true;
  }
  /** What the camera was last given. Anything else is a choice of the script's. */
  private lens?:number;
  /** @internal Let a camera that follows show enough from side to side on a narrow screen. */
  fitView() {
    const {camera,view}=this, pose=this.project.camera;
    const now='fov' in camera ? camera.fov : camera.top-camera.bottom;
    if(!view || Math.abs(now-(this.lens ?? pictureHeight(pose,1)))>1e-6)return;
    const next=this.lens=pictureHeight({...pose!,follow:view.settings},camera.aspect);
    if(next===now)return;
    if('fov' in camera)camera.fov=next;
    else for(const side of ['top','bottom','left','right'] as const)camera[side]*=next/now;
    camera.updateProjectionMatrix();
  }
  private sightline?:Sightline;
  /** What a camera that follows leaves out of the picture, for measurements. */
  get sightlineStats(){return this.sightline?.stats;}
  /** Draw a frame. In first person the player's own model would fill the picture. Other
   * cameras that follow look past what stands in front of the player. Both are left out of
   * the drawing alone and stay visible to rules, scripts and physics. */
  drawView(draw:()=>void) {
    if(this.flat)return this.flat.draw(draw);
    const {player,camera}=this;
    if(!this.view?.active || !player?.visible) {
      this.sightline?.reset();
      return draw();
    }
    if(this.view.firstPerson) {
      this.worn??=[...attachedTo(this.project.nodes,this.playerNode!.id)].flatMap(id=>this.objects.get(id) ?? []);
      const own=[player,...this.worn].filter(o=>o.visible);
      for(const o of own)o.visible=false;
      try{draw();}
      finally{for(const o of own)o.visible=true;}
      return;
    }
    const sight=this.sightline??=new Sightline(this.playerNode!,player,this.objects,id=>this.nodeOf(id));
    const near=camera.near;
    try {
      camera.near=Math.max(near,sight.begin(camera,player,this.time,this.groves));
      camera.updateProjectionMatrix();
      draw();
    } finally {
      sight.end();
      camera.near=near;
      camera.updateProjectionMatrix();
    }
  }
  /** The values of the project's game settings, by ID. */
  readonly settings: ReturnType<typeof settingValues>;
  time = 0;
  physicsMs = 0;
  speed: number;
  private velocityY = 0;
  private jumpHeight = 0;
  private ended = false;
  private pendingStart=false;
  private run=0;
  /** Changes on each accepted restart, including synchronous ones. */
  get runId(){return this.run;}
  private setup?:{slices:number;longestMs:number};
  get preparingPhysics(){return this.pendingStart;}
  get physicsPreparation(){return this.setup;}

  constructor(readonly project: GameProject, readonly hooks: GameHooks = {},
    private readonly incremental = project.streaming?.incremental === true, private readonly mounted=false,
    headless=false, private readonly seed=42) {
    super(validateProject(project), undefined, true, hooks.loadWorldCell,
      mounted && !headless && project.adaptiveBudget!==false, mounted && !!project.worldCells,headless);
    const nodes = project.nodes.filter(n => !n.hidden);
    this.playerNode = nodes.find(n => n.role === 'player');
    this.levelId=hooks.session?.id ?? 'home';
    const state=hooks.session?.state;
    this.previousLevel=state?.from;
    this.arrivalScore=state?.totalScore ?? 0;
    this.stats=Object.assign(Object.create(null),state?.stats);
    this.playerId=state?.playerId ?? this.playerNode?.id ?? 'player';
    this.pickups = nodes.filter(n => n.role === 'pickup');
    this.interactive = nodes.filter(n=>n.interaction);
    this.solids = nodes.filter(n => n.role === 'solid');
    this.speed = project.speed;
    this.settings = settingValues(project.settings);
    this.navigation=new NavigationWorld(project,this.objects);
    if(project.flat)this.flat=new FlatWorld(this,project.flat);
    this.hasGoal=!!project.flat && nodes.some(n=>n.flat?.touch==='goal' ||
      n.tiles?.rows.some(row=>[...row].some(char=>n.tiles!.key[char]?.touch==='goal')));
    this.graph = createGraphHooks(project.graph, hooks.debugger);
    this.input = new PlayerInput(this.keys,project.controls,()=>this.paused || this.traveling || this.pendingStart ||
      !!this.hooks.debugger?.blocked || this.activating && !this.worldStats.loaded,
      new Set(project.graph?.nodes.flatMap(node=>'key' in node ? [node.key.toLowerCase()] : [])),
      project.nodes.some(node=>!!node.body?.vehicle));
    if(hooks.audio)this.sounds=new GameSounds(project,hooks.audio,
      node=>this.physics.active && (!!node.body || !!node.terrain || node.role==='solid'));
    for (const driver of this.ragdolls.values()) driver.reset();
    this.physics = new PhysicsWorld(project, this.objects, event => {
      if (this.disposed || this.traveling) return;
      const run=this.run;
      this.sounds?.contact(event.a,event.b,this.playerNode?.id,this);
      this.hooks.contact?.(this, event);
      if (this.inRun(run)) this.graph.contact?.(this, event);
    }, mounted && project.asyncPhysics!==false);
    if(!this.physics.preparing)this.recordRagdolls();
  }

  get player() { return this.playerNode && this.objects.get(this.playerNode.id); }
  get won() { return this.result ? this.result==='win' : !this.hasGoal && this.pickups.length > 0 && this.score === this.pickups.length; }
  get terminal() { return this.won || this.result!==undefined || this.hooks.terminal?.(this) === true; }
  get disposed() { return this.ended; }

  /** How far the player is from an object. In 2D what is in front or behind makes no difference. */
  apart({position}:Object3D) {
    const from=this.player!.position;
    return this.flat ? Math.hypot(from.x-position.x,from.y-position.y) : from.distanceTo(position);
  }

  /** @internal The player has run into something in a 2D game. */
  touched(node:GameNode) {
    const run=this.run,event:PhysicsContact={phase:'begin',a:node.id,b:this.playerNode!.id,normal:[0,1,0]};
    this.sounds?.contact(event.a,event.b,this.playerNode?.id,this);
    this.hooks.contact?.(this,event);
    if(this.inRun(run))this.graph.contact?.(this,event);
  }

  /** Same eligibility for a keyboard press, an agent command and an observation. */
  interactions():GameTarget[] {
    const player=this.player;
    if(!player || this.ended || this.pendingStart || this.traveling)return [];
    const targets:GameTarget[]=[];
    const active=!this.paused && !this.result && !this.hooks.debugger?.blocked;
    for(const node of this.interactive) {
      const object=this.objects.get(node.id);
      if(!object?.visible)continue;
      const action=node.interaction!;
      const available=active && player.visible && (!!action.again || !this.objectives.has(action.objective)) &&
        (!action.requires || this.objectives.has(action.requires)) &&
        this.apart(object)<=action.radius;
      targets.push({id:node.id,position:object.position.toArray(),available});
    }
    if(this.hooks.use && this.hooks.interactions) {
      const ids=new Set(targets.map(t=>t.id));
      for(const t of this.hooks.interactions(this)) {
        if(ids.has(t.id) || !/^[\w-]{1,80}$/.test(t.id) || !Array.isArray(t.position) ||
           t.position.length!==3 || !t.position.every(Number.isFinite) || targets.length>=512)
          throw new Error('Invalid custom interaction target.');
        ids.add(t.id);
        // A custom controller can expose a dialogue choice while its world clock is paused.
        targets.push({id:t.id,position:[...t.position],available:!this.hooks.debugger?.blocked && t.available===true});
      }
    }
    const distance=(t:GameTarget)=>Math.hypot(t.position[0]-player.position.x,
      t.position[1]-player.position.y,t.position[2]-player.position.z);
    return targets.sort((a,b)=>distance(a)-distance(b) || (a.id<b.id ? -1 : 1));
  }

  commands():GameCommand[] {
    if(this.playerNode || this.ended || this.pendingStart || this.traveling ||
       !this.hooks.use || !this.hooks.commands)return [];
    const result:GameCommand[]=[];
    const ids=new Set(this.interactive.map(node=>node.id));
    const active=!this.paused && !this.hooks.debugger?.blocked && !this.terminal;
    for(const command of this.hooks.commands(this)) {
      if(typeof command.id!=='string' || !/^[\w-]{1,80}$/.test(command.id) ||
        ids.has(command.id) || result.length>=512)throw new Error('Invalid game command.');
      ids.add(command.id);
      result.push({id:command.id,available:active && command.available===true});
    }
    return result;
  }

  interact(target?:string):boolean {
    if(!this.playerNode)return !!target && this.commands().some(c=>c.id===target && c.available) &&
      this.hooks.use?.(this,target)===true;
    const choice=this.interactions().find(t=>t.available && (target===undefined || target===t.id));
    if(!choice)return false;
    const node=this.interactive.find(n=>n.id===choice.id);
    if(!node)return this.hooks.use?.(this,choice.id)===true;
    const {objective,message}=node.interaction!;
    this.objectives.add(objective);
    if(this.events.length>=32)this.events.shift();
    this.events.push({type:'interaction',target:node.id,objective,message});
    this.sounds?.play(node,'interact',this);
    const run=this.run;
    this.hooks.interact?.(this,node);
    if(this.inRun(run))this.graph.interact?.(this,node);
    return true;
  }

  override dispose() {
    if (this.ended) return;
    this.ended = true;
    this.timers.clear();
    this.temporary.clear();
    this.pendingStart=false;
    this.hooks.debugger?.reset();
    this.clearInput();
    this.sounds?.dispose();
    this.physics.dispose();
    super.dispose();
  }

  restart() {
    if (this.disposed || this.traveling || this.pendingStart) return;
    this.run++;
    this.tick=0;
    this.randomState=this.seed>>>0;
    this.timers.clear();
    this.objectives.clear();
    this.inventory.clear();
    this.events.length=0;
    this.numbers.clear();
    for(const [name,value] of Object.entries(this.stats))if(typeof value==='number')this.setNumber(name,value);
    this.result=undefined;
    this.again=this.announced=this.undecided=false;
    this.afterwards.clear();
    this.destination=undefined;
    this.hooks.debugger?.reset();
    this.clearInput();
    this.speed = this.project.speed;
    this.platforms = undefined;
    this.manualPlayer = this.paused = this.loading = false;
    this.score = this.time = this.velocityY = this.jumpHeight = 0;
    this.resetTransforms(this.project);
    this.lastPlace = undefined;
    this.sprites.track(this.project.nodes,this.objects);
    for (const driver of this.ragdolls.values()) driver.reset();
    // The first deferred build already includes the reset pose. On
    // subsequent restarts reuse the shapes and rebuild only simulation state.
    this.physics.beginReset();
    if(this.physics.preparing) {
      this.pendingStart=true;
      this.setup={slices:0,longestMs:0};
      this.hooks.physicsProgress?.(0);
      return;
    }
    this.finishRestart();
  }

  /** Advance a mounted setup without exposing a partial world to game code. */
  preparePhysics() {
    if(!this.pendingStart)return true;
    const start=performance.now();
    const ready=this.physics.prepare(this.frameBudget?.milliseconds ?? 2);
    this.setup!.slices++;
    this.setup!.longestMs=Math.max(this.setup!.longestMs,performance.now()-start);
    this.hooks.physicsProgress?.(this.physics.progress);
    if(ready && !this.disposed) {
      this.pendingStart=false;
      this.finishRestart();
      if(!this.pendingStart){
        for(const key of this.heldDuringSetup)this.setKey(key,true);
        this.heldDuringSetup.clear();
      }
    }
    return ready;
  }

  private finishRestart() {
    const run=this.run;
    this.navigation.reset();
    const follow=this.project.camera?.follow;
    if(follow && !this.flat)this.followCamera(follow);
    else this.view=undefined;
    this.flat?.reset();
    // The start hooks can relocate the player or camera. Wait until the
    // final spawn is known before requesting archived scenery.
    this.resetEffects((this.mounted || this.incremental) && !!this.project.worldCells);
    this.recordRagdolls();
    // The page cannot answer before the end of this step, so these begin first.
    this.sounds?.start(this);
    const start:unknown=this.hooks.start?.(this);
    this.scriptReady=start && typeof (start as Promise<void>).then==='function'
      ? Promise.resolve(start) : undefined;
    if (this.inRun(run)) this.graph.start?.(this);
    // A start hook can place the player, or take the camera for itself.
    if (this.inRun(run) && this.view && !this.view.yields(this.camera))this.view.snap(this.camera,this.player!);
    if (this.inRun(run)) {
      if(this.incremental)this.beginWorldActivation();
      this.updateWorld();
      // Manually stepped SDK games may have no future ticks to finish a
      // restart. Mounted games continue activation in the display loop.
      if(!this.incremental && this.project.streaming && this.worldStats.pending)void this.worldReady();
    }
  }

  /** Manual sessions await an asynchronous start hook before admitting commands. */
  scriptReady?:Promise<unknown>;

  /** Blend a skin between animation (0) and physical bodies (1). Fades use simulation seconds. */
  setRagdoll(id: string, weight: number, fadeSeconds = 0) {
    return this.ragdolls.get(id)?.set(this.physics,this.time,weight,fadeSeconds,() => this.animationFrames(id)) ?? false;
  }

  ragdollWeight(id: string) { return this.ragdolls.get(id)?.weight; }

  /** Start from the current posed skeleton, optionally applying a world impulse
   * to a linked bone. Defaults to the first linked body. */
  activateRagdoll(id: string, impulse?: Vec3, fadeSeconds = 0, bone?: number) {
    return this.ragdolls.get(id)?.set(this.physics,this.time,1,fadeSeconds,() => this.animationFrames(id),impulse,bone) ?? false;
  }

  jump() {
    if(this.pendingStart || this.disposed || this.traveling || this.manualPlayer || this.paused || this.result)return;
    if (this.flat) return this.flat.jump();
    if (this.physics.active) return this.physics.jump();
    if (this.jumpHeight === 0) this.velocityY = 5;
  }

  step(seconds: number) {
    this.stepInternal(seconds,false);
  }

  /** A blocked step is not a simulation tick. Avoid accumulating 1/60 rounding error. */
  stepFixed() {
    const before=this.accepted;
    this.stepInternal(1/60,true);
    return this.accepted!==before;
  }

  private stepInternal(seconds:number,fixed:boolean) {
    if (this.disposed || this.traveling || this.pendingStart) return;
    if (this.hooks.debugger?.blocked) {
      if(this.activating)this.updateWorld();
      else this.drainUnloadedMeshes();
      return;
    }
    if(this.restartAsked())return;
    this.unsampled.clear();
    this.input.lend();
    if(!this.tapReleases.size && !this.input.pad.keys.size)this.advance(seconds,fixed);
    else {
      for(const key of this.tapReleases)this.keys.add(key);
      try{this.advance(seconds,fixed);}
      finally{
        for(const key of this.tapReleases)this.keys.delete(key);
        this.tapReleases.clear();
        this.input.takeBack();
      }
    }
    // The step that asked still counts, so a recorded game replays it as well.
    this.restartAsked();
  }

  // A hook can restart a small game synchronously, leaving no pending
  // physics work to signal the old frame to stop.
  private inRun(run:number) {
    return this.run===run && !this.disposed && !this.pendingStart && !this.traveling;
  }

  private advance(seconds:number,fixed:boolean) {
    if(this.paused) {
      this.hooks.update?.(this, 0);
      return;
    }
    const run=this.run;
    const dt = Math.min(0.1, Math.max(0, seconds)) || 0;
    this.time = fixed ? (this.tick+1)/60 : this.time+dt;
    if(dt>0) {
      this.accepted++;
      this.tick++;
      if(this.timers.size)for(const [fire,at] of [...this.timers]) {
        if(at<=this.time && this.timers.delete(fire))fire();
        if(!this.inRun(run))return;
      }
    }
    for (const driver of this.ragdolls.values()) driver.update(this.time);
    if (dt>0) this.measurePlayer(dt);
    this.updateMotion(this.time);
    if (dt>0 && this.hooks.motionEvent) for (const event of this.motionEvents()) {
      this.hooks.motionEvent(this,event);
      if (!this.inRun(run)) return;
    }
    const player = this.player;
    let vx = 0, vz = 0;
    this.input.sample(dt,!this.manualPlayer && this.view?.active && this.view.firstPerson ? this.project.controls?.look ? 'arrows' : 'all' : undefined);
    if (this.flat) {
      const over = !!this.result, {input} = this;
      if (!over && this.project.flat!.view==='side' && input.pressed('forward') && !this.flat.climbing) this.flat.jump();
      if (!this.flat.step(dt,over ? 0 : input.moveX,over ? 0 : input.moveY,()=>this.inRun(run))) return;
    } else if (player && this.playerNode && !this.manualPlayer) {
      const x = this.result ? 0 : this.input.moveX;
      const z = this.result ? 0 : -this.input.moveY;
      const turn = this.result ? 0 : this.input.turn;
      if (this.view?.active && !this.result) this.view.turn(player,this.input.lookX,this.input.lookY,this.input.pad.turning);
      if (x || z || turn) {
        // Keep hook-driven speeds within the same bounds as project files.
        // Two keys walk no faster than one, and a stick can walk slower.
        const speed = (Math.min(30, Math.max(0, this.speed)) || 0) * Math.min(1, Math.hypot(x || turn, z));
        if (this.view?.active) {
          const step = this.view.steer(player,x,z,dt,turn);
          vx = step ? Math.sin(step.angle) * speed * step.part : 0;
          vz = step ? Math.cos(step.angle) * speed * step.part : 0;
        } else {
          const yaw = movementYaw(this.project.camera, this.camera.position);
          const angle = Math.atan2(x, z) + yaw;
          player.rotation.y = angle;
          vx = Math.sin(angle) * speed;
          vz = Math.cos(angle) * speed;
        }
      }
      if (!this.physics.active) {
        const steps = Math.ceil(Math.hypot(vx, vz) * dt / 0.15);
        for (let i = 0; i < steps; i++) {
          this.move(vx * dt / steps, vz * dt / steps);
          // Check intermediate positions too, so long frames cannot skip pickups.
          if (i + 1 < steps) this.collectPickups();
          if (!this.inRun(run)) return;
        }
        this.velocityY -= 12 * dt;
        this.jumpHeight = Math.max(0, this.jumpHeight + this.velocityY * dt);
        player.position.y = this.playerNode.position[1] + this.jumpHeight +
          ((this.view?.active ? vx || vz : x || z) ? Math.abs(Math.sin(this.time * 11)) * 0.065 : 0);
      }
    }
    this.navigation.step(dt);
    if (this.physics.active) {
      const start=this.hooks.frameTiming ? performance.now() : 0;
      this.physics.step(dt, vx, vz, () => this.collectPickups());
      if(this.hooks.frameTiming)this.physicsMs=performance.now()-start;
    }
    if (!this.inRun(run)) return;
    for (const item of this.pickups) {
      const object = this.objects.get(item.id)!;
      if (!object.visible || item.body || item.flat?.move) continue;
      if (!this.flat) object.rotation.y += dt * 2;
      object.position.y = item.position[1] + Math.sin(this.time * 3 + item.position[0]) * 0.09;
    }
    this.collectPickups();
    if (!this.inRun(run)) return;
    this.hooks.update?.(this, dt);
    if (this.inRun(run)) this.graph.update?.(this, dt);
    if (this.inRun(run)) {
      if(this.view && player)this.view.update(this.camera,player,dt,this.sight);
      this.sounds?.update(this);
      this.updateEffects(this.time);
      this.recordRagdolls();
    }
  }

  private lastPlace?:{x:number;y:number;z:number};
  /** Motion states can follow the player by themselves. A graph that has the
   * parameters playerSpeed, in units a second along the ground, and playerAir,
   * which is 1 off the ground, gets them set at every step. */
  private measurePlayer(dt:number) {
    const {player,lastPlace:last}=this,graphs=[this.project.motion,...this.project.motionLayers?.map(l=>l.graph) ?? []];
    if(!player || !graphs.some(g=>g?.parameters && ('playerSpeed' in g.parameters || 'playerAir' in g.parameters)))return;
    const {x,y,z}=player.position;
    const speed=last ? Math.hypot(x-last.x,this.flat ? this.flat.vy && this.project.flat!.view==='side' ? 0 : y-last.y : z-last.z)/dt : 0;
    const air=this.flat ? !this.flat.grounded : this.physics.active ? !this.physics.grounded(this.playerNode!.id) : this.jumpHeight>0;
    this.lastPlace={x,y,z};
    for(const layer of ['',...this.project.motionLayers?.map(l=>l.id) ?? []]) {
      this.setMotionParameter('playerSpeed',Math.min(1000,speed),layer);
      this.setMotionParameter('playerAir',air ? 1 : 0,layer);
    }
  }

  private readonly sight=(from:Vec3,direction:Vec3,distance:number)=>
    this.physics.raycast(from,direction,distance,{ignore:this.playerNode?.id})?.distance;

  private recordRagdolls() {
    for (const [id,driver] of this.ragdolls) if (driver.tracking) {
      driver.record(this.time,this.animationFrames(id));
    }
  }

  private collectPickups() {
    const run=this.run;
    if(this.traveling)return;
    const player = this.player;
    if (!player || this.result) return;
    if (this.undecided) {
      this.undecided = false;
      if (this.won) this.announceWin();
      if (!this.inRun(run)) return;
    }
    for (const item of this.pickups) {
      const object = this.objects.get(item.id)!;
      if (object.visible && (this.flat ? this.flat.reaches(item.id) :
          (!this.physics.active || Math.abs(player.position.y - object.position.y) < 1.3) &&
          Math.hypot(player.position.x - object.position.x, player.position.z - object.position.z) < 0.64)) {
        object.visible = false;
        this.score++;
        this.inventory.add(item.id);
        this.sounds?.play(item,'pickup',this);
        this.hooks.collect?.(this, item);
        if (!this.inRun(run)) return;
        this.graph.collect?.(this, item);
        // A rule may have finished the game with this pickup. Nothing counts after that.
        if (!this.inRun(run) || this.result) return;
        // Held at a breakpoint, those rules have not had their say yet.
        if (this.hooks.debugger?.blocked) this.undecided = true;
        else if (this.won) this.announceWin();
        if (!this.inRun(run)) return;
      }
    }
  }
  private undecided = false;
  private announceWin() {
    this.announced = true;
    this.tell('win');
  }

  // A Solid is a round obstacle without a height, and a player who is inside one can walk
  // out of it. Games fence off a pond or a path with flat ones, so only in a game that
  // begins on top of a Solid do those no higher than the feet count as floor.
  private move(dx: number, dz: number) {
    const p = this.player!.position;
    const platforms = this.platforms ??= this.solids.some(node => this.beginsOn(node));
    const free = (x: number, z: number) => this.solids.every(node => {
      const obj = this.objects.get(node.id)!, at = obj.position;
      return !obj.visible || Math.hypot(x - at.x, z - at.z) >= Math.min(girth(obj), Math.hypot(p.x - at.x, p.z - at.z)) ||
        platforms && this.underfoot(node, obj);
    });
    if (free(p.x + dx, p.z)) p.x += dx;
    if (free(p.x, p.z + dz)) p.z += dz;
    const ratio = Math.max(1, Math.hypot(p.x, p.z) / this.project.radius);
    p.x /= ratio;
    p.z /= ratio;
  }

  private platforms?: boolean;
  private beginsOn(node: GameNode) {
    const obj = this.objects.get(node.id)!, x = this.playerNode!.position[0] - obj.position.x, z = this.playerNode!.position[2] - obj.position.z;
    if (!obj.visible || !this.underfoot(node, obj)) return false;
    this.edge(node, obj, 'max');
    return Math.hypot(x, z) < girth(obj) || x > bounds.min.x && x < bounds.max.x && z > bounds.min.z && z < bounds.max.z;
  }

  private readonly shapes = new Map<GameNode, Box3>();
  /** Where an object ends above or below its own position. */
  private edge(node: GameNode, object: Object3D, side: 'min' | 'max') {
    let shape = this.shapes.get(node);
    if (!shape) this.shapes.set(node, shape = objectBounds(node, object));
    placed.makeRotationFromQuaternion(object.quaternion).scale(object.scale);
    return bounds.copy(shape).applyMatrix4(placed)[side].y;
  }
  /** The top is no higher than the feet of a player who is not jumping. */
  private underfoot(node: GameNode, object: Object3D) {
    return object.position.y + this.edge(node, object, 'max') <=
      this.playerNode!.position[1] + this.edge(this.playerNode!, this.player!, 'min') + 0.05;
  }
}
const placed = new Matrix4(), bounds = new Box3();
const girth = ({ scale }: Object3D) => 0.25 + 0.4 * Math.max(scale.x, scale.z);

/** Start a keyboard-controlled game on an existing canvas. Call dispose on unmount. */
export function mountGame(canvas: HTMLCanvasElement, project: GameProject, hooks: GameHooks = {}) {
  const view=startGameDriver(project,hooks,canvas,'mount',42);
  return {game:view.game,dispose:view.dispose,ready:view.ready,get renderScale(){return view.renderScale;},
    /** Stop the clock from outside the game, whatever its script does. The picture stays. */
    pause(){view.suspend(true);},resume(){view.suspend(false);}};
}

/** @internal Common preparation, view and teardown. Only the realtime clock schedules frames. */
export function startGameDriver(project:GameProject,hooks:GameHooks,canvas:HTMLCanvasElement|undefined,
    clock:'mount'|'manual'|'realtime',seed:number) {
  const manual=clock==='manual';
  // Preserve mountGame's incremental first frame. An explicit session releases
  // its realtime clock only after both script and scenery readiness.
  let scheduled=clock==='mount';
  const game = new Game(project,hooks,!!project.worldCells && project.streaming?.incremental!==false,true,!canvas,seed);
  let renderer: ReturnType<typeof createRenderer>;
  let observer: ResizeObserver | undefined;
  let disposed = false, suspended=false, stale=false;
  /** Keys that have gone down in a pause and are still held. */
  const waiting=new Set<string>();
  const usable=project.nodes.some(n=>n.interaction);
  const resolution=new AdaptiveResolution(project.renderScale);
  let width=0,height=0;
  const quality=()=>project.playQuality ?? (resolution.scale<1 ? 'performance' : 'full');
  const applyQuality=()=>game.setPlayQuality(quality(),project.playQuality!=='full');
  const applyResolution=()=>{
    renderer.setSize(Math.max(1,Math.round(width*resolution.scale)), Math.max(1,Math.round(height*resolution.scale)), false);
    applyQuality();
  };
  const camera=game.camera;
  const autoEye=camera.position.clone(),autoOrientation=camera.quaternion.clone(),autoUp=camera.up.clone();
  const autoFov='fov' in camera ? camera.fov : undefined;
  let autoFrame=!project.camera;
  function resize() {
    if (disposed || !canvas) return;
    if(width && (!canvas.clientWidth || !canvas.clientHeight))return;
    const w=canvas.clientWidth || window.innerWidth || 800;
    const h=canvas.clientHeight || window.innerHeight || 600;
    if(w===width && h===height)return;
    width=w;height=h;
    stale=suspended;
    camera.aspect=w/h;
    // Keep auto-framing an untouched default camera in portrait. Once a
    // script takes control only the projection should follow the canvas.
    if(autoFrame && 'fov' in camera && camera.fov===autoFov && camera.zoom===1 &&
        camera.position.equals(autoEye) && camera.quaternion.equals(autoOrientation) &&
        camera.up.equals(autoUp)) {
      frameCamera(camera,camera.aspect);
      autoEye.copy(camera.position);
      autoOrientation.copy(camera.quaternion);
    } else {
      autoFrame=false;
      if('left' in camera) {
        const centre=(camera.left+camera.right)/2;
        const halfWidth=(camera.top-camera.bottom)*camera.aspect/2;
        camera.left=centre-halfWidth;
        camera.right=centre+halfWidth;
      }
      game.fitView();
      camera.updateProjectionMatrix();
    }
    applyResolution();
  }
  const down = (e: KeyboardEvent & { targetEditable?: boolean }) => {
    // SoftN forwards targetEditable even when the event target is the guest window.
    const target = e.target as HTMLElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.targetEditable ||
        target?.isContentEditable || /^(input|textarea|select)$/i.test(target?.tagName ?? '')) return;
    const key = e.key.toLowerCase();
    if (key === ' ' && target?.tagName === 'BUTTON') return;
    if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) e.preventDefault();
    if (suspended && key !== 'r') { if (!e.repeat) waiting.add(key); return; }
    if (key === ' ' && !e.repeat && !hooks.debugger?.blocked) game.jump();
    if (key === 'e' && !e.repeat && usable) game.interact();
    if (key === 'r' && !e.repeat) game.restart();
    if(!e.repeat)game.setKey(key,true);
  };
  const up = (e: KeyboardEvent) => { waiting.delete(e.key.toLowerCase()); game.setKey(e.key.toLowerCase(),false); };
  const clear = () => { waiting.clear(); game.clearInput(); };
  function takeUp(device:InputDevice) {
    if(game.input.device===device || game.disposed)return;
    game.input.device=device;
    // A run that is still being prepared asks when it starts.
    if(!game.preparingPhysics)hooks.device?.(game,device);
  }
  // On their way down, so whoever answers the key or the press knows of it already.
  const typed = (e: KeyboardEvent & { targetEditable?: boolean }) => { if(!e.repeat && !e.targetEditable)takeUp('keys'); };
  const pressed = (e: PointerEvent) => takeUp(e.pointerType==='touch' || e.pointerType==='pen' ? 'touch' : 'keys');
  // Only the page's own clock reads them. Steps that somebody else asks for, headless or in a replay, never do.
  const gamepads=project.controls?.gamepad!==false;
  function readGamepads() {
    const pads=pageGamepads();
    if(!pads)return;
    const fresh=game.input.pad.read(pads,button=>{
      takeUp('gamepad');
      return !game.preparingPhysics && hooks.gamepad?.(game,button)===true || suspended;
    });
    if(game.input.pad.used)takeUp('gamepad');
    if(hooks.debugger?.blocked)return;
    if(fresh.includes('south'))game.jump();
    if(usable && (fresh.includes('west') || fresh.includes('east')))game.interact();
  }
  let frame: number | undefined;
  let last: number | undefined;
  let run=game.runId;
  const suspend=()=>{last=undefined;clear();};
  let physicsTimer:ReturnType<typeof setTimeout>|undefined;
  let startup:{resolve:(started:boolean)=>void;reject:(error:unknown)=>void}|undefined;
  const budget=game.frameBudget;
  function schedulePlay() {
    // A complete opening view still waits for required scenery. Explicit
    // waits are independent of the adaptive background budget.
    if(!game.activating && project.streaming && game.worldStats.pending) {
      void game.worldReady().then(()=>{if(!disposed)frame=requestAnimationFrame(tick);});
    } else frame=requestAnimationFrame(tick);
  }
  // ZIPP timers yield between slices, including while the first animation
  // frame is waiting. Avoid introducing one display interval per small job.
  function prepare() {
    physicsTimer=undefined;
    if(disposed || game.disposed)return dispose();
    try {
      if(!game.preparePhysics()) {
        if(!disposed)physicsTimer=setTimeout(prepare,0);
        return;
      }
      if(disposed || game.disposed)return dispose();
      startup?.resolve(true);
      startup=undefined;
      if(scheduled)schedulePlay();
    } catch(error) {
      const initial=startup;
      startup=undefined;
      dispose();
      if(initial)initial.reject(error);
      else throw error;
    }
  }
  function tick(now: number) {
    if (disposed || game.disposed) return dispose();
    try {
      if(run!==game.runId) {
        run=game.runId;
        last=undefined;
      }
      if(gamepads) {
        readGamepads();
        if(disposed || game.disposed)return dispose();
      }
      if(suspended || game.loadingLevel) {
        last=undefined;
        if(stale) {
          stale=false;
          game.drawView(()=>renderGameFrame(renderer,game.scene,game.camera));
        }
        frame=requestAnimationFrame(tick);
        return;
      }
      if(game.preparingPhysics) {
        last=undefined;
        prepare();
        return;
      }
      // Keep the loading view (or previous frame on a cold restart) until
      // there is at least one complete scenery cell. Do not consume input
      // or advance the clock while the first usable view is being built.
      if(game.activating && !game.worldStats.loaded && !game.disposed) {
        game.updateWorld();
        last=undefined;
        if(!disposed)frame=requestAnimationFrame(tick);
        return;
      }
      // Resolution changes must never reset a script-driven camera.
      const interval=last===undefined ? 0 : now-last;
      if(resolution.update(game.loading ? 0 : interval))applyResolution();
      const trace=hooks.frameTiming;
      const begin=trace || budget ? performance.now() : 0;
      budget?.begin(begin,interval);
      game.physicsMs=0;
      game.physics.setGPUCloth((renderer as {softnBackend?:string}).softnBackend==='webgpu');
      game.step(interval/1000);
      if (game.disposed) return dispose();
      last = now;
      if(game.preparingPhysics || game.loadingLevel || run!==game.runId) {
        budget?.finish(begin,performance.now());
        last=undefined;
        frame=requestAnimationFrame(tick);
        return;
      }
      // A script that reads the scene in again, to change its light for instance, gets it as it was authored.
      if(game.scene.userData.softnFast===undefined)applyQuality();
      const updated=trace || budget ? performance.now() : 0;
      const drawTiming=trace ? {cull:0,list:0,renderer:0} : undefined;
      game.drawView(()=>renderGameFrame(renderer,game.scene,game.camera,budget?.predict,drawTiming));
      const end=trace || budget ? performance.now() : 0;
      budget?.finish(updated,end);
      const host=renderer as {softnBackend?:'webgpu'|'webgl2';softnFallback?:string;softnVisibility?:FrameTiming['visibility'];softnShaderCache?:FrameTiming['shaderCache']};
      if(trace && interval>0)trace({interval,update:updated-begin,physics:game.physicsMs,
        renderer:host.softnBackend ?? 'webgl2',fallback:host.softnFallback,visibility:host.softnVisibility,shaderCache:host.softnShaderCache,
        submit:end-updated,drawTiming,scale:resolution.scale,quality:game.scene.userData.softnFast?'performance':'full',
        budgetMs:budget?.milliseconds,physicsPreparation:game.physicsPreparation,
        landscape:game.landscapeStats, animation:game.animationStats,
        ...game.instanceStats, particles:game.particleCount, gpuCloth:game.physics.gpuClothCount,
        spatial:game.physics.spatialStats(), world:game.worldStats,
        reused:(renderer as {softnFrameReused?:boolean}).softnFrameReused===true});
      if(disposed)return;
      frame = requestAnimationFrame(tick);
    } catch (error) {
      dispose();
      throw error;
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (frame !== undefined) cancelAnimationFrame(frame);
    if(physicsTimer!==undefined)clearTimeout(physicsTimer);
    startup?.resolve(false);
    startup=undefined;
    observer?.disconnect();
    if(!manual && canvas) {
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
      window.removeEventListener('keydown', typed, true);
      window.removeEventListener('pointerdown', pressed, true);
      canvas.removeEventListener?.('softn:pause',suspend);
      if(typeof document!=='undefined')document.removeEventListener?.('visibilitychange',suspend);
    }
    game.dispose();
    if (renderer) disposeGameRenderer(renderer);
  }
  let ready:Promise<boolean>;
  try {
    if(canvas) {
      renderer = createRenderer(canvas,!!(project.bloom || project.lens || project.occlusion));
      if(!project.renderScale && (renderer as {softnSoftware?:boolean}).softnSoftware)resolution.scale=.75;
      game.scene.userData.softnRetainFrame=true;
      resize();
    }
    if(!manual && canvas && typeof matchMedia==='function' && matchMedia('(pointer: coarse)').matches)game.input.device='touch';
    game.restart();
    if(!manual && canvas) {
      observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : undefined;
      observer?.observe(canvas);
      window.addEventListener('resize', resize);
      window.addEventListener('keydown', down);
      window.addEventListener('keyup', up);
      window.addEventListener('blur', clear);
      window.addEventListener('keydown', typed, true);
      window.addEventListener('pointerdown', pressed, true);
      canvas.addEventListener?.('softn:pause',suspend);
      if(typeof document!=='undefined')document.addEventListener?.('visibilitychange',suspend);
    }
    if(game.preparingPhysics) {
      ready=new Promise<boolean>((resolve,reject)=>{startup={resolve,reject};});
      physicsTimer=setTimeout(prepare,0);
    } else {
      ready=Promise.resolve(!game.disposed);
      if(scheduled)schedulePlay();
    }
  } catch (error) {
    dispose();
    throw error;
  }
  function draw(){
    if(disposed || !canvas || !manual)return;
    resize();
    game.drawView(()=>renderGameFrame(renderer,game.scene,game.camera));
  }
  function play(){
    if(!disposed && !scheduled && !manual){scheduled=true;schedulePlay();}
  }
  return { game, dispose, ready, draw, play, suspend(value:boolean){
      const held=value ? [] : [...waiting];
      suspended=value;
      suspend();
      game.holdSounds(value);
      for(const key of held)game.setKey(key,true);
    },
    get renderScale(){return resolution.scale;} };
}
