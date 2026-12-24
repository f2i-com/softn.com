// Runs inside ZIPP in both the editor preview and the downloaded .softn file.
import './guestBrowser';
import { type LevelSession, type LevelState, LogicDebugger, mountGame, type GameHooks, type FrameTiming, type Game, type GameProject, type SoundOutput } from '@softn/game';
import { captureMouse } from './guestCapture';
import { bindControls } from './guestControls';
import { againLine, bindPrompt, controlLine } from './guestHints';
import { bindPause } from './guestPause';
import { holdSounds, untilDrawn } from './guestStart';
import { createHud } from './hudView';
import { simulate, type GameScript, type GuestAgent } from './guestSimulation';

type Campaign=Pick<LevelSession,'id'|'levels'|'state'> & {menu?:boolean;failed?:boolean};
type SoftNHost={softn?:{agent?:GuestAgent;audio?:SoundOutput;apps?:{openLevel?(id:string,state:LevelState):Promise<void>}}};

export function play(project: GameProject, module: GameScript, breakpoints?: string[], links?:Campaign, replayable=false) {
  if (typeof __SOFTN_GAME_AGENT__ !== 'undefined' && __SOFTN_GAME_AGENT__) {
    const host=(globalThis as SoftNHost).softn;
    if(host?.agent?.mode==='headless') {
      return simulate(host.agent, project, module, replayable, links && {
        ...links,
        async open(id,state) {
          if(!host.apps?.openLevel)throw new Error('Level changes are unavailable.');
          // The host replaces this worker. Deliver the loading receipt first.
          await new Promise(resolve=>setTimeout(resolve,0));
          await host.apps.openLevel(id,state);
        },
        error(){host.agent?.fail('NOT_READY');},
      });
    }
  }
  // Playtests and agent simulation read the same exports.
  const script=module.createHooks ? module.createHooks() : module;
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const message = document.getElementById('message')!;
  const score = document.getElementById('score')!;
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const showScore = (game: Game) => {
    score.textContent = game.pickups.length ? '◆   ' + game.score + ' / ' + game.pickups.length : '';
  };
  const debug = breakpoints && new LogicDebugger(breakpoints);
  const { hud } = project;
  const steering = project.controls;
  const turning = steering?.look && ['behind','first-person'].includes(project.camera?.follow?.mode ?? '');
  const usable = project.nodes.some(n=>n.interaction);
  // A level that is entered from another one goes straight on.
  let opening = !!hud?.title && !links?.state;
  // A frozen clock would leave the timer at the moment the game ended.
  let ended: number | undefined;
  const display = hud && createHud(document, hud, {
    press(button) { player?.goOn(); session.game.press(button); canvas.focus(); },
    play() {
      opening = session.game.paused = false;
      display!.screen();
      player?.screen();
      say(waiting);
      sounds?.release();
    },
    restart() { session.game.restart(); },
  }, { touch,
    behind: ['view', 'restart', 'levels', 'pad'].map(id => document.getElementById(id)!) });
  if (display) {
    document.body.appendChild(display.root);
    document.getElementById('restart')!.hidden = hud.restart === false;
    // The page around the game may give it the keys and not the focus. Ask before the game hears them
    // itself, and leave alone what is meant for a field or a button.
    window.addEventListener('keydown', event => {
      if ((event.key !== 'Enter' && event.key !== ' ') || event.repeat || event.ctrlKey || event.altKey || event.metaKey || drawing.covered() ||
        !/^(|html|body|canvas)$/i.test((event.target as HTMLElement | null)?.tagName ?? '') || !display.answer()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    });
  }
  // A right click belongs to the game: the browser's menu is of use to a field or a link alone.
  window.addEventListener('contextmenu', event => {
    if (!(event.target as Element | null)?.closest?.('input,textarea,select,[contenteditable],a[href]')) event.preventDefault();
  });
  const audio = (globalThis as SoftNHost).softn?.audio;
  const sounds = opening && audio ? holdSounds(audio, () => opening) : undefined;
  type Line = string | (() => string);
  /** Said behind the title screen, and the seconds of play for which the line stays. */
  let waiting: Line = '', left = 0;
  /** What the line says, and how it is found where it names a button. */
  let said = '', renew: (() => string) | undefined;
  /** The message line. With a display it makes room again after a while. */
  function say(line: Line) {
    left = 5;
    if (opening) { waiting = line; return; }
    renew = typeof line === 'string' ? undefined : line;
    message.textContent = said = typeof line === 'string' ? line : line();
  }
  /** The first hooks run before there is a session. */
  let current: Game;
  const controls = () => controlLine(project, current);
  /** Below the title's button, and not for a player that a script moves or that nobody sees. */
  const walks = project.nodes.some(n => n.role === 'player' && !n.hidden);
  const explain = () => display?.hint(walks && current.player && !current.manualPlayer ? controls() : '');
  /** The game has a player that moves by itself, and no line of its own about the controls. */
  const common = (game: Game) => !!game.player && !game.manualPlayer && message.textContent === said;
  /** The line of a run that is over. Without a screen it is all that says how to begin again. */
  let last: (() => string) | undefined;
  function finish(game: Game, name: 'win' | 'lose', result: string, again?: string) {
    if (display?.screen(name)) say('');
    else say(last = () => againLine(result, game, again));
    player?.screen();
  }
  let progress=-1;
  /** Known once the game is mounted, which calls the first hooks. */
  let player: ReturnType<typeof bindPause> | undefined = undefined;
  /** What changes by itself while the game runs: a thing in reach, a menu of the script's. */
  let look = () => {};
  const hooks:GameHooks = {
    physicsProgress(value) {
      const next=Math.floor(value*10)*10;
      if(next!==progress && next<100)(document.getElementById('loading-text') ?? message).textContent='Loading scene…   ·   Physics '+next+'%';
      progress=next;
    },
    session:links && {
      ...links,
      async open(id,state) {
        const apps=(globalThis as SoftNHost).softn?.apps;
        if(!apps?.openLevel)throw new Error('Update SoftN to play linked levels.');
        const before=message.textContent;
        document.getElementById('level-error')!.textContent='';
        message.textContent='Loading '+(links.levels.find(link=>link.id===id)?.name ?? 'home')+'…';
        try { await apps.openLevel(id,state); }
        catch(e) { message.textContent=before;throw e; }
      },
      error(reason){document.getElementById('level-error')!.textContent=reason;},
    },
    debugger: debug,
    start(game) {
      player?.goOn();
      current = game;
      if (display) {
        ended = undefined;
        display.screen(opening ? 'title' : undefined);
        player?.screen();
        if (opening) {
          game.paused = true;
          message.textContent = said = '';
        }
        say(game.player && !opening ? controls : '');
        display.update(game);
      } else {
        showScore(game);
        say(game.player ? controls : 'Scene preview');
      }
      const started = script.start?.(game);
      explain();
      return started;
    },
    collect(game, node) {
      if (!display) showScore(game);
      script.collect?.(game, node);
    },
    interact(game, node) {
      say(node.interaction!.message);
      script.interact?.(game, node);
    },
    interactions: script.interactions,
    commands: script.commands,
    terminal: script.terminal,
    use: script.use,
    publicState: script.publicState,
    win(game) {
      finish(game, 'win', game.outcome ? 'You win!' : 'All collected!');
      script.win?.(game);
    },
    lose(game) {
      finish(game, 'lose', 'Game over', 'try again');
      script.lose?.(game);
    },
    message(game, text) {
      say(text);
      script.message?.(game, text);
    },
    audio: sounds?.output ?? audio,
    sound: script.sound,
    press: script.press,
    gamepad: (game, button) => player?.press(button, () => script.gamepad?.(game, button)),
    device(game, device) {
      explain();
      if (renew && message.textContent === said) message.textContent = said = renew();
      // With a display the controls were on the title screen, or their line has gone by now.
      else if (display && !said && common(game) && player?.playing()) say(controls);
      player?.device();
      look();
      script.device?.(game, device);
    },
    update: display ? (game, dt) => {
      script.update?.(game, dt);
      player?.update();
      if (left > 0 && (left -= dt) <= 0) { message.textContent = said = ''; renew = undefined; }
      if (game.outcome || game.won) ended ??= game.time;
      display.update(ended === undefined ? game : { time: ended, score: game.score, pickups: game.pickups, numbers: game.numbers });
    } : script.update,
    frameTiming: script.frameTiming,
    contact: script.contact,
    motionEvent: script.motionEvent,
  };
  // Nothing of the display answers before there is a picture to see behind it.
  display?.root.setAttribute('inert', '');
  const drawing = untilDrawn(hooks, () => {
    display?.root.removeAttribute('inert');
    display?.focus();
    look();
  });
  let session: ReturnType<typeof mountGame>;
  try {
    session=mountGame(canvas,project,hooks);
  } catch (error) {
    // Renderer creation precedes play. The launcher reports this stable
    // stage to host chrome, even if the app's script has already loaded.
    if (/webgl|webgpu|graphics context/i.test(String(error))) {
      throw new Error('Graphics startup failed. WebGL 2 or WebGPU is unavailable.');
    }
    throw error;
  }
  if(links?.failed)document.getElementById('level-error')!.textContent='Level startup failed. Returned home.';
  if(links && links.menu!==false) {
    const toggle=document.getElementById('levels')!;
    const panel=document.getElementById('destinations')!;
    toggle.hidden=false;
    toggle.addEventListener('click',()=>{
      panel.hidden=!panel.hidden;
      document.getElementById('level-error')!.textContent='';
    });
    for(const link of [{id:'home',name:'Home'},...links.levels])if(link.id!==links.id) {
      const button=document.createElement('button');
      button.textContent=link.name;
      button.addEventListener('click',()=>{
        panel.hidden=true;
        void session.game.travel(link.id);
      });
      panel.appendChild(button);
    }
  }
  const stats=document.getElementById('frame-times')!;
  let metering=false;
  const toggle=(event:KeyboardEvent)=>{
    if(event.key!=='F3' || event.repeat || event.ctrlKey || event.altKey || event.metaKey)return;
    event.preventDefault();
    metering=!metering;
    if(!metering){
      drawing.time(script.frameTiming);
      stats.textContent='';
    }else{
      stats.textContent='Measuring frames…';
      const meter=frameMeter(stats);
      drawing.time(frame=>{
        script.frameTiming?.(frame);
        meter(frame);
      });
    }
  };
  window.addEventListener('keydown',toggle);
  document.getElementById('restart')!.addEventListener('click', () => {
    document.getElementById('level-error')!.textContent='';
    player?.goOn();
    session.game.restart();
    // Or Space would press Restart again in place of a jump.
    canvas.focus();
  });
  if (debug) debugPanel(session.game, debug);
  for (const [key, id] of [['w', 'w'], ['a', 'a'], ['s', 's'], ['d', 'd'], [' ', 'jump'], ['e', 'use']]) {
    const button = document.getElementById(id)!;
    button.addEventListener('pointerdown', () => {
      session.game.setKey(key,true);
      if(key===' ' && !debug?.blocked)session.game.jump();
      if(key==='e' && usable)session.game.interact();
    });
    for (const event of ['pointerup', 'pointercancel', 'pointerleave']) {
      button.addEventListener(event, () => session.game.setKey(key,false));
    }
  }
  if (usable) document.getElementById('use')!.hidden = false;
  if (opening) display!.screen('title');
  else canvas.focus();
  const { game } = session;
  player = bindPause({ canvas, session, display, busy: () => drawing.covered() || !!debug?.blocked,
    // Collecting everything may be only the beginning. It is over for as long as the line says so.
    over: () => !!game.outcome || !!script.terminal?.(game) || game.won && !!last && renew === last && message.textContent === said,
    controls: () => common(game) && renew !== controls ? controls() : '' });
  const drag = steering && bindControls(canvas, steering, game.input, touch);
  let mouse: ReturnType<typeof captureMouse> | undefined;
  if (drag && turning && steering.look === 'lock') player.capture(mouse = captureMouse(canvas, {
    wanted: player.playing, look: (x, y) => game.input.look(x, y), drag, lost: () => player!.pause(),
  }));
  // A script's own targets are its own to show.
  const prompt = bindPrompt({ game, uses: usable && !script.interactions, playing: player.playing, mouse: () => mouse?.asks ?? '' });
  look = () => { prompt(); player!.tell(); };
  const timer = setInterval(() => { if (game.disposed) clearInterval(timer); else look(); }, 200);
  // Propagate asynchronous start failures to the level launcher so it can
  // return to the home scene with the original player state.
  return session.ready;
}

// Preview-only controls use the container's DOM event channel. A snapshot
// is data only, and the editor never evaluates text supplied by the guest.
function debugPanel(game: Game, debug: LogicDebugger) {
  const panel = document.getElementById('logic-debug')!;
  const state = document.createElement('output');
  state.id = 'logic-state';
  panel.appendChild(state);
  let last = '';
  function report() {
    const data = JSON.stringify(debug.snapshot(game));
    if (last !== data) state.textContent = last = data;
  }
  function command(id: string, run: () => void) {
    const button = document.createElement('button');
    button.id = 'logic-' + id;
    button.addEventListener('click', () => { run(); report(); });
    panel.appendChild(button);
  }
  command('pause', () => debug.pause());
  command('resume', () => debug.resume());
  command('step', () => debug.step(game));
  command('reset', () => game.restart());
  for (const { id } of game.project.graph?.nodes ?? []) {
    command('break-' + id, () => {
      if (!debug.breakpoints.delete(id)) debug.breakpoints.add(id);
    });
  }
  report();
  const timer = setInterval(() => { if (game.disposed) clearInterval(timer); else report(); }, 120);
}

function frameMeter(output:HTMLElement) {
  let elapsed=0,count=0,update=0,physics=0,submit=0,reused=0,unloading=0,simplifying=0;
  let cull=0,list=0,renderer=0,slow=0,peakUpdate=0,peakSubmit=0;
  const intervals:number[]=[];
  return (frame:FrameTiming)=>{
    intervals.push(frame.interval);
    // The interval ends when this tick starts. Report CPU work separately
    // so a late callback isn't blamed on the work it is about to do.
    if(frame.interval>25)slow++;
    if(frame.update+frame.submit>peakUpdate+peakSubmit) {
      peakUpdate=frame.update;
      peakSubmit=frame.submit;
    }
    elapsed+=frame.interval;
    update+=frame.update;
    physics+=frame.physics;
    submit+=frame.submit;
    if(frame.drawTiming) {
      cull+=frame.drawTiming.cull;
      list+=frame.drawTiming.list;
      renderer+=frame.drawTiming.renderer;
    }
    unloading=Math.max(unloading,frame.world.unloading);
    simplifying=Math.max(simplifying,frame.world.simplifying);
    if(frame.reused)reused++;
    count++;
    if(elapsed<500)return;
    intervals.sort((a,b)=>a-b);
    const p95=intervals[Math.ceil(count*.95)-1],peak=intervals[count-1];
    intervals.length=0;
    const average=(ms:number)=>(ms/count).toFixed(1)+' ms';
    const gpu:string[]=[];
    if(frame.instances) gpu.push(frame.instances+' instances in '+frame.batches+(frame.batches===1?' batch':' batches'));
    if(frame.reusedBatches || frame.pooledBatches)gpu.push((frame.reusedBatches ?? 0)+(frame.reusedBatches===1?' batch':' batches')+' reused, '+(frame.pooledBatches ?? 0)+' idle');
    if(frame.visibility?.instances) {
      const v=frame.visibility;
      if(v.lodInstances)gpu.push(v.lodInstances+' GPU LOD');
      gpu.push(v.instances+' tested for visibility'+(v.workgroups!==undefined?' in '+v.workgroups+' workgroups':'')+
        (v.occluders?', '+v.occluders+(v.occluders===1?' wall':' walls'):'')+
        (v.reused?', '+v.reused+(v.reused===1?' cached batch':' cached batches'):''));
    }
    const shaders=frame.shaderCache;
    if(frame.particles) gpu.push(frame.particles+' particles');
    if(frame.gpuCloth) gpu.push(frame.gpuCloth+' cloth '+(frame.gpuCloth===1?'mesh':'meshes'));
    const {bodies,mode,pairChecks}=frame.spatial;
    const w=frame.world,l=frame.landscape,a=frame.animation;
    const preparation=frame.physicsPreparation;
    const scheduling:string[]=[];
    if(frame.budgetMs!==undefined)scheduling.push(frame.budgetMs.toFixed(1)+' ms background budget');
    if(preparation)scheduling.push('Physics setup '+preparation.slices+(preparation.slices===1?' slice, ':' slices, ')+preparation.longestMs.toFixed(1)+' ms max');
    output.textContent=(count*1000/elapsed).toFixed(1)+' FPS  ·  '+average(elapsed)+'  ·  '+Math.round(frame.scale*100)+'%  ·  '+frame.quality+(reused?'  ·  '+reused+'/'+count+' reused':'')+'\n'+
      (frame.renderer==='webgpu'?'WebGPU':'WebGL 2')+(frame.fallback?'  ·  '+frame.fallback:'')+'\n'+
      'Update '+average(update)+'  ·  Physics '+average(physics)+'  ·  Submit '+average(submit)+
      (frame.drawTiming?'\nCull '+average(cull)+'  ·  Draw list '+average(list)+'  ·  Renderer '+average(renderer):'')+
      '\nFrame time  ·  p95 '+p95.toFixed(1)+' ms  ·  peak '+peak.toFixed(1)+' ms'+
      '  ·  '+slow+'/'+count+' over 25 ms'+
      '\nBusiest tick  ·  '+(peakUpdate+peakSubmit).toFixed(1)+' ms  ·  '+peakUpdate.toFixed(1)+' update  ·  '+peakSubmit.toFixed(1)+' submit'+
      (scheduling.length?'\n'+scheduling.join('  ·  '):'')+
      (shaders && (shaders.warmPipelines || shaders.moduleHits || shaders.readyPipelines)?
        '\nShaders  ·  '+shaders.warmPipelines+(shaders.warmPipelines===1?' warm hit':' warm hits')+
        (shaders.readyPipelines?'  ·  '+shaders.readyPipelines+' ready':'')+
        '  ·  '+shaders.moduleHits+(shaders.moduleHits===1?' module hit':' module hits'):'')+
      (gpu.length?'\nGPU  ·  '+gpu.join('  ·  '):'')+
      (bodies?'\n'+(mode==='tree'?'Spatial tree':'Sweep')+'  ·  '+bodies+' bodies  ·  '+pairChecks+' pair checks':'')+
      (w.near+w.medium+w.far?'\nLOD  ·  '+w.near+' high  ·  '+w.medium+' medium  ·  '+w.far+' low  ·  '+w.trianglesSaved+' triangles saved':'')+
      (unloading || simplifying?'\nPeak queue  ·  '+unloading+' meshes unloading  ·  '+simplifying+' simplifying':'')+
      (w.occluders?'\nVisibility  ·  '+w.occluders+' occluders  ·  '+w.occluded+' hidden':'')+
      (l.chunks?'\nTerrain  ·  '+l.chunks+' tiles  ·  '+l.grass+' grass clumps  ·  '+l.trees+' trees':'')+
      (a.sampled+a.skipped?'\nCharacters  ·  '+a.full+' full  ·  '+a.medium+' medium  ·  '+a.far+' far  ·  '+a.offscreen+' offscreen  ·  '+a.skipped+' poses skipped':'')+
      (w.cells?'\nWorld  ·  '+w.loaded+'/'+w.cells+' cells  ·  '+w.objects+' streamed  ·  '+w.pending+' loading'+
        (w.errors?'  ·  '+w.errors+' failed':''):'')+
      (w.cachedCells || w.cacheHits?'\nCache  ·  '+w.cachedCells+' cells  ·  '+w.cachedObjects+' ready objects  ·  '+w.cacheHits+' hits':'');
    slow=peakUpdate=peakSubmit=0;
    elapsed=count=update=physics=submit=cull=list=renderer=reused=unloading=simplifying=0;
  };
}
