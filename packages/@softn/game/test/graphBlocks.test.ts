import { describe, expect, it, vi } from 'vitest';
import { LogicDebugger, maxGraphWaits, validateGraph, type GraphNode } from '../src/graph';
import { Game, type GameHooks } from '../src/game';
import { createProject, makeNode, validateProject, type GameProject } from '../src/project';
import { createGameSession, replayGame } from '../src/session';

type Block = GraphNode extends infer N ? N extends GraphNode ? Omit<N, 'x' | 'y'> : never : never;
const place = (nodes: Block[]) => ({ nodes: nodes.map(n => ({ x: 0, y: 0, ...n }) as GraphNode) });
const player = makeNode('fox', 'hero', { role: 'player' });
const gate = makeNode('gate', 'gate', { position: [0, 0, -5] });

function scene(nodes: Block[], fields: Partial<GameProject> = {}): GameProject {
  return { ...createProject('Blocks'), radius: 100, nodes: [player, gate], graph: place(nodes),
    camera: { position: [0, 5, 10], target: [0, 0, 0] }, ...fields };
}
function play(project: GameProject, hooks: GameHooks = {}) {
  const said: string[] = [];
  const game = new Game(project, { message: (_, text) => { said.push(text); }, ...hooks }, undefined, false, true);
  game.restart();
  const wait = (seconds: number, rate = 60) => { for (let i = 0; i < Math.round(seconds * rate); i++) game.step(1 / rate); };
  return { game, said, wait };
}

describe('logic blocks that can finish a game', () => {
  it('plays a whole game: enter the gate, wait a second, say something, win', () => {
    const win = vi.fn();
    const { game, said, wait } = play(scene([
      { id: 'enter', kind: 'enter', target: 'gate', radius: 1.5, next: 'wait' },
      { id: 'wait', kind: 'wait', seconds: 1, next: 'say' },
      { id: 'say', kind: 'message', text: 'The gate opens', next: 'end' },
      { id: 'end', kind: 'end', result: 'win' },
      { id: 'won', kind: 'win', next: 'cheer' },
      { id: 'cheer', kind: 'message', text: 'Home at last' },
    ]), { win });
    wait(0.5);
    expect(said).toEqual([]);
    game.setKey('w', true);
    // Close enough after 3.5 units, at one second.
    for (let i = 0; i < 120 && game.player!.position.distanceTo(game.objects.get('gate')!.position) > 1.5; i++) game.step(1 / 60);
    wait(0.9);
    expect(said).toEqual([]);
    expect(game.terminal).toBe(false);
    wait(0.2);
    expect(said).toEqual(['The gate opens', 'Home at last']);
    expect([game.won, game.outcome, game.terminal]).toEqual([true, 'win', true]);
    expect(win).toHaveBeenCalledOnce();
    // The player has let go of the controls, the world has not stopped.
    game.setKey('d', true);
    const at = game.player!.position.clone(), time = game.time;
    wait(0.5);
    expect([game.player!.position.x, game.player!.position.z]).toEqual([at.x, at.z]);
    expect(game.time).toBeGreaterThan(time);
    game.restart();
    expect([game.won, game.outcome, game.terminal]).toEqual([false, undefined, false]);
    game.dispose();
  });

  it('counts, compares and loses once, then starts again', () => {
    const lose = vi.fn();
    const { game, said, wait } = play(scene([
      { id: 'begin', kind: 'start', next: 'lives' },
      { id: 'lives', kind: 'set', name: 'lives', mode: 'set', value: 2 },
      { id: 'tick', kind: 'timer', seconds: 0.5, repeat: true, next: 'hurt' },
      { id: 'hurt', kind: 'set', name: 'lives', mode: 'add', value: -1, next: 'any' },
      { id: 'any', kind: 'number', name: 'lives', compare: '>', value: 0, next: 'ouch', otherwise: 'over' },
      { id: 'ouch', kind: 'message', text: 'Ouch' },
      { id: 'over', kind: 'end', result: 'lose' },
      { id: 'lost', kind: 'lose', next: 'rest' },
      { id: 'rest', kind: 'wait', seconds: 0.25, next: 'again' },
      { id: 'again', kind: 'restart' },
    ]), { lose });
    const first = game.runId;
    expect(game.setNumber('best', 5)).toBe(true);
    expect(game.numbers.get('lives')).toBe(2);
    wait(0.6);
    expect(said).toEqual(['Ouch']);
    wait(0.5);
    expect([game.outcome, game.won, game.terminal, game.numbers.get('lives')]).toEqual(['lose', false, true, 0]);
    expect(game.finish('win')).toBe(false);
    expect(lose).toHaveBeenCalledOnce();
    wait(0.25);
    expect(game.runId).toBe(first + 1);
    expect([game.outcome, game.numbers.get('lives'), game.numbers.has('best')]).toEqual([undefined, 2, false]);
    game.dispose();
  });

  it('lets a rule decide how the last pickup ends the game, once', () => {
    const coins = ['one', 'two'].map((id, i) => makeNode('coin', id, { role: 'pickup', position: [i * 2, 0, 0] }));
    const end = (result: 'win' | 'lose', hooks: GameHooks = {}, graph = true) => {
      const heard: string[] = [];
      const { game, wait } = play(scene([
        ...(graph ? [
          { id: 'coin', kind: 'collect', next: 'all' }, { id: 'all', kind: 'score', value: 2, next: 'end' }, { id: 'end', kind: 'end', result },
        ] as Block[] : []),
        { id: 'won', kind: 'win', next: 'yes' }, { id: 'yes', kind: 'message', text: 'On win' },
        { id: 'lost', kind: 'lose', next: 'no' }, { id: 'no', kind: 'message', text: 'On lose' },
      ], { nodes: [player, ...coins] }), {
        win: () => heard.push('win'), lose: () => heard.push('lose'), message: (_, text) => heard.push(text), ...hooks,
      });
      wait(0.1);
      expect([game.score, game.terminal]).toEqual([1, false]);
      game.player!.position.x = 2;
      wait(0.5);
      const result_ = { heard, won: game.won, outcome: game.outcome, over: game.terminal, late: game.finish('win') };
      game.dispose();
      return result_;
    };
    const lost = { heard: ['lose', 'On lose'], won: false, outcome: 'lose', over: true, late: false };
    const won = { heard: ['win', 'On win'], won: true, outcome: 'win', over: true, late: false };
    expect(end('lose')).toEqual(lost);
    expect(end('win')).toEqual(won);
    const collect = (result: 'win' | 'lose'): GameHooks => ({ collect: game => { if (game.score === 2) game.finish(result); } });
    expect(end('lose', collect('lose'), false)).toEqual(lost);
    expect(end('win', collect('win'), false)).toEqual(won);
    // Without a rule, the last pickup wins as it always has.
    expect(end('win', {}, false)).toEqual({ ...won, outcome: undefined });
  });

  it('keeps a win when a rule loses later, and counts no pickup after a loss', () => {
    const coins = [makeNode('coin', 'near', { role: 'pickup' }), makeNode('coin', 'far', { role: 'pickup', position: [3, 0, 0] })];
    const lose = vi.fn();
    const { game, wait } = play(scene([], { nodes: [player, ...coins] }), { lose });
    wait(0.1);
    game.player!.position.x = 3;
    wait(0.1);
    expect([game.won, game.finish('lose'), game.won, game.outcome]).toEqual([true, false, true, undefined]);
    game.restart();
    wait(0.1);
    expect(game.finish('lose')).toBe(true);
    game.player!.position.x = 3;
    wait(0.1);
    expect([game.score, game.won, game.outcome, game.objects.get('far')!.visible]).toEqual([1, false, 'lose', true]);
    expect(lose).toHaveBeenCalledOnce();
    game.dispose();
  });

  it('notices each fall below a height once, with and without physics', () => {
    const floor = makeNode('box', 'floor', { position: [0, -0.5, 0], scale: [4, 1, 4], body: { type: 'static' } });
    const rules: Block[] = [
      { id: 'fell', kind: 'fall', below: -2, next: 'say' }, { id: 'say', kind: 'message', text: 'fell' },
    ];
    const { game, said, wait } = play(scene(rules));
    const to = (y: number) => { game.player!.position.y = y; game.hooks.update = g => { g.player!.position.y = y; }; wait(0.1); };
    for (const y of [-2, -2.5, -9, 1, -3]) to(y);
    expect(said).toEqual(['fell', 'fell']);
    game.restart();
    to(-3);
    expect(said).toHaveLength(3);
    game.dispose();

    const off = play(scene([
      ...rules, { id: 'also', kind: 'fall', below: -2, next: 'end' }, { id: 'end', kind: 'end', result: 'lose' },
    ], { physics: { floor: null }, nodes: [{ ...player, position: [0, 0.1, 0], body: { type: 'dynamic', shape: 'capsule' } }, floor] }));
    while (off.game.preparingPhysics) off.game.preparePhysics();
    off.wait(0.5);
    expect(off.said).toEqual([]);
    off.game.setKey('w', true);
    off.wait(3);
    expect([off.said, off.game.outcome]).toEqual([['fell'], 'lose']);
    off.game.dispose();
  });

  it('compares numbers in every way, with a missing number as zero', () => {
    const outcome = (compare: string, value: number, start?: number) => {
      const { game, said, wait } = play(scene([
        { id: 'tick', kind: 'timer', seconds: 0.1, next: 'if' },
        { id: 'if', kind: 'number', name: 'n', compare: compare as '=', value, next: 'yes', otherwise: 'no' },
        { id: 'yes', kind: 'message', text: 'yes' }, { id: 'no', kind: 'message', text: 'no' },
      ]));
      if (start !== undefined) game.setNumber('n', start);
      wait(0.2);
      game.dispose();
      return said[0];
    };
    expect(['=', '<', '>', '<=', '>='].map(c => outcome(c, 0))).toEqual(['yes', 'no', 'no', 'yes', 'yes']);
    expect(['=', '<', '>', '<=', '>='].map(c => outcome(c, 3, 2))).toEqual(['no', 'yes', 'no', 'yes', 'no']);
    expect(outcome('=', 0.3, 0.1 + 0.2)).toBe('yes');
  });

  it('gives the same result at 30 and 120 steps a second', () => {
    const runs = [30, 120].map(rate => {
      const heard: [string, number][] = [];
      const { game, wait } = play(scene([
        { id: 'tick', kind: 'timer', seconds: 0.5, repeat: true, next: 'more' },
        { id: 'more', kind: 'set', name: 'n', mode: 'add', value: 1, next: 'luck' },
        { id: 'luck', kind: 'chance', percent: 50, next: 'hold', otherwise: 'bad' },
        { id: 'hold', kind: 'wait', seconds: 0.2, next: 'good' },
        { id: 'good', kind: 'message', text: 'good' }, { id: 'bad', kind: 'message', text: 'bad' },
        { id: 'odd', kind: 'timer', seconds: 0.35, repeat: true, next: 'odds' }, { id: 'odds', kind: 'set', name: 'odds', mode: 'add', value: 1 },
        { id: 'in', kind: 'enter', target: 'gate', radius: 2, next: 'there' }, { id: 'there', kind: 'message', text: 'there' },
      ]), { message: (g, text) => heard.push([text, Math.round(g.time * 10)]) });
      game.setKey('w', true);
      wait(6, rate);
      game.dispose();
      return { heard, n: game.numbers.get('n'), odds: game.numbers.get('odds') };
    });
    expect(runs[0]).toMatchObject({ n: 12, odds: 17 });
    expect(runs[0].heard.length).toBeGreaterThan(10);
    expect(runs[1]).toEqual(runs[0]);
  });

  it('notices each arrival at a place, also a hidden one, and skips a removed one', () => {
    const { game, said, wait } = play(scene([
      { id: 'in', kind: 'enter', target: 'zone', radius: 1, next: 'here' }, { id: 'here', kind: 'message', text: 'here' },
      { id: 'lost', kind: 'enter', target: 'missing', radius: 100, next: 'no' }, { id: 'no', kind: 'message', text: 'no' },
    ], { nodes: [player, makeNode('box', 'zone', { position: [3, 0, 0], hidden: true })] }));
    const to = (x: number) => { game.player!.position.x = x; wait(0.1); };
    for (const x of [0, 2.5, 3.2, 0, 3]) to(x);
    expect(said).toEqual(['here', 'here']);
    // Still inside when the game starts again, the player arrives anew.
    game.hooks.start = g => { g.player!.position.x = 3; };
    game.restart();
    wait(0.1);
    expect(said).toEqual(['here', 'here', 'here']);
    game.dispose();
  });

  it('answers the use of one object', () => {
    const npc = makeNode('lantern', 'npc', { position: [1, 0, 0], interaction: { radius: 3, objective: 'met', message: 'Hello' } });
    const { game, said } = play(scene([
      { id: 'use', kind: 'interact', target: 'npc', next: 'hi' }, { id: 'hi', kind: 'message', text: 'hi' },
      { id: 'other', kind: 'interact', target: 'gate', next: 'no' }, { id: 'no', kind: 'message', text: 'no' },
    ], { nodes: [player, gate, npc] }));
    expect(game.interact()).toBe(true);
    expect(said).toEqual(['hi']);
    expect(game.interact()).toBe(false);
    game.dispose();
  });

  it('answers again when the object may be used again', () => {
    const lever = makeNode('box', 'lever', { interaction: { radius: 3, objective: 'pulled', message: 'Click', again: true } });
    const heard = vi.fn();
    const { game } = play(scene([
      { id: 'use', kind: 'interact', target: 'lever', next: 'count' }, { id: 'count', kind: 'set', name: 'pulls', mode: 'add', value: 1 },
    ], { nodes: [player, lever] }), { interact: heard });
    expect([1, 2, 3].map(() => game.interact())).toEqual([true, true, true]);
    expect([game.numbers.get('pulls'), [...game.objectives], heard.mock.calls.length]).toEqual([3, ['pulled'], 3]);
    game.player!.position.x = 9;
    expect(game.interact()).toBe(false);
    game.dispose();
    expect(() => validateProject(scene([], { nodes: [player, { ...lever, interaction: { ...lever.interaction!, again: 1 as never } }] }))).toThrow(/interaction/i);
  });

  it('never keeps a frame busy with waits, restarts or many timers', () => {
    const { game, said, wait } = play(scene([
      { id: 'every', kind: 'update', next: 'hold' }, { id: 'hold', kind: 'wait', seconds: 1, next: 'say' },
      { id: 'say', kind: 'message', text: 'late' },
    ]));
    wait(1.5);
    // Sixteen may wait. The others are dropped until one has gone on.
    expect(said.length).toBe(maxGraphWaits);
    game.restart();
    wait(1.5);
    expect(said.length).toBe(maxGraphWaits * 2);
    game.dispose();
    const loop = play(scene([{ id: 'begin', kind: 'start', next: 'again' }, { id: 'again', kind: 'restart' }]));
    const before = loop.game.runId;
    loop.game.step(1 / 60);
    expect(loop.game.runId).toBe(before + 1);
    expect(loop.game.disposed).toBe(false);
    loop.game.dispose();
  });

  it('plays sounds and particles through the game, and says nothing about a missing clip', () => {
    const heard: unknown[] = [];
    const { game } = play(scene([
      { id: 'begin', kind: 'start', next: 'ding' }, { id: 'ding', kind: 'sound', clip: 'ding', volume: 0.4, next: 'gone' },
      { id: 'gone', kind: 'sound', clip: 'gone', next: 'puff' }, { id: 'puff', kind: 'particles', target: 'gate', mode: 'burst' },
    ], { sounds: { ding: 'data:audio/wav;base64,UklGRg==' } }), { sound: (_, clip, volume) => { heard.push(clip, volume); } });
    expect(heard).toEqual(['ding', 0.4]);
    game.dispose();
  });

  it('takes the numbers to the next level and back', async () => {
    const open = vi.fn();
    const travel = (state?: never) => {
      const { game, wait } = play(scene([
        { id: 'begin', kind: 'start', next: 'coin' }, { id: 'coin', kind: 'set', name: 'coins', mode: 'add', value: 3 },
        { id: 'go', kind: 'timer', seconds: 0.2, next: 'ridge' }, { id: 'ridge', kind: 'travel', level: 'ridge' },
      ]), { session: { id: 'home', levels: [{ id: 'ridge', name: 'Ridge' }], open, state } });
      wait(0.3);
      return game;
    };
    travel().dispose();
    await Promise.resolve();
    expect(open).toHaveBeenLastCalledWith('ridge', expect.objectContaining({ stats: { coins: 3 } }));
    const back = travel({ playerId: 'hero', totalScore: 0, stats: { coins: 3 }, from: 'ridge' } as never);
    expect(back.numbers.get('coins')).toBe(6);
    back.restart();
    expect(back.numbers.get('coins')).toBe(6);
    back.dispose();
  });

  it('ends a simulated run, and the numbers do not change what an old game reports', async () => {
    const run = async (graph?: Block[]) => {
      const session = createGameSession({ ...scene(graph ?? []), graph: graph && place(graph) }, {}, { mode: 'headless', clock: 'manual' });
      await session.ready;
      const { ticksApplied, state } = await session.advance(120, []);
      session.dispose();
      return { ticksApplied, terminal: state.terminal, keys: Object.keys(state).sort() };
    };
    const plain = await run();
    expect(plain).toMatchObject({ ticksApplied: 120, terminal: false });
    const ended = await run([{ id: 'tick', kind: 'timer', seconds: 1, next: 'end' }, { id: 'end', kind: 'end', result: 'lose' }]);
    expect(ended).toEqual({ ticksApplied: 60, terminal: true, keys: plain.keys });
  });

  it('replays a restart that a rule asks for, at the end of a command or inside it', async () => {
    const project = scene([
      { id: 'tick', kind: 'timer', seconds: 1, next: 'again' }, { id: 'again', kind: 'restart' },
      { id: 'use', kind: 'interact', target: 'lever', next: 'reset' }, { id: 'reset', kind: 'restart' },
    ], { nodes: [player, makeNode('box', 'lever', { interaction: { radius: 30, objective: 'pulled', message: 'Click' } })] });
    const options = { mode: 'headless', clock: 'manual', seed: 42 } as const;
    for (const plan of [[60, 30], [90, 30], [10, 0, 20, 30], [59, 1, 5]]) {
      const session = createGameSession(project, {}, options);
      await session.ready;
      const applied: number[] = [];
      for (const ticks of plan) {
        if (ticks) applied.push((await session.advance(ticks, ['forward'])).ticksApplied);
        else expect((await session.perform('game.interact', { target: 'lever' })).state).toMatchObject({ tick: 0, runId: 2 });
      }
      expect(applied).toEqual(plan.filter(Boolean).map(ticks => Math.min(60, ticks)));
      const { tick, runId } = session.observe();
      // A replay resets the session first, which is a run of its own.
      await expect(replayGame(session, session.recording()), plan.join()).resolves.toMatchObject({ tick, runId: runId * 2 });
      session.dispose();
    }
  });

  it('goes on after a loss that leads to another try, and stops where nothing follows', async () => {
    const run = async (nodes: Block[], hooks: GameHooks = {}) => {
      const session = createGameSession(scene([
        { id: 'tick', kind: 'timer', seconds: 0.5, next: 'end' }, { id: 'end', kind: 'end', result: 'lose' }, ...nodes,
      ]), hooks, { mode: 'headless', clock: 'manual' });
      await session.ready;
      const { ticksApplied, state } = await session.advance(120);
      session.dispose();
      return { ticksApplied, tick: state.tick, terminal: state.terminal, runId: state.runId };
    };
    const lost: Block[] = [{ id: 'lost', kind: 'lose', next: 'rest' }];
    const again = { ticksApplied: 60, tick: 0, terminal: false, runId: 2 }, over = { ticksApplied: 30, tick: 30, terminal: true, runId: 1 };
    expect(await run([...lost, { id: 'rest', kind: 'wait', seconds: 0.5, next: 'say' }, { id: 'say', kind: 'message', text: 'Again', next: 'again' },
      { id: 'again', kind: 'restart' }])).toEqual(again);
    expect(await run([...lost, { id: 'rest', kind: 'wait', seconds: 0.5, next: 'say' }, { id: 'say', kind: 'message', text: 'Over' }])).toEqual(over);
    expect(await run([...lost, { id: 'rest', kind: 'restart' }])).toEqual({ ...again, ticksApplied: 30 });
    expect(await run([], { lose: game => { game.after(0.5, () => game.restart()); } })).toEqual(again);
    expect(await run([])).toEqual(over);
  });

  it('shows the numbers in the debugger and goes on after a wait there', () => {
    const debug = new LogicDebugger(['say']);
    const { game, said, wait } = play(scene([
      { id: 'begin', kind: 'start', next: 'one' }, { id: 'one', kind: 'set', name: 'keys', mode: 'add', value: 1, next: 'hold' },
      { id: 'hold', kind: 'wait', seconds: 0.5, next: 'say' }, { id: 'say', kind: 'message', text: 'done' },
    ]), { debugger: debug });
    expect(debug.snapshot(game)).toMatchObject({ numbers: { keys: 1 }, count: 3 });
    expect(debug.snapshot(game).history[0]).toMatchObject({ id: 'hold', pins: { Seconds: 0.5, Waiting: 1 } });
    wait(1);
    expect(debug.snapshot(game)).toMatchObject({ paused: true, pending: { id: 'say', pins: { Text: 'done' } } });
    expect(said).toEqual([]);
    debug.resume();
    expect(said).toEqual(['done']);
    game.dispose();
  });

  it('accepts the limits of every block and refuses what is past them', () => {
    const good: Block[] = [
      { id: 'a', kind: 'enter', target: '$player', radius: 0.1 }, { id: 'b', kind: 'timer', seconds: 3600, repeat: false },
      { id: 'c', kind: 'wait', seconds: 600 }, { id: 'd', kind: 'number', name: 'a-1_B', compare: '<=', value: -1e6, otherwise: 'c' },
      { id: 'e', kind: 'chance', percent: 100, otherwise: 'c' }, { id: 'f', kind: 'message', text: '<b>&'.padEnd(200, 'x') },
      { id: 'g', kind: 'sound', clip: 'ding', volume: 0 }, { id: 'h', kind: 'travel', level: 'home' }, { id: 'i', kind: 'lose' },
      { id: 'j', kind: 'fall', below: -10000 },
    ];
    expect(() => validateGraph(place(good))).not.toThrow();
    const bad = (node: object) => expect(() => validateGraph(place([{ id: 'x', ...node } as never])), JSON.stringify(node)).toThrow(/Invalid logic node/);
    for (const node of [
      { kind: 'enter', target: 'a', radius: 0 }, { kind: 'enter', target: '../a', radius: 1 }, { kind: 'enter', target: 'a' },
      { kind: 'fall' }, { kind: 'fall', below: NaN }, { kind: 'fall', below: 10001 }, { kind: 'fall', below: 0, target: 'a' },
      { kind: 'timer', seconds: 0.05 }, { kind: 'timer', seconds: 1, repeat: 1 }, { kind: 'wait', seconds: NaN }, { kind: 'wait', seconds: 1, otherwise: 'a' },
      { kind: 'number', name: '1a', compare: '=', value: 1 }, { kind: 'number', name: 'a', compare: '==', value: 1 },
      { kind: 'number', name: 'constructor', compare: '=', value: 1 }, { kind: 'number', name: 'a'.repeat(25), compare: '=', value: 1 },
      { kind: 'set', name: 'a', mode: 'multiply', value: 1 }, { kind: 'set', name: 'a', mode: 'add', value: 1e7 },
      { kind: 'chance', percent: 101 }, { kind: 'message', text: ' ' }, { kind: 'message', text: 'x'.repeat(201) }, { kind: 'message', text: 'a\nb' },
      { kind: 'message', text: 'a', html: '<b>' }, { kind: 'sound', clip: 'data:audio/wav;base64,a' }, { kind: 'sound', clip: 'a', volume: 2 },
      { kind: 'particles', target: 'a', mode: 'on' }, { kind: 'end', result: 'draw' }, { kind: 'restart', seconds: 1 }, { kind: 'travel', level: 'https://a' },
    ]) bad(node);
    expect(() => validateGraph(place([{ id: 'a', kind: 'wait', seconds: 1, next: 'b' }, { id: 'b', kind: 'message', text: 'b', next: 'a' }]))).toThrow(/loop/);
    expect(() => validateProject(scene(good))).not.toThrow();
  });
});
