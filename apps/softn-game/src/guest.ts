// Runs inside ZIPP in both the editor preview and the downloaded .softn file.
import { type LevelSession, type LevelState, LogicDebugger, mountGame, type GameHooks, type FrameTiming, type Game, type GameProject } from '@softn/game';
import { simulate, type GameScript, type GuestAgent } from './guestSimulation';

type Campaign=Pick<LevelSession,'id'|'levels'|'state'> & {menu?:boolean;failed?:boolean};
type SoftNHost={softn?:{agent?:GuestAgent;apps?:{openLevel?(id:string,state:LevelState):Promise<void>}}};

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
  let progress=-1;
  const hooks:GameHooks = {
    physicsProgress(value) {
      const next=Math.floor(value*10)*10;
      if(next!==progress && next<100)message.textContent='Loading scene…   ·   Physics '+next+'%';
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
      showScore(game);
      const controls = touch ? 'Hold an arrow to move' : 'WASD / Arrows   ·   Space to jump   ·   R to restart';
      message.textContent = game.player ? controls+(project.nodes.some(n=>n.interaction)?'   ·   E to interact':'') : 'Scene preview';
      return script.start?.(game);
    },
    collect(game, node) {
      showScore(game);
      script.collect?.(game, node);
    },
    interact(game, node) {
      message.textContent = node.interaction!.message;
      script.interact?.(game, node);
    },
    interactions: script.interactions,
    commands: script.commands,
    terminal: script.terminal,
    use: script.use,
    publicState: script.publicState,
    win(game) {
      message.textContent = 'All collected!   ·   Restart to play again';
      script.win?.(game);
    },
    update: script.update,
    frameTiming: script.frameTiming,
    contact: script.contact,
    motionEvent: script.motionEvent,
  };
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
      hooks.frameTiming=script.frameTiming;
      stats.textContent='';
    }else{
      stats.textContent='Measuring frames…';
      const meter=frameMeter(stats);
      hooks.frameTiming=frame=>{
        script.frameTiming?.(frame);
        meter(frame);
      };
    }
  };
  window.addEventListener('keydown',toggle);
  document.getElementById('restart')!.addEventListener('click', () => {
    document.getElementById('level-error')!.textContent='';
    session.game.restart();
  });
  if (debug) debugPanel(session.game, debug);
  for (const key of ['w', 'a', 's', 'd',' ']) {
    const button = document.getElementById(key===' ' ? 'jump' : key)!;
    button.addEventListener('pointerdown', () => {
      session.game.setKey(key,true);
      if(key===' ' && !debug?.blocked)session.game.jump();
    });
    for (const event of ['pointerup', 'pointercancel', 'pointerleave']) {
      button.addEventListener(event, () => session.game.setKey(key,false));
    }
  }
  canvas.focus();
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
