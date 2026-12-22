import { describe, expect, it, vi } from 'vitest';
import { Game } from '../src/game';
import { hudLevel, hudText, numberNames, validateHud, type GameHud, type HudItem } from '../src/hud';
import { createProject, makeNode, validateProject } from '../src/project';

const item = (fields: Partial<HudItem>): HudItem => ({ id: 'a', kind: 'text', at: 'top', ...fields });
const values = (time = 0, numbers: Record<string, number> = {}, score = 0, pickups = 0) =>
  ({ time, score, pickups: { length: pickups }, numbers: new Map(Object.entries(numbers)) });

describe('the display of a game', () => {
  it('writes numbers into text and leaves other braces alone', () => {
    expect(hudText(item({ text: 'Lives {lives} · {gone} · {1x} {}' }), values(0, { lives: 2.345 }))).toBe('Lives 2.35 · 0 · {1x} {}');
    expect(hudText(item({ text: '{constructor}' }), values())).toBe('{constructor}');
  });

  it('shows pickups or a named number as the score', () => {
    const score = item({ kind: 'score' });
    expect(hudText(score, values(0, {}, 2, 5))).toBe('◆ 2 / 5');
    expect(hudText(score, values())).toBe('◆ 0');
    expect(hudText({ ...score, text: 'Coins', number: 'coins', max: 10 }, values(0, { coins: 3 }, 2, 5))).toBe('Coins 3 / 10');
    expect(hudText({ ...score, text: '', number: 'coins' }, values())).toBe('0');
  });

  it('counts up and down in whole seconds that agree with a Logic timer', () => {
    const up = item({ kind: 'timer' }), down = item({ kind: 'timer', from: 90 });
    // Thirty steps of a thirtieth add up to a hair under one second.
    const second = Array.from({ length: 30 }).reduce<number>(t => t + 1 / 30, 0);
    expect(second).toBeLessThan(1);
    expect([0, 0.99, second, 59.99, 3661].map(t => hudText(up, values(t)))).toEqual(['0:00', '0:00', '0:01', '0:59', '1:01:01']);
    const seven = Array.from({ length: 210 }).reduce<number>(t => t + 1 / 30, 0);
    expect(hudText({ ...down, from: 10 }, values(seven))).toBe('0:03');
    expect([0, 0.5, second, 89.99, 90, 200].map(t => hudText(down, values(t)))).toEqual(['1:30', '1:30', '1:29', '0:01', '0:00', '0:00']);
  });

  it('fills a bar between nothing and full', () => {
    const bar = item({ kind: 'bar', number: 'hp', max: 50 });
    expect([undefined, -5, 25, 80].map(hp => hudLevel(bar, values(0, hp === undefined ? {} : { hp })))).toEqual([0, 0, 0.5, 1]);
  });

  it('tells Logic and the script about a button, but not while the game is paused', () => {
    const press = vi.fn(), message = vi.fn();
    const project = { ...createProject('Buttons'), nodes: [makeNode('fox', 'hero', { role: 'player' as const })],
      hud: { items: [item({ id: 'use', kind: 'button', text: 'Use' }), item({ id: 'label', text: 'Label' })] },
      graph: { nodes: [{ id: 'b', kind: 'button' as const, button: 'use', x: 0, y: 0, next: 'say' }, { id: 'say', kind: 'message' as const, text: 'Used', x: 1, y: 0 }] } };
    const game = new Game(project, { press, message }, undefined, false, true);
    game.restart();
    expect([game.press('use'), game.press('label'), game.press('other')]).toEqual([true, false, false]);
    game.paused = true;
    expect(game.press('use')).toBe(false);
    expect(press).toHaveBeenCalledExactlyOnceWith(game, 'use');
    expect(message).toHaveBeenCalledExactlyOnceWith(game, 'Used');
    expect(numberNames({ hud: { items: [item({ kind: 'bar', number: 'hp', max: 1 })] },
      graph: { nodes: [{ id: 'n', kind: 'set', name: 'coins', mode: 'add', value: 1, x: 0, y: 0 }] } })).toEqual(['coins', 'hp']);
    game.dispose();
  });

  it('refuses unknown fields and values past the limits', () => {
    const full: GameHud = { items: [item({ text: '<b>', size: 96, color: '#abcdef', plain: true }), item({ id: 'b', kind: 'score', number: 'n', max: 0.001 }),
      item({ id: 'c', kind: 'timer', from: 36000 }), item({ id: 'd', kind: 'bar', number: 'n', max: 1 }), item({ id: 'e', kind: 'button', text: '' })],
      title: { title: 'x'.repeat(80), text: 'y'.repeat(300), button: 'z'.repeat(40) }, win: { title: 'Won' }, restart: false };
    expect(() => validateProject({ ...createProject('Full'), hud: full })).not.toThrow();
    for (const bad of [{}, { text: 1 }, { text: 'x'.repeat(201) }, { text: 'a\nb' }, { text: 'a', html: 'b' }, { text: 'a', at: 'middle' }, { text: 'a', kind: 'image' },
      { text: 'a', size: 9 }, { text: 'a', color: 'red' }, { text: 'a', color: '#fff;background:url(x)' }, { text: 'a', number: 'n' }, { text: 'a', from: 5 }, { text: 'a', id: 'a b' },
      { kind: 'bar', max: 1 }, { kind: 'bar', number: 'n' }, { kind: 'bar', number: '{n}', max: 1 }, { kind: 'bar', number: 'n', max: 0 }, { kind: 'timer', from: 0 }, { kind: 'button' }]) {
      expect(() => validateHud({ items: [item(bad as never)] }), JSON.stringify(bad)).toThrow(/Check display item 1/);
    }
    expect(() => validateHud({ items: [item({ text: 'a' }), item({ text: 'b' })] })).toThrow(/item 2/);
    for (const bad of [null, [], {}, { items: {} }, { items: [], theme: 'x' }, { items: [], restart: 0 }, { items: Array.from({ length: 25 }, (_, i) => item({ id: 'i' + i, text: '' })) }]) {
      expect(() => validateHud(bad)).toThrow(/up to 24/);
    }
    for (const lose of [null, {}, { title: ' ' }, { title: 'x'.repeat(81) }, { title: 'a', text: 'a\u0000' }, { title: 'a', button: 'x'.repeat(41) }, { title: 'a', image: 'b' }]) {
      expect(() => validateHud({ items: [], lose })).toThrow(/Check the lose screen/);
    }
  });
});
