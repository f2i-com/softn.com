// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { createProject, type GameControls } from '@softn/game';
import { bindControls } from '../src/guestControls';
import { gameFiles } from '../src/bundle';

vi.mock('virtual:game-runtime', () => ({ default: '', agentRuntime: () => '' }));

const steering = () => ({ stick: vi.fn<(x: number, y: number) => void>(), look: vi.fn<(x: number, y: number) => void>() });
let input: ReturnType<typeof steering>;
beforeEach(() => {
  document.body.innerHTML = '<canvas id="view"></canvas><div id="pad"><button id="a"></button><button id="jump"></button></div>';
  input = steering();
});
const bind = (settings: GameControls, touch = true) => bindControls(document.getElementById('view')!, settings, input, touch);
function send(target: EventTarget, type: string, x = 0, y = 0, pointerId = 1, button = 0) {
  // jsdom has no PointerEvent.
  target.dispatchEvent(Object.assign(new MouseEvent(type, { clientX: x, clientY: y, button, bubbles: true }), { pointerId }));
}
const last = () => input.stick.mock.lastCall!.map(v => Math.round(v * 1000) / 1000 + 0);

it('leans the stick from wherever the thumb lands', () => {
  bind({ stick: true });
  expect(document.getElementById('pad')!.className).toBe('sticks');
  const zone = document.querySelector('.stick-zone')!;
  send(zone, 'pointerdown', 100, 300);
  send(window, 'pointermove', 100, 296);
  expect(last()).toEqual([0, 0]);
  send(window, 'pointermove', 100, 277);
  expect(last()).toEqual([0, 0.432]);
  send(window, 'pointermove', 300, 300);
  expect(last()).toEqual([1, 0]);
  // The stick has come along, so a short way back already turns round.
  send(window, 'pointermove', 208, 300);
  expect(last()).toEqual([-1, 0]);
  // Another finger changes nothing. Lifting the thumb lets go.
  send(window, 'pointermove', 0, 0, 2);
  send(window, 'pointerup', 0, 0, 2);
  expect(last()).toEqual([-1, 0]);
  send(window, 'pointerup', 208, 300);
  expect(last()).toEqual([0, 0]);
  const calls = input.stick.mock.calls.length;
  send(window, 'pointermove', 0, 0);
  expect(input.stick.mock.calls.length).toBe(calls);
});

it.each(['blur', 'softn:pause'])('lets go of the stick and the view on %s', type => {
  bind({ stick: true, look: 'drag' });
  const canvas = document.getElementById('view')!;
  send(document.querySelector('.stick-zone')!, 'pointerdown', 100, 300);
  send(window, 'pointermove', 146, 300);
  send(canvas, 'pointerdown', 500, 100, 2);
  (type === 'blur' ? window : canvas).dispatchEvent(new Event(type));
  expect(last()).toEqual([0, 0]);
  const calls = input.stick.mock.calls.length;
  send(window, 'pointermove', 120, 300);
  send(window, 'pointermove', 520, 100, 2);
  expect(input.stick.mock.calls.length).toBe(calls);
  expect(input.look).not.toHaveBeenCalled();
});

it('looks by the movement of one drag with the main button', () => {
  bind({ look: 'drag' }, false);
  const canvas = document.getElementById('view')!;
  send(window, 'pointermove', 10, 10);
  send(canvas, 'pointerdown', 20, 20, 1, 2);
  send(window, 'pointermove', 30, 30);
  expect(input.look).not.toHaveBeenCalled();
  send(canvas, 'pointerdown', 50, 50);
  send(canvas, 'pointerdown', 400, 50, 2);
  send(window, 'pointermove', 60, 45);
  send(window, 'pointermove', 61, 45);
  send(window, 'pointermove', 300, 45, 2);
  expect(input.look.mock.calls).toEqual([[10, -5], [1, 0]]);
  send(window, 'pointerup', 61, 45);
  send(window, 'pointermove', 90, 45);
  expect(input.look).toHaveBeenCalledTimes(2);
  // Without a touch screen the arrow buttons stay as they are.
  expect(document.querySelector('.stick-zone')).toBeNull();
});

it('adds the styles only to a project that asks for them', () => {
  const page = (controls?: GameControls) => gameFiles({ ...createProject('Page'), controls })['index.html'] as string;
  expect(page()).not.toMatch(/stick|hud/);
  expect(page({ stick: true })).toContain('#pad.sticks>:not(#jump,#use){display:none}');
});
