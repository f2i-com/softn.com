// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createVehicleSettings, makeNode, type GameProject } from '@softn/game';
import { autosave, draft, draftKey, openEditor, scene, stored, stubBrowser } from './editorHarness';

vi.setConfig({ testTimeout: 30000 });
beforeEach(stubBrowser);
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (navigator as { getGamepads?: unknown }).getGamepads; });

async function open(fields: Partial<GameProject> = {}) {
  localStorage.setItem(draftKey, draft({ ...scene('Controls'), ...fields }));
  const editor = await openEditor();
  await editor.click('Scene settings');
  const field = <T extends HTMLElement>(name: string) => [...editor.host.querySelectorAll('label.field')]
    .find(l => l.querySelector('span')!.textContent === name)!.querySelector<T>('select,input')!;
  return { editor, field, rows: () => [...editor.host.querySelectorAll('.key-list > div')].map(div =>
    ['dt', 'dd:not(.pad)', '.pad'].map(part => [...div.querySelectorAll(part + ' kbd')].map(k => k.textContent).join() || (part === 'dd:not(.pad)' ? div.querySelector(part)!.textContent : '')).join(' | ')) };
}
const follow = { mode: 'behind', distance: 7, height: 2, smoothing: 0 } as const;

it('sets the mouse and the gamepad, and keeps only what differs from a plain project', async () => {
  const { editor, field } = await open({ camera: { position: [0, 2, 7], target: [0, 0, 0], follow } });
  const choose = (value: string) => act(async () => {
    const select = field<HTMLSelectElement>('Look around');
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(editor.text()).not.toContain('Escape gives it back');
  await choose('lock');
  expect(editor.text()).toContain('Escape gives it back and pauses the game.');
  await act(async () => field('Gamepad').click());
  await autosave();
  expect(stored().controls).toEqual({ look: 'lock', gamepad: false });
  await choose('');
  await act(async () => field('Gamepad').click());
  await autosave();
  expect(stored().controls).toBeUndefined();
  await editor.close();
});

it('lists the buttons of a gamepad for what this project does', async () => {
  const nodes = [makeNode('fox', 'hero', { role: 'player' }), makeNode('lantern', 'lamp', { interaction: { radius: 2, objective: 'lamp', message: 'Lit' } })];
  const graph = { nodes: [{ id: 'run', kind: 'held', key: 'shift', x: 0, y: 0 }, { id: 'jump', kind: 'key', key: ' ', x: 0, y: 100 }] } as GameProject['graph'];
  const one = await open({ nodes, graph, camera: { position: [0, 2, 7], target: [0, 0, 0], follow }, controls: { look: 'lock' } });
  expect(one.rows()).toEqual(['W,S | Forward and back | Left stick', 'A,D | Left and right | Left stick', 'Mouse | Look around | Right stick',
    'Space | Jump and your Logic | A / Cross', 'E | Use an object | B / Circle,X / Square', 'R | Restart | ', 'Esc | Pause | Start', 'Shift | Your Logic | LB / L1,RB / R1']);
  await act(async () => one.field('Gamepad').click());
  expect(one.rows()).toEqual(['W,S | Forward and back | ', 'A,D | Left and right | ', 'Mouse | Look around | ', 'Space | Jump and your Logic | ',
    'E | Use an object | ', 'R | Restart | ', 'Esc | Pause | ', 'Shift | Your Logic | ']);
  await one.editor.close();
  // The stick turns only a view that follows, and nothing here can be used.
  const other = await open();
  expect(other.rows()).toEqual(['W,S | Forward and back | Left stick', 'A,D | Left and right | Left stick', 'Space | Jump | A / Cross', 'R | Restart | ', 'Esc | Pause | Start']);
  expect(other.editor.text()).toContain('The arrow keys work like W, A, S and D. The d-pad works like the left stick.');
  await other.editor.close();
});

it('says what steps aside and what turns in first person, and how a vehicle drives', async () => {
  const camera = { position: [0, 2, 7], target: [0, 0, 0], follow: { ...follow, mode: 'first-person' } } as GameProject['camera'];
  const plain = await open({ camera });
  expect(plain.editor.text()).toContain('W and S walk, A and D turn. To turn with the mouse, choose Look around');
  expect(plain.rows().slice(0, 4)).toEqual(['W,S | Forward and back | Left stick', 'A,D | Turn | ', ' | Step aside | Left stick', ' | Look around | Right stick']);
  await act(async () => plain.field('Gamepad').click());
  expect(plain.rows().slice(0, 3)).toEqual(['W,S | Forward and back | ', 'A,D | Turn | ', 'Space | Jump | ']);
  await plain.editor.close();
  const looking = await open({ camera, controls: { look: 'drag' } });
  expect(looking.rows().slice(0, 4)).toEqual(['W,S | Forward and back | Left stick', 'A,D | Step aside | Left stick', '←,→ | Turn | ', 'Mouse | Look around | Right stick']);
  expect(looking.editor.text()).toContain('The up and down arrows work like W and S.');
  expect(looking.editor.text()).toContain('W and S walk, A and D step aside, the left and right arrows turn.');
  await looking.editor.close();
  const car = makeNode('box', 'car', { body: { type: 'dynamic', vehicle: createVehicleSettings() } });
  const driving = await open({ nodes: [car] });
  expect(driving.rows().slice(0, 3)).toEqual(['W | Forward | Left stick,RT / R2', 'S | Back | Left stick,LT / L2', 'A,D | Left and right | Left stick']);
  await driving.editor.close();
});

it('says while a gamepad is connected', async () => {
  let pads: unknown[] = [null, null];
  Object.assign(navigator, { getGamepads: () => pads });
  const { editor } = await open(), status = () => [...editor.host.querySelectorAll('[role=status]')].map(s => s.textContent);
  expect(status()).toContain('Connect a gamepad and press a button on it.');
  pads = [null, {}];
  await act(async () => { window.dispatchEvent(new Event('gamepadconnected')); });
  expect(status()).toContain('A gamepad is connected.');
  pads = [null, null];
  await act(async () => { window.dispatchEvent(new Event('gamepaddisconnected')); });
  expect(status()).not.toContain('A gamepad is connected.');
  await editor.close();
});
