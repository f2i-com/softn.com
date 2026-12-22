import { afterEach, describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks } from '../src/game';
import { createProject, makeNode, validateProject, type GameNode, type GameProject } from '../src/project';
import { GameSounds } from '../src/sound';
import { staticScenery } from '../src/streaming';

const data = (id: string) => 'data:audio/wav;base64,' + btoa(id.padEnd(3, ' '));
const sounds = Object.fromEntries(['hum', 'ding', 'tune', 'thud'].map(id => [id, data(id)]));
const nameOf = (source: string) => atob(source.split(',')[1]).trim();

/** A page that remembers what plays. Answers later, as the real one does. */
function speaker() {
  const heard: string[] = [], live = new Map<string, { clip: string; volume: number; loop: boolean }>();
  let next = 0;
  return { heard, live, clips: () => [...live.values()].map(v => v.clip),
    play: vi.fn((source: string, { volume, loop = false }: { volume: number; loop?: boolean }) => {
      const clip = nameOf(source), handle = 's' + next++;
      heard.push(clip);
      return Promise.resolve().then(() => { live.set(handle, { clip, volume, loop }); return { handle }; });
    }),
    stop: vi.fn((handle: string) => { live.delete(handle); }),
    setGain: vi.fn((handle: string, volume: number) => { live.get(handle)!.volume = volume; }) };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const games: Game[] = [];
afterEach(() => { for (const game of games.splice(0)) game.dispose(); });

const hero = makeNode('fox', 'hero', { role: 'player' });
const scene = (nodes: GameNode[], fields: Partial<GameProject> = {}): GameProject =>
  ({ ...createProject('Sounds'), radius: 100, sounds, nodes: [hero, ...nodes], ...fields });
function play(project: GameProject, out = speaker(), hooks: GameHooks = {}) {
  const game = new Game(project, { audio: out, ...hooks }, undefined, false, true);
  games.push(game);
  game.restart();
  const run = async (seconds: number) => { for (let i = 0; i < Math.round(seconds * 60); i++) game.step(1 / 60); await settle(); };
  return { game, out, run };
}

describe('sounds that belong to a project', () => {
  it('fades a repeating sound with the distance and keeps the messages few', async () => {
    const lamp = makeNode('lantern', 'lamp', { position: [0, 0, 5], sound: { clip: 'hum', on: 'start', loop: true, volume: 0.8, range: 10 } });
    const { game, out, run } = play(scene([lamp]));
    await run(0.2);
    const [voice] = out.live.values();
    expect(voice).toEqual({ clip: 'hum', loop: true, volume: 0.8 * 0.25 });
    game.player!.position.set(0, 0, 5);
    await run(0.2);
    expect(voice.volume).toBeCloseTo(0.8, 6);
    // Nothing to say while nothing changes.
    const told = out.setGain.mock.calls.length;
    await run(1);
    expect(out.setGain.mock.calls.length).toBe(told);
    game.player!.position.set(0, 0, 40);
    await run(0.2);
    expect(voice.volume).toBe(0);
    // Walking through the range sends at most ten messages a second.
    out.setGain.mockClear();
    for (let i = 0; i < 60; i++) { game.player!.position.z = 15 - i / 6; game.step(1 / 60); }
    expect(out.setGain.mock.calls.length).toBeGreaterThan(5);
    expect(out.setGain.mock.calls.length).toBeLessThanOrEqual(11);
    game.objects.get('lamp')!.visible = false;
    await run(0.2);
    expect(voice.volume).toBe(0);
    expect(out.play).toHaveBeenCalledOnce();
  });

  it('plays when an object is collected, used, or touched without a body', async () => {
    const { game, out, run } = play(scene([
      makeNode('coin', 'coin', { position: [3, 0, 0], role: 'pickup', sound: { clip: 'ding', on: 'pickup', volume: 1 } }),
      makeNode('coin', 'coin2', { position: [50, 0, 0], role: 'pickup' }),
      makeNode('box', 'crate', { position: [0, 0, 3], role: 'solid', sound: { clip: 'thud', on: 'touch', volume: 1 } }),
      makeNode('lantern', 'npc', { position: [-3, 0, 0], interaction: { radius: 1, objective: 'met', message: 'Hi' }, sound: { clip: 'hum', on: 'interact', volume: 1 } }),
    ]));
    await run(0.1);
    expect(out.heard).toEqual([]);
    game.player!.position.set(3, 0, 0);
    await run(0.1);
    expect(out.heard).toEqual(['ding']);
    // Pushing against the crate is one touch. Coming back is another.
    game.player!.position.set(0, 0, 1.5);
    await run(0.1);
    expect(out.heard).toEqual(['ding']);
    game.player!.position.set(0, 0, 2.3);
    await run(0.5);
    expect(out.heard).toEqual(['ding', 'thud']);
    game.player!.position.set(0, 0, 0);
    await run(0.2);
    game.player!.position.set(0, 0, 2.3);
    await run(0.1);
    expect(out.heard).toEqual(['ding', 'thud', 'thud']);
    game.player!.position.set(-3, 0, 0.5);
    expect(game.interact('npc')).toBe(true);
    expect(out.heard.at(-1)).toBe('hum');
  });

  it('hears a body that the player lands on through the solver', async () => {
    const { out, run } = play(scene([
      makeNode('box', 'floor', { position: [0, -2, 0], scale: [10, 0.5, 10], body: { type: 'static' }, sound: { clip: 'thud', on: 'touch', volume: 1 } }),
    ], { physics: { gravity: 9.8, floor: null } }));
    await run(2);
    expect(out.heard).toEqual(['thud']);
  });

  it('makes one sound of a bounce with many contacts', () => {
    const out = speaker();
    const listener = new GameSounds(scene([makeNode('box', 'drum', { sound: { clip: 'thud', on: 'touch', volume: 1 } })]), out, () => true);
    const hit = (time: number, other = 'hero') => listener.contact('drum', other, 'hero',
      { time, objects: new Map(), camera: hero as never });
    for (const time of [1, 1.01, 1.05]) hit(time);
    hit(1.5, 'ball');
    expect(out.heard).toEqual(['thud']);
    hit(1.5);
    expect(out.heard).toEqual(['thud', 'thud']);
  });

  it('plays the music through a restart, and stops everything when the game closes', async () => {
    const wind = makeNode('box', 'wind', { sound: { clip: 'hum', on: 'start', loop: true, volume: 1 } });
    const { game, out, run } = play(scene([wind], { music: { clip: 'tune', volume: 0.4 } }));
    await run(0.1);
    expect(out.clips()).toEqual(['tune', 'hum']);
    game.restart();
    await run(0.1);
    expect(out.clips()).toEqual(['tune', 'hum']);
    expect(out.heard).toEqual(['tune', 'hum', 'hum']);
    game.dispose();
    expect(out.live.size).toBe(0);
  });

  it('holds music and repeating sounds still in a pause, and lets the short ones ring out', async () => {
    const wind = makeNode('box', 'wind', { sound: { clip: 'hum', on: 'start', loop: true, volume: 1 } });
    const held = new Set<string>(), out = Object.assign(speaker(), { pause: (handle: string) => held.add(handle), resume: (handle: string) => held.delete(handle) });
    const { game } = play(scene([wind], { music: { clip: 'tune', volume: 0.4 } }), out);
    // Before the page has even said which ones they are.
    game.playSound('ding');
    game.holdSounds(true);
    await settle();
    const still = () => [...out.live].flatMap(([handle, { clip }]) => held.has(handle) ? [clip] : []);
    expect(still()).toEqual(['tune', 'hum']);
    game.restart();
    await settle();
    expect([still(), out.clips()]).toEqual([['tune', 'hum'], ['tune', 'ding', 'hum']]);
    game.holdSounds(false);
    expect(still()).toEqual([]);
    expect(out.setGain).not.toHaveBeenCalled();
    // An older player cannot hold a sound. It runs on unheard.
    const old = play(scene([wind], { music: { clip: 'tune', volume: 0.4 } }));
    await old.run(0.1);
    const volumes = () => [...old.out.live.values()].map(v => v.volume);
    old.game.holdSounds(true);
    expect(volumes()).toEqual([0, 0]);
    old.game.holdSounds(false);
    expect(volumes()).toEqual([0.4, 1]);
  });

  it('stops a sound whose answer arrives after the game has closed', async () => {
    const { game, out } = play(scene([], { music: { clip: 'tune', volume: 1 } }));
    game.dispose();
    await settle();
    expect(out.heard).toEqual(['tune']);
    expect(out.live.size).toBe(0);
  });

  it('says nothing about a missing clip, and leaves the simulation as it was', async () => {
    const nodes = [makeNode('box', 'a', { position: [1, 0, 0], role: 'solid', sound: { clip: 'gone', on: 'touch', volume: 1 } })];
    const { game, out, run } = play(scene(nodes, { music: { clip: 'gone', volume: 1 } }));
    const quiet = new Game(scene(nodes), {}, undefined, false, true);
    games.push(quiet);
    quiet.restart();
    for (const g of [game, quiet]) g.setKey('d', true);
    await run(1);
    for (let i = 0; i < 60; i++) quiet.step(1 / 60);
    expect(out.play).not.toHaveBeenCalled();
    const state = (g: Game) => [g.time, ...g.player!.position.toArray(), ...g.player!.quaternion.toArray()];
    expect(state(game)).toEqual(state(quiet));
    expect(game.playSound('constructor')).toBe(false);
    expect(game.playSound('ding', 5)).toBe(true);
    expect(out.play).toHaveBeenLastCalledWith(sounds.ding, { volume: 1, loop: false });
  });

  it('keeps an object with a sound loaded in a streamed world', () => {
    const rock = makeNode('box', 'rock');
    expect(staticScenery(rock)).toBe(true);
    expect(staticScenery({ ...rock, sound: { clip: 'hum', on: 'start', volume: 1 } })).toBe(false);
  });

  it('refuses unknown fields and values out of range', () => {
    const good = { clip: 'hum', on: 'start', volume: 1, loop: true, range: 1000 } as const;
    const check = (sound: unknown, fields: object = {}) => () => validateProject(scene([makeNode('box', 'box', { sound: sound as never })], fields));
    expect(check(good)).not.toThrow();
    for (const bad of [null, {}, { ...good, volume: 1.1 }, { ...good, volume: NaN }, { ...good, on: 'end' }, { ...good, range: 0 }, { ...good, clip: '../x' },
      { ...good, url: 'https://a' }, { ...good, loop: 'yes' }]) expect(check(bad), JSON.stringify(bad)).toThrow(/Check the sound of/);
    expect(check({ ...good, on: 'touch' })).toThrow(/repeat/);
    for (const music of [null, { clip: 'hum' }, { clip: 'hum', volume: 2 }, { clip: 'a b', volume: 1 }, { clip: 'hum', volume: 1, loop: false }]) {
      expect(check(undefined, { music }), JSON.stringify(music)).toThrow(/Check the music/);
    }
    expect(() => validateProject(scene(Array.from({ length: 17 }, (_, i) => makeNode('box', 'b' + i, { sound: good }))))).toThrow(/up to 16/);
  });
});
