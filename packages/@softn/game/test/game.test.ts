import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mesh, MeshStandardMaterial } from 'three';
import { Game, mountGame } from '../src/game';
import { LogicDebugger } from '../src/graph';
import { createGrove } from '../src/grove';
import { primitiveMesh } from '../src/modeling';
import { archiveScene, createProject, makeNode, maxNodes, validateProject, type GameNode } from '../src/project';
import { createRenderer, GameScene } from '../src/scene';

// Keep the real Three.js objects, cameras and cleanup logic. Only WebGL needs a GPU.
vi.mock('../src/scene', async importOriginal => ({
  ...await importOriginal<typeof import('../src/scene')>(),
  createRenderer: vi.fn(),
}));

function level(...nodes: GameNode[]) {
  const player = makeNode('box', 'hero', { role: 'player', position: [0, 1, 0] });
  return { ...createProject(), nodes: [player, ...nodes] };
}

describe('project format', () => {
  it('supports a scripted controller and paused menu ticks until restart', () => {
    const update = vi.fn();
    const game = new Game(level(), { update });
    game.restart();
    game.manualPlayer = true;
    game.player!.position.y = 4;
    game.setKey('d', true);
    game.jump();
    game.step(.1);
    expect(game.player!.position.toArray()).toEqual([0,4,0]);
    game.paused = true;
    game.step(.1);
    expect(update).toHaveBeenLastCalledWith(game, 0);
    expect(game.time).toBe(.1);
    game.restart();
    expect(game.manualPlayer || game.paused).toBe(false);
    game.setKey('d', true);
    game.step(.1);
    expect(game.player!.position.x).toBeGreaterThan(0);
    game.dispose();
  });
  it('round-trips the starter and treats guest source as data in the host SDK', () => {
    const project = createGrove();
    project.code = 'throw new Error("Guest only")';
    project.language = 'ts';
    const loaded = validateProject(JSON.parse(JSON.stringify(project)));
    expect(loaded).toEqual(project);
    const game = new Game(loaded);
    game.restart();
    game.step(0.1);
    expect(game.player).toBeDefined();
    expect(game.pickups.length).toBeGreaterThan(0);
    expect(game.objects.size).toBe(project.nodes.length);
    expect(loaded).toEqual(project);
    game.dispose();
  });

  it('rejects malformed fields, duplicate identities and ambiguous player assignments', () => {
    const node = makeNode('box', 'one');
    for (const invalid of [
      { version: 2 }, { name: '' }, { background: 'red' }, { radius: 0 }, { sun: NaN },
      { speed: Infinity }, { language: 'unknown' }, { code: ' '.repeat(1000001) },
      { nodes: [node, node] }, { nodes: Array.from({ length: maxNodes + 1 }, (_, i) => makeNode('box', String(i))) },
      level(makeNode('sphere', 'rival', { role: 'player' })),
    ]) expect(() => validateProject({ ...createProject(), ...invalid })).toThrow();
    for (const invalid of [
      { position: [1, 2] }, { scale: [0, 1, 1] }, { rotation: [NaN, 0, 1] },
      { role: 'unknown' }, { kind: 'mesh' }, { hidden: 1 }, { mesh: primitiveMesh('box') },
    ]) expect(() => validateProject({ ...createProject(), nodes: [{ ...node, ...invalid }] })).toThrow();
  });

  it('enforces a total corner budget even with individually valid meshes', () => {
    const mesh = primitiveMesh('box');
    mesh.faces = Array(8192).fill(mesh.faces[0]);
    const nodes = Array.from({ length: 4 }, (_, i) => makeNode('mesh', String(i), { mesh }));
    expect(() => validateProject(level(...nodes))).toThrow(/corners/);
  });
});

describe('simulation', () => {
  it('preserves a saved camera angle and accounts for its target when moving', () => {
    const game = new Game({ ...level(), camera: { position: [8, 3, 5], target: [2, 0, 5] } });
    expect(game.camera.position.toArray()).toEqual([8, 3, 5]);
    game.keys.add('w');
    game.step(0.1);
    expect(game.player!.position.x).toBeCloseTo(-game.speed * 0.1);
    expect(game.player!.position.z).toBeCloseTo(0);
    game.dispose();
    expect(() => validateProject({ ...level(), camera: { position: [0, 0, 0], target: [0, 0, 0] } })).toThrow();
  });

  it('uses camera-relative WASD and arrows, normalizes diagonal motion and bounds long frames', () => {
    const game = new Game({ ...level(), radius: 0.5 });
    game.camera.position.set(10, 5, 0);
    game.keys.add('w');
    game.keys.add('arrowright');
    game.step(1);
    const { position } = game.player!;
    expect(game.time).toBeCloseTo(0.1);
    expect(position.x).toBeCloseTo(-game.speed * 0.1 / Math.SQRT2);
    expect(position.z).toBeCloseTo(position.x);
    game.step(0.1);
    expect(Math.hypot(position.x, position.z)).toBeCloseTo(0.5);
    game.dispose();
  });

  it('blocks fast motion through a solid and ignores hidden obstacles', () => {
    const wall = makeNode('box', 'wall', { role: 'solid', position: [1.5, 0, 0] });
    const game = new Game({ ...level(wall), speed: 30 });
    game.camera.position.set(0, 5, 10);
    game.keys.add('d');
    game.step(0.1);
    expect(game.player!.position.x).toBeLessThan(1);
    game.objects.get('wall')!.visible = false;
    game.step(0.1);
    expect(game.player!.position.x).toBeGreaterThanOrEqual(3);
    game.dispose();
  });

  it('collects pickups crossed between frames without passing through solid walls', () => {
    const project = level(
      makeNode('box', 'near', { role: 'pickup', position: [1, 0, 0] }),
      makeNode('box', 'wall', { role: 'solid', position: [2.5, 0, 0] }),
      makeNode('box', 'far', { role: 'pickup', position: [3, 0, 0] }),
    );
    const game = new Game({ ...project, speed: 30 });
    game.camera.position.set(0, 5, 10);
    game.keys.add('d');
    game.step(0.1);
    expect(game.score).toBe(1);
    expect(game.objects.get('near')!.visible).toBe(false);
    expect(game.objects.get('far')!.visible).toBe(true);
    expect(game.player!.position.x).toBeGreaterThan(1.64);
    game.dispose();
  });

  it('jumps once until landing at the authored height', () => {
    const game = new Game(level());
    game.jump();
    game.step(0.1);
    const first = game.player!.position.y - 1;
    expect(first).toBeGreaterThan(0);
    game.jump();
    game.step(0.1);
    expect(game.player!.position.y - 1).toBeLessThan(2 * first);
    for (let i = 0; i < 10; i++) game.step(0.1);
    expect(game.player!.position.y).toBe(1);
    expect(game.won).toBe(false);
    game.dispose();
  });

  it('drops callbacks and motion from the old frame when a pickup restarts a small game',()=>{
    const pickup=(id:string)=>makeNode('sphere',id,{role:'pickup',position:[0,1,0]});
    const collected:string[]=[],update=vi.fn();
    const game=new Game(level(pickup('one'),pickup('two')),{
      collect(g,item){collected.push(item.id);if(item.id==='one')g.restart();},update,
    });
    game.restart();
    game.setKey('w',true);
    game.step(.1);
    expect(collected).toEqual(['one']);
    expect(game.player!.position.toArray()).toEqual([0,1,0]);
    expect(game.score).toBe(0);
    expect(game.time).toBe(0);
    expect(update).not.toHaveBeenCalled();
    game.dispose();
  });

  it('fires collect and win once per run and restores authored transforms on restart', () => {
    const project = level(
      makeNode('sphere', 'first', { role: 'pickup' }),
      makeNode('sphere', 'second', { role: 'pickup', position: [1.5, 0.5, 0] }),
      makeNode('sphere', 'hidden', { role: 'pickup', hidden: true }),
    );
    const events: string[] = [];
    const game = new Game(project, {
      start: () => events.push('start'),
      collect: (state, node) => events.push(node.id + state.score),
      win: () => events.push('win'),
    });
    game.camera.position.set(0, 5, 10);
    for (let run = 1; run <= 2; run++) {
      game.restart();
      expect(game.time).toBe(0);
      expect(game.speed).toBe(project.speed);
      expect(game.score).toBe(0);
      expect(game.keys.size).toBe(0);
      expect(game.player!.position.toArray()).toEqual([0, 1, 0]);
      expect(game.objects.get('second')!.visible).toBe(true);
      expect(game.objects.get('hidden')!.visible).toBe(false);
      game.keys.add('arrowright');
      for (let i = 0; i < 6; i++) game.step(0.1);
      expect(game.won).toBe(true);
      expect(game.objects.get('second')!.visible).toBe(false);
      expect(events.slice((run - 1) * 4)).toEqual(['start', 'first1', 'second2', 'win']);
      game.speed = 0;
    }
    game.dispose();
  });
});

describe('scene and canvas lifecycle', () => {
  afterEach(() => vi.unstubAllGlobals());

  function browser() {
    const canvas = Object.assign(new EventTarget(), { clientWidth: 640, clientHeight: 320 }) as HTMLCanvasElement;
    const renderer = { setSize: vi.fn(), render: vi.fn(), dispose: vi.fn() };
    vi.mocked(createRenderer).mockReturnValue(renderer as unknown as ReturnType<typeof createRenderer>);
    const disconnect = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal('ResizeObserver', class { observe = observe; disconnect = disconnect; });
    vi.stubGlobal('window', new EventTarget());
    const request = vi.fn((_callback: FrameRequestCallback) => request.mock.calls.length);
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', cancel);
    return { canvas, renderer, disconnect, observe, request, cancel };
  }

  const heavy=()=>level(...Array.from({length:32},(_,i)=>makeNode('box','wall'+i,{
    position:[i*3+3,0,0],body:{type:'static'}
  })));

  it('starts and restarts only after the entire physics world is ready',async()=>{
    vi.useFakeTimers();
    try {
      const {canvas,renderer,request}=browser();
      const progress:number[]=[],start=vi.fn((g:Game)=>expect(g.physics.spatialStats().bodies).toBe(33));
      const session=mountGame(canvas,heavy(),{start,physicsProgress:n=>progress.push(n)});
      const game=session.game;
      expect(game.preparingPhysics).toBe(true);
      expect(progress).toEqual([0]);
      vi.advanceTimersToNextTimer();
      expect(start).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
      game.setKey('w',true);
      game.step(.1);
      game.restart();
      expect(game.keys.size).toBe(0);
      expect(game.time).toBe(0);
      vi.runAllTimers();
      expect(await session.ready).toBe(true);
      expect(progress.at(-1)).toBe(1);
      expect(game.physicsPreparation!.slices).toBeGreaterThan(1);
      expect(start).toHaveBeenCalledOnce();
      expect(game.preparingPhysics).toBe(false);
      const tick=(time:number)=>request.mock.calls.at(-1)![0](time);
      tick(500);
      tick(517);
      expect(game.time).toBeCloseTo(.017);
      game.restart();
      game.restart();
      tick(535);
      expect(renderer.render).toHaveBeenCalledTimes(2);
      expect(game.preparingPhysics).toBe(true);
      vi.runAllTimers();
      tick(1000);
      expect(start).toHaveBeenCalledTimes(2);
      expect(game.time).toBe(0);
      expect(renderer.render).toHaveBeenCalledTimes(3);
      session.dispose();
    } finally {vi.useRealTimers();}
  });

  it('retains only keys still held when physics becomes ready',async()=>{
    vi.useFakeTimers();
    const {canvas}=browser();
    const session=mountGame(canvas,heavy());
    const {game}=session;
    try {
      game.setKey('a',true);
      window.dispatchEvent(new Event('blur'));
      game.setKey('s',true);
      game.setKey('s',false);
      game.setKey('w',true);
      expect(game.keys.size).toBe(0);
      vi.runAllTimers();
      expect(await session.ready).toBe(true);
      expect([...game.keys]).toEqual(['w']);
      game.setKey('w',false);
      game.setKey('d',true);
      canvas.dispatchEvent(new Event('softn:pause'));
      game.step(.016);
      expect(game.keys.size).toBe(0);
    } finally {session.dispose();vi.useRealTimers();}
  });

  it('cancels scheduled setup and reports startup failures to the launcher',async()=>{
    vi.useFakeTimers();
    try {
      const {canvas,request,renderer}=browser();
      const start=vi.fn(()=>{throw new Error('deferred script');});
      const cancelled=mountGame(canvas,heavy(),{start});
      vi.advanceTimersToNextTimer();
      cancelled.dispose();
      expect(await cancelled.ready).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      expect(start).not.toHaveBeenCalled();
      const failed=mountGame(canvas,heavy(),{start});
      vi.runAllTimers();
      await expect(failed.ready).rejects.toThrow('deferred script');
      expect(failed.game.disposed).toBe(true);
      expect(renderer.dispose).toHaveBeenCalledTimes(2);
      expect(request).not.toHaveBeenCalled();
    } finally {vi.useRealTimers();}
  });

  it('preserves immediate SDK setup and supports fixed scheduling in a mounted game',async()=>{
    const start=vi.fn();
    const manual=new Game(heavy(),{start});
    manual.restart();
    expect(manual.physics.spatialStats().bodies).toBe(33);
    expect(start).toHaveBeenCalledOnce();
    manual.dispose();
    const {canvas}=browser();
    const session=mountGame(canvas,{...heavy(),asyncPhysics:false,adaptiveBudget:false},{start});
    expect(start).toHaveBeenCalledTimes(2);
    expect(session.game.frameBudget).toBeUndefined();
    expect(await session.ready).toBe(true);
    session.dispose();
  });

  it('adapts the budget with a fixed resolution even before F3 is enabled',()=>{
    const {canvas,request}=browser();
    const session=mountGame(canvas,{...level(),renderScale:1});
    const tick=(time:number)=>request.mock.calls.at(-1)![0](time);
    for(const time of [0,40,80,120,160])tick(time);
    expect(session.game.frameBudget!.milliseconds).toBe(.35);
    expect(session.renderScale).toBe(1);
    const meter=vi.fn();
    session.game.hooks.frameTiming=meter;
    tick(200);
    expect(meter).toHaveBeenCalledWith(expect.objectContaining({budgetMs:.35,scale:1}));
    const {drawTiming,submit}=meter.mock.calls[0][0];
    expect(drawTiming).toMatchObject({cull:0,list:0,renderer:expect.any(Number)});
    expect(drawTiming.renderer).toBeLessThanOrEqual(submit);
    session.dispose();
  });

  function town() {
    const nodes = Array.from({length:9}, (_,i) => makeNode('box','house'+i,{
      position:[10*(i%3-1)+1,0,10*(Math.floor(i/3)-1)+1]
    }));
    return archiveScene({...level(...nodes), streaming:{cellSize:10,radius:1,focus:'player'}});
  }

  it.each([true,false])('waits for a scripted spawn before any world read (incremental %s)',async incremental=>{
    const {canvas}=browser();
    const {scene}=town();
    scene.streaming!.incremental=incremental;
    const read=vi.fn(async()=>[]);
    const session=mountGame(canvas,scene,{loadWorldCell:read,start:g=>{g.player!.position.x=120;}});
    try {
      await session.game.worldReady();
      expect(read).not.toHaveBeenCalled();
      expect(session.game.worldStats).toMatchObject({pending:0,loaded:0});
    } finally {session.dispose();}
  });

  it('presents complete nearby cells first and spreads a fully cached restart over frames', async () => {
    const {canvas, request, renderer} = browser();
    const {scene, assets} = town();
    const read = vi.fn(async (path:string)=>new Response(assets[path.slice(2)]));
    vi.stubGlobal('fetch',read);
    const {game,dispose}=mountGame(canvas,scene);
    const tick=()=>request.mock.calls.at(-1)![0](performance.now());
    const activate=async()=>{
      let previous=game.worldStats.loaded;
      for(let i=0;game.activating && i<50;i++) {
        await new Promise(done=>setTimeout(done,0));
        tick();
        const {loaded,pending,objects}=game.worldStats;
        expect(loaded+pending).toBe(9);
        expect(loaded-previous).toBeLessThanOrEqual(2);
        expect(objects).toBe(loaded);
        if(loaded)expect(game.objects.has('house4')).toBe(true);
        previous=loaded;
      }
      expect(game.worldStats).toMatchObject({loaded:9,pending:0});
      expect(game.activating).toBe(false);
    };
    try {
      expect(game.activating).toBe(true);
      expect(request).toHaveBeenCalledOnce();
      await activate();
      expect(renderer.render.mock.calls.length).toBeGreaterThan(1);
      game.player!.position.x=120;
      for(let i=0;i<30;i++)game.updateWorld();
      expect(game.worldStats.cachedObjects).toBe(9);
      const calls=read.mock.calls.length;
      game.restart();
      expect(game.activating).toBe(true);
      expect(game.worldStats.loaded).toBe(1);
      tick();
      expect(game.worldStats.loaded).toBe(2);
      await activate();
      expect(read).toHaveBeenCalledTimes(calls);
      expect(game.worldStats.cacheHits).toBe(9);
    } finally { dispose(); }
  });

  it('spends no activation work on a spawn replaced by the start hook',async()=>{
    const {canvas}=browser();
    const {scene,assets}=town();
    vi.stubGlobal('fetch',async (path:string)=>new Response(assets[path.slice(2)]));
    let relocate=false;
    const {game,dispose}=mountGame(canvas,scene,{start:g=>{
      if(relocate)g.player!.position.x=120;
    }});
    try {
      await game.worldReady();
      relocate=true;
      game.player!.position.x=120;
      for(let i=0;i<30;i++)game.updateWorld();
      expect(game.worldStats.cachedObjects).toBe(9);
      game.restart();
      expect(game.worldStats).toMatchObject({loaded:0,pending:0,cachedObjects:9,cacheHits:0});
    } finally {dispose();}
  });

  it('holds input and the first render until a cell arrives, then streams while debugging', async () => {
    const {canvas,request,renderer}=browser();
    const {scene,assets}=town();
    let release!:()=>void;
    const gate=new Promise<void>(done=>{release=done;});
    const logic=new LogicDebugger();
    const {game,dispose}=mountGame(canvas,scene,{debugger:logic,loadWorldCell:async path=>{
      await gate;
      return JSON.parse(assets[path]);
    }});
    const tick=async()=>{
      await new Promise(done=>setTimeout(done,0));
      request.mock.calls.at(-1)![0](performance.now());
    };
    game.setKey('a',true);
    await tick();
    expect(game.keys.has('a')).toBe(true);
    expect(game.time).toBe(0);
    expect(renderer.render).not.toHaveBeenCalled();
    logic.pause();
    release();
    for(let i=0;game.activating && i<30;i++)await tick();
    expect(game.worldStats.loaded).toBe(9);
    expect(renderer.render).toHaveBeenCalled();
    expect(game.time).toBe(0);
    dispose();
  });

  it('allows a complete opening view and cancels the first draw on disposal', async () => {
    const {canvas, request} = browser();
    const {scene,assets} = town();
    scene.streaming!.incremental=false;
    const {game,dispose}=mountGame(canvas,scene,{loadWorldCell:async path=>JSON.parse(assets[path])});
    expect(request).not.toHaveBeenCalled();
    expect(game.activating).toBe(false);
    await game.worldReady();
    expect(game.worldStats.loaded).toBe(9);
    expect(request).toHaveBeenCalledOnce();
    dispose();
    const session=mountGame(canvas,scene,{loadWorldCell:async path=>JSON.parse(assets[path])});
    session.dispose();
    await new Promise(done=>setTimeout(done,0));
    expect(request).toHaveBeenCalledOnce();
  });

  it('keeps explicit worldReady usable mid-activation and drains even when a manual clock is paused', async () => {
    const {canvas} = browser();
    const {scene,assets}=town();
    const {game,dispose}=mountGame(canvas,scene,{loadWorldCell:async path=>JSON.parse(assets[path])});
    expect(game.activating).toBe(true);
    await game.worldReady();
    expect(game.activating).toBe(false);
    expect(game.worldStats).toMatchObject({loaded:9,pending:0});
    dispose();
  });

  it('reuses objects on transform changes and disposes geometry and materials on replacement', () => {
    const project = level();
    const scene = new GameScene(project);
    const hero = scene.objects.get('hero') as Mesh;
    const geometry = vi.spyOn(hero.geometry, 'dispose');
    const material = vi.spyOn(hero.material as MeshStandardMaterial, 'dispose');
    scene.sync({ ...project, nodes: [{ ...project.nodes[0], position: [3, 2, 1], rotation: [0, 90, 0] }] });
    expect(scene.objects.get('hero')).toBe(hero);
    expect(hero.position.toArray()).toEqual([3, 2, 1]);
    expect(hero.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(geometry).not.toHaveBeenCalled();
    scene.sync({ ...project, nodes: [makeNode('cone', 'hero')] });
    expect(scene.objects.get('hero')).not.toBe(hero);
    expect(hero.parent).toBeNull();
    expect(geometry).toHaveBeenCalledOnce();
    expect(material).toHaveBeenCalledOnce();
    scene.dispose();
    expect(scene.objects.size).toBe(0);
  });

  it('keeps automatic portrait framing until a script moves the camera',()=>{
    const {canvas}=browser();
    const {game,dispose}=mountGame(canvas,level());
    const camera=game.camera;
    if(!('fov' in camera))throw Error('Expected perspective');
    const resize=(clientWidth:number)=>{
      Object.assign(canvas,{clientWidth});
      window.dispatchEvent(new Event('resize'));
    };
    const distance=camera.position.length();
    resize(160);
    expect(camera.position.length()).toBeGreaterThan(distance);
    camera.position.set(5,6,7);
    camera.lookAt(4,3,2);
    const q=camera.quaternion.clone();
    resize(640);
    expect(camera.position.toArray()).toEqual([5,6,7]);
    expect(camera.quaternion.equals(q)).toBe(true);
    camera.fov=65;
    camera.zoom=2;
    resize(0);
    expect(camera.aspect).toBe(2);
    resize(320);
    expect(camera).toMatchObject({aspect:1,fov:65,zoom:2});
    dispose();
  });

  it('preserves an off-centre orthographic view and scripted pose during resize',()=>{
    const {canvas}=browser();
    const {game,dispose}=mountGame(canvas,{...level(),camera:{position:[0,2,3],target:[0,0,0],orthoHeight:4}});
    const camera=game.camera;
    expect(camera).toMatchObject({left:-4,right:4});
    Object.assign(camera,{left:-2,right:10,top:4,bottom:-2,zoom:1.5});
    camera.position.set(7,8,9);
    Object.assign(canvas,{clientWidth:320});
    window.dispatchEvent(new Event('resize'));
    expect(camera).toMatchObject({aspect:1,left:1,right:7,top:4,bottom:-2,zoom:1.5});
    expect(camera.position.toArray()).toEqual([7,8,9]);
    dispose();
  });

  it('keeps suspension and restart gaps out of gameplay and frame measurements',()=>{
    vi.stubGlobal('document',new EventTarget());
    const {canvas,request}=browser();
    const intervals:number[]=[],steps:number[]=[];
    const {game,dispose}=mountGame(canvas,level(),{
      frameTiming:f=>intervals.push(f.interval),update:(_,dt)=>steps.push(dt),
    });
    const tick=(now:number)=>request.mock.calls.at(-1)![0](now);
    tick(0);
    tick(16);
    game.setKey('d',true);
    canvas.dispatchEvent(new Event('softn:pause'));
    tick(5000);
    expect(game.keys.size).toBe(0);
    tick(5020);
    document.dispatchEvent(new Event('visibilitychange'));
    tick(9000);
    expect(game.time).toBeCloseTo(.036);
    game.restart();
    tick(9400);
    expect(game.time).toBe(0);
    tick(9410);
    expect(steps).toEqual([0,.016,0,.020,0,0,.010]);
    expect(intervals).toEqual([16,20,10]);
    dispose();
    const clear=vi.spyOn(game,'clearInput');
    canvas.dispatchEvent(new Event('softn:pause'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(clear).not.toHaveBeenCalled();
  });

  it('binds the keyboard and resize events, clears held keys on blur and releases the frame loop', () => {
    const { canvas, renderer, disconnect, observe, request, cancel } = browser();
    const key = (type: string, key: string, options = {}) =>
      window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { key }, options));
    const { game, dispose } = mountGame(canvas, level());
    expect(observe).toHaveBeenCalledWith(canvas);
    expect(game.camera.aspect).toBe(2);
    Object.assign(canvas, { clientWidth: 320 });
    window.dispatchEvent(new Event('resize'));
    expect(game.camera.aspect).toBe(1);
    key('keydown', 's', { ctrlKey: true });
    key('keydown', 'd', { targetEditable: true });
    expect(game.keys.size).toBe(0);
    key('keydown', 'D');
    expect(game.keys.has('d')).toBe(true);
    key('keyup', 'd');
    expect(game.keys.has('d')).toBe(false);
    expect(key('keydown', 'ArrowUp')).toBe(false);
    request.mock.calls[0][0](0);
    request.mock.calls[1][0](50);
    expect(game.time).toBeCloseTo(0.05);
    expect(game.player!.position.z).toBeLessThan(0);
    window.dispatchEvent(new Event('blur'));
    expect(game.keys.size).toBe(0);
    key('keydown', 'R');
    expect(game.time).toBe(0);
    dispose();
    expect(cancel).toHaveBeenCalledWith(3);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(renderer.dispose).toHaveBeenCalledOnce();
    expect(game.objects.size).toBe(0);
    key('keydown', 'a');
    window.dispatchEvent(new Event('resize'));
    expect(game.keys.has('a')).toBe(false);
    expect(renderer.setSize).toHaveBeenCalledTimes(2);
  });

  it('reports the live effect quality when a script changes it without resizing',()=>{
    const {canvas,request}=browser();
    const frames:string[]=[];
    const session=mountGame(canvas,level(),{frameTiming:t=>frames.push(t.quality)});
    request.mock.calls[0][0](0);
    request.mock.calls[1][0](17);
    session.game.setPlayQuality('performance');
    request.mock.calls[2][0](34);
    session.game.setPlayQuality('full');
    request.mock.calls[3][0](51);
    expect(frames).toEqual(['full','performance','full']);
    session.dispose();
  });

  it.each([100,2660])('keeps scripted cameras and reflection planes when %i ms frames trigger scaling',interval=>{
    const {canvas,renderer,request}=browser();
    const frames:string[]=[];
    const session=mountGame(canvas,{...level(),reflectionPlanes:3},{frameTiming:t=>frames.push(t.quality)});
    const surface=(session.game.objects.get('hero') as Mesh).material as MeshStandardMaterial;
    const initial=surface.version;
    session.game.camera.position.set(2,3,4);
    for(let i=0;i<8;i++)request.mock.calls[i][0](i*interval);
    expect(session.game.scene.userData.softnReflectionPlanes).toBe(3);
    expect(session.renderScale).toBe(.5);
    expect(surface.version).toBe(initial);
    expect(renderer.setSize).toHaveBeenLastCalledWith(320,160,false);
    expect(session.game.camera.position.toArray()).toEqual([2,3,4]);
    expect(frames[0]).toBe('full');
    expect(frames.at(-1)).toBe('performance');
    session.dispose();
  });

  it('does not take the long frames of a loading script for a slow computer',()=>{
    const {canvas,request}=browser();
    let game:Game|undefined;
    const session=mountGame(canvas,level(),{start:g=>{game=g;g.loading=true;}});
    let now=0;
    const next=(count:number,ms:number)=>{for(let i=0;i<count;i++)request.mock.calls.at(-1)![0](now+=ms);};
    next(20,130);
    expect(session.renderScale).toBe(1);
    game!.loading=false;
    next(3,130);
    expect(session.renderScale).toBe(1);
    // The game is on, and it is slow.
    next(6,130);
    expect(session.renderScale).toBe(.5);
    session.game.restart();
    expect(session.game.loading).toBe(true);
    session.dispose();
  });

  it('keeps the reduced quality when a script reads the scene in again',()=>{
    const {canvas,renderer,request}=browser();
    const frames:string[]=[];
    const session=mountGame(canvas,level(),{frameTiming:t=>frames.push(t.quality)}),{game}=session;
    const next=()=>request.mock.calls.at(-1)![0](request.mock.calls.length*100);
    for(let i=0;i<8;i++)next();
    expect(session.renderScale).toBe(.5);
    expect(game.scene.userData.softnFast).toBe(true);
    const sizes=renderer.setSize.mock.calls.length;
    game.sync({...game.project,background:'#102030'});
    next();
    expect(frames.at(-1)).toBe('performance');
    expect(game.sun.shadow.mapSize.x).toBe(512);
    expect(game.scene.userData.softnFast).toBe(true);
    expect(renderer.setSize).toHaveBeenCalledTimes(sizes);
    session.dispose();
  });

  it('can unmount inside a game hook without rendering or scheduling another frame', () => {
    const { canvas, renderer, request } = browser();
    const session = mountGame(canvas, level(), { update: () => session.dispose() });
    request.mock.calls[0][0](0);
    session.dispose();
    expect(renderer.render).not.toHaveBeenCalled();
    expect(renderer.dispose).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
  });

  it('releases GPU resources if a start hook fails', () => {
    const { canvas, renderer, request } = browser();
    const start = () => { throw new Error('Script error'); };
    expect(() => mountGame(canvas, level(), { start })).toThrow('Script error');
    expect(renderer.dispose).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();
  });
});
