// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { laterPart, prepareParts } from '../src/laterPart';

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const Tab = ({ name }: { name: string }) => <p>The tab of {name}</p>;
const button = (text: string) => [...host.querySelectorAll('button')].find(b => b.textContent === text)!;

it('says what is opening, then is what was fetched, and is there at once from then on', async () => {
  let arrive!: (part: typeof Tab) => void;
  const load = vi.fn(() => new Promise<typeof Tab>(resolve => { arrive = resolve; }));
  const Later = laterPart('Logic', load);
  act(() => root.render(<Later name="Maple"/>));
  expect(host.querySelector('[role=status]')?.textContent).toBe('Opening Logic…');
  await act(async () => arrive(Tab));
  expect(host.textContent).toBe('The tab of Maple');
  act(() => root.render(<Later key="again" name="Amber"/>));
  expect(host.textContent).toBe('The tab of Amber');
  expect(load).toHaveBeenCalledTimes(1);
});

it('says in its own place that it did not come, and asks again when it is opened again', async () => {
  const load = vi.fn<() => Promise<(props: { cancel: () => void }) => JSX.Element>>()
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValue(() => <p>Import</p>);
  const cancel = vi.fn();
  const Later = laterPart('Import', load, true);
  await act(async () => root.render(<Later cancel={cancel}/>));
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Import could not be loaded. Check your connection');
  await act(async () => button('Close').click());
  expect(cancel).toHaveBeenCalledTimes(1);
  // A browser that never asks the network twice for a script needs the page loaded again.
  expect(button('Reload')).toBeTruthy();
  await act(async () => root.render(<Later key="again" cancel={cancel}/>));
  expect(host.textContent).toBe('Import');
  expect(load).toHaveBeenCalledTimes(2);
});

it('has every part before it is opened, and gives none of them up to a lost connection', async () => {
  const load = vi.fn(async () => Tab);
  const Later = laterPart('Backend', load);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await prepareParts();
  expect(load).not.toHaveBeenCalled();
  online.mockRestore();
  await prepareParts();
  act(() => root.render(<Later name="Maple"/>));
  expect(host.textContent).toBe('The tab of Maple');
  const lost = vi.fn(() => Promise.reject(new Error('offline')));
  const after = vi.fn(async () => Tab);
  laterPart('Lost', lost);
  laterPart('After', after);
  await prepareParts();
  expect(lost).toHaveBeenCalledTimes(1);
  expect(after).not.toHaveBeenCalled();
});
