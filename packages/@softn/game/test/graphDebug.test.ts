import { describe, expect, it } from 'vitest';
import { LogicDebugger, type GameGraph } from '../src/graph';
import { Game } from '../src/game';
import type { GameHud } from '../src/hud';
import { createProject, makeNode } from '../src/project';

const pos = { x:0,y:0 };
const graph: GameGraph = { nodes:[
  { ...pos, id:'init',kind:'start',next:'speed' },
  { ...pos, id:'speed',kind:'speed',value:11 },
  { ...pos, id:'frame',kind:'update',next:'test' },
  { ...pos, id:'test',kind:'held',key:'d',next:'right',otherwise:'left' },
  { ...pos, id:'right',kind:'move',axis:'x',target:'hero',value:6 },
  { ...pos, id:'left',kind:'move',axis:'x',target:'hero',value:-6 },
  { ...pos, id:'also',kind:'update',next:'show' },
  { ...pos, id:'show',kind:'visibility',target:'hero',mode:'toggle' },
] };

function setup() {
  const debug = new LogicDebugger(['speed','test']);
  const game = new Game({ ...createProject(), nodes:[makeNode('box','hero')], graph }, { debugger:debug });
  game.restart();
  return { debug, game, state:() => debug.snapshot(game), hero:game.objects.get('hero')! };
}

describe('logic execution debugger', () => {
  it('addresses independent players with the same clip name by layer ID', () => {
    const clip = { name:'Loop', duration:2, tracks:[] };
    const debug = new LogicDebugger();
    const game = new Game({
      ...createProject(), nodes:[makeNode('box','hero')],
      motion:{ playing:true, clips:[clip] },
      motionLayers:[{ id:'arm',name:'Arm',graph:{ playing:false,clips:[clip] } }],
      graph:{ nodes:[
        { ...pos,id:'start',kind:'start',next:'play' },
        { ...pos,id:'play',kind:'motion',layer:'arm',action:'play',clip:'Loop' },
        { ...pos,id:'key',kind:'key',key:'e',next:'stop' },
        { ...pos,id:'stop',kind:'motion',layer:'arm',action:'stop' },
      ] },
    }, { debugger:debug });
    try {
      game.restart();
      game.step(.1);
      expect(game.motionState('arm')?.time).toBe(.1);
      game.keys.add('e');
      game.step(.1);
      expect(game.motionState('arm')).toMatchObject({ playing:false,time:0 });
      expect(game.motionState()).toMatchObject({ playing:true,time:.2 });
      expect(debug.snapshot(game).history[0].pins).toMatchObject({ Layer:'Arm',Current:'Loop',Playing:false });
    } finally { game.dispose(); }
  });

  it('controls an editable scene clip and inspects playback on either side of a breakpoint', () => {
    const debug = new LogicDebugger(['pause']);
    const game = new Game({
      ...createProject(), nodes:[makeNode('box','hero')],
      motion:{ playing:false, clips:[{ name:'Lift',duration:1,tracks:[
        { node:'hero',keys:[{ time:0,position:[0,0,0] },{ time:1,position:[0,1,0] }] },
      ] }] },
      graph:{ nodes:[
        { ...pos,id:'start',kind:'start',next:'play' },
        { ...pos,id:'play',kind:'motion',action:'play',clip:'Lift',fade:.1 },
        { ...pos,id:'key',kind:'key',key:'e',next:'pause' },
        { ...pos,id:'pause',kind:'motion',action:'pause' },
        { ...pos,id:'again',kind:'key',key:'x',next:'resume' },
        { ...pos,id:'resume',kind:'motion',action:'resume' },
      ] },
    }, { debugger:debug });
    try {
      game.restart();
      game.keys.add('e');
      game.step(.1);
      expect(debug.snapshot(game).pending?.pins).toMatchObject({ Playing:true,Current:'Lift',Seconds:.1 });
      debug.step(game);
      expect(debug.snapshot(game).history[0].pins.Playing).toBe(false);
      debug.resume();
      game.step(.1);
      expect(game.motionState()?.time).toBe(.1);
      game.keys.add('x');
      game.step(.1);
      game.step(.1);
      expect(game.objects.get('hero')!.position.y).toBeCloseTo(.2);
    } finally { game.dispose(); }
  });

  it('stops before actions, steps a single path and preserves queued events with their original delta', () => {
    const { debug,game,state,hero } = setup();
    try {
      expect(state()).toMatchObject({ paused:true,count:1,pending:{ id:'speed',pins:{Value:11} } });
      game.step(.1);
      expect(game.time).toBe(0);
      debug.step(game);
      expect(state()).toMatchObject({ paused:true,count:2,speed:11,pending:undefined });
      debug.resume();
      game.step(.025);
      expect(state()).toMatchObject({ paused:true,count:3,pending:{ id:'test',pins:{Held:false} } });
      game.step(.1);
      expect(game.time).toBe(.025);
      debug.step(game);
      expect(state().history[0]).toMatchObject({ id:'test',branch:false,next:'left' });
      expect(state().pending?.pins).toMatchObject({ Position:0,Value:-6 });
      debug.step(game);
      expect(state().pending?.id).toBe('also');
      expect(hero.position.x).toBeCloseTo(-.15);
      expect(hero.visible).toBe(true);
      debug.resume();
      expect(hero.visible).toBe(false);
      expect(state()).toMatchObject({ paused:false,count:7 });
    } finally { game.dispose(); }
  });

  it('plays On win and On lose in the same order as without it, and stops at a breakpoint inside', () => {
    const result = (kind: 'win' | 'lose') => ({ nodes: [
      { ...pos, id: 'use', kind: 'button', button: 'go', next: 'end' }, { ...pos, id: 'end', kind: 'end', result: kind, next: 'after' },
      { ...pos, id: 'after', kind: 'message', text: 'after' },
      { ...pos, id: 'on', kind, next: 'one' }, { ...pos, id: 'one', kind: 'message', text: 'one', next: 'two' },
      { ...pos, id: 'two', kind: 'message', text: 'two' },
      { ...pos, id: 'also', kind, next: 'three' }, { ...pos, id: 'three', kind: 'message', text: 'three' },
    ] } as GameGraph);
    const play = (kind: 'win' | 'lose', debug?: LogicDebugger) => {
      const said: string[] = [];
      const hud = { items: [{ kind: 'button', id: 'go', at: 'bottom', text: 'Go' }] } as GameHud;
      const game = new Game({ ...createProject(), nodes: [makeNode('box', 'hero')], graph: result(kind), hud },
        { debugger: debug, message: (_, text) => { said.push(text); } });
      game.restart();
      game.press('go');
      return { game, said };
    };
    for (const kind of ['win', 'lose'] as const) {
      const order = ['one', 'two', 'three', 'after'];
      for (const debug of [undefined, new LogicDebugger()]) {
        const { game, said } = play(kind, debug);
        expect([said, game.outcome]).toEqual([order, kind]);
        if (debug) expect(debug.snapshot(game)).toMatchObject({ paused: false, pending: undefined, count: 8 });
        game.dispose();
      }
      const debug = new LogicDebugger(['two']);
      const { game, said } = play(kind, debug);
      expect([said, debug.snapshot(game).pending?.id]).toEqual([['one'], 'two']);
      debug.step(game);
      expect([said, debug.snapshot(game).pending?.id]).toEqual([['one', 'two'], 'also']);
      debug.resume();
      expect(said).toEqual(order);
      game.dispose();
    }
  });

  it('does not announce a win before the rules of the last pickup have run', () => {
    const heard: string[] = [];
    const debug = new LogicDebugger(['end']);
    const game = new Game({ ...createProject(), nodes: [makeNode('box', 'hero', { role: 'player' }), makeNode('coin', 'coin', { role: 'pickup' })], graph: { nodes: [
      { ...pos, id: 'got', kind: 'collect', next: 'end' }, { ...pos, id: 'end', kind: 'end', result: 'lose' },
    ] } }, { debugger: debug, win: () => { heard.push('win'); }, lose: () => { heard.push('lose'); } });
    game.restart();
    game.step(1 / 60);
    expect([heard, debug.snapshot(game).pending?.id]).toEqual([[], 'end']);
    debug.resume();
    game.step(1 / 60);
    expect([heard, game.outcome, game.won]).toEqual([['lose'], 'lose', false]);
    game.dispose();
  });

  it('advances one fixed frame while idle and keeps a bounded independent trace across breakpoint changes', () => {
    const { debug,game,state,hero } = setup();
    try {
      debug.resume();
      debug.pause();
      game.keys.add('d');
      debug.step(game);
      expect(state()).toMatchObject({ time:1/60,count:3,paused:true,pending:{id:'test',pins:{Held:true}} });
      debug.resume();
      expect(hero.position.x).toBeCloseTo(.1);
      debug.breakpoints.delete('test');
      for (let i = 0; i < 100; i++) game.step(.05);
      expect(state().history).toHaveLength(24);
      expect(state().history[0].id).toBe('show');
      state().history[0].pins.Visible = 'tampered';
      expect(state().history[0].pins.Visible).toBe(hero.visible);
      game.restart();
      expect(state()).toMatchObject({ time:0,count:1,paused:true,pending:{id:'speed'} });
      expect(state().history).toHaveLength(1);
    } finally { game.dispose(); }
  });
});
