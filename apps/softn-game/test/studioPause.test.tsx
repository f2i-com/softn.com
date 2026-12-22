// @vitest-environment jsdom
/** Escape, Pause and Resume in the Studio, with a game that says how it stands as guestPause.ts does. */
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openEditor, stubBrowser } from './editorHarness';

const mount = vi.hoisted(() => vi.fn());
vi.mock('@softn/container/mount', () => ({ mountSoftNContainer: mount }));
vi.mock('@softn/runtime-shell/containerHost', () => ({ hostedContainerOptions: () => ({}) }));
vi.mock('../src/bundle', async load => ({ ...await load<object>(), playFiles: () => ({}) }));

vi.setConfig({ testTimeout: 30000 });
beforeEach(stubBrowser);
afterEach(() => { mount.mockReset(); vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Play, with the page of a game that answers what the Studio asks of it unless it is `busy`. */
async function play() {
  const editor = await openEditor(), page = document.createDocumentFragment(), view = document.createElement('canvas');
  const handle = { shadowRoot: page, setActive: vi.fn(), dispose: vi.fn() }, asked: string[] = [];
  const game = { busy: false };
  view.id = 'view';
  page.append(view);
  mount.mockResolvedValue(handle);
  const stand = (state?: string) => act(async () => { if (state) view.setAttribute('data-game-state', state); else view.removeAttribute('data-game-state'); });
  for (const [name, state] of [['pause', 'paused'], ['resume', 'playing'], ['escape', '']]) view.addEventListener('softn:game-' + name, () => {
    asked.push(name);
    if (state && !game.busy && view.hasAttribute('data-game-state')) view.setAttribute('data-game-state', state);
  });
  await editor.click('Play');
  await vi.waitFor(async () => { await act(async () => {}); expect(editor.text()).not.toContain('Starting ZIPP'); });
  asked.length = 0;
  return { editor, game, handle, asked, stand, playing: () => !!editor.host.querySelector('main.playing'),
    sleeps: () => !!editor.host.querySelector('.game-paused'), button: () => editor.host.querySelector('.pause-game')!.textContent,
    line: () => editor.host.querySelector('footer')?.textContent ?? editor.text(),
    key: (key: string, more: KeyboardEventInit = {}) => act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...more })); }) };
}

it('pauses a game that is under way with Escape, and stops at the second one', async () => {
  const { key, asked, stand, playing, button, sleeps, line, handle } = await play();
  expect(line()).toContain('Esc to stop');
  await stand('playing');
  expect(line()).toContain('Esc to pause, again to stop');
  await key('Escape');
  await key('Escape', { repeat: true });
  // The game pauses, perhaps having heard the key itself.
  expect([asked, playing()]).toEqual([['escape'], true]);
  await stand('paused');
  expect([button(), sleeps(), line().includes('Esc to stop'), handle.setActive.mock.calls]).toEqual(['Resume', false, true, []]);
  await key('Escape');
  expect([playing(), handle.dispose.mock.calls.length]).toEqual([false, 1]);
});

it.each([undefined, 'over'])('stops at the first Escape before a game has begun and once it is over (%s)', async over => {
  const { key, stand, playing } = await play();
  if (over) {
    await stand('playing');
    await stand();
  }
  await key('Escape');
  expect(playing()).toBe(false);
});

it('counts Escapes that follow each other, whatever the game does with them', async () => {
  const { key, stand, playing } = await play();
  await stand('playing');
  // It opens a menu of its own, in which the player chooses something.
  await key('Escape');
  await stand('held');
  await key('Enter');
  await stand('playing');
  await key('Escape');
  await stand('paused');
  // Gone on with from a gamepad.
  await stand('playing');
  await key('Escape');
  expect(playing()).toBe(true);
  await act(async () => { document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
  await key('Escape');
  expect(playing()).toBe(true);
  await key('Escape');
  expect(playing()).toBe(false);
});

it('has one pause and one button for it', async () => {
  const { editor, asked, stand, button, sleeps, handle, key } = await play();
  await stand('playing');
  await editor.click('Pause');
  expect([asked, button(), sleeps(), handle.setActive.mock.calls]).toEqual([['pause'], 'Resume', false, []]);
  await editor.click('Resume');
  expect([asked, button()]).toEqual([['pause', 'resume'], 'Pause']);
  await key('Pause');
  expect([asked.length, button()]).toEqual([3, 'Resume']);
  // The game's own button.
  await stand('playing');
  expect([button(), asked.length]).toEqual(['Pause', 4]);
});

it('puts a game to sleep that has no pause to offer, and wakes it', async () => {
  const { editor, asked, game, stand, button, sleeps, handle } = await play();
  await editor.click('Pause');
  expect([sleeps(), handle.setActive.mock.lastCall]).toEqual([true, [false]]);
  await act(async () => editor.host.querySelector<HTMLElement>('.game-paused button')!.click());
  expect([sleeps(), handle.setActive.mock.lastCall, button()]).toEqual([false, [true], 'Pause']);
  await stand('playing');
  game.busy = true;
  vi.useFakeTimers();
  asked.length = 0;
  await editor.click('Pause');
  expect([asked, sleeps()]).toEqual([['pause'], false]);
  await act(async () => { vi.advanceTimersByTime(600); });
  expect([sleeps(), button(), handle.setActive.mock.lastCall]).toEqual([true, 'Resume', [false]]);
});
