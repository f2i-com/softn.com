/** @vitest-environment jsdom */
/**
 * The controls Agent's editor and Builder's share (src/Workbench.tsx, src/workbench.css).
 *
 * Each editor had its own: two menus, two marks for a running app, a tab that
 * was mint in one and white in the other.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionMenu, AddMenu, HideButton, Running, type MenuAction } from '../src/Workbench';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const draw = (node: React.ReactNode) => act(() => root.render(node));
const opener = () => host.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
const items = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const press = (key: string) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => { document.activeElement!.dispatchEvent(event); });
  return event;
};
const actions = (over: Partial<MenuAction>[] = []): MenuAction[] =>
  ['Page', 'Code file', 'Folder'].map((label, index) => ({ id: label, label, icon: <svg />, onSelect: vi.fn(), ...over[index] }));

describe('the menu', () => {
  it('takes the focus to its first item, moves with the arrows, Home, End and a letter', () => {
    draw(<AddMenu items={actions()} />);
    expect(opener().getAttribute('aria-label')).toBe('Add to the project');
    expect(opener().textContent).toContain('Add');
    act(() => opener().click());
    expect(document.activeElement).toBe(items()[0]);
    press('ArrowUp');
    expect(document.activeElement).toBe(items()[2]);
    press('ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
    press('End');
    expect(document.activeElement).toBe(items()[2]);
    press('c');
    expect(document.activeElement).toBe(items()[1]);
  });

  it('acts on a choice once the focus is back on its button', () => {
    let at: Element | null = null;
    draw(<AddMenu items={actions([{ onSelect: () => { at = document.activeElement; } }])} />);
    act(() => opener().click());
    act(() => items()[0].click());
    expect(at).toBe(opener());
    expect(items()).toEqual([]);
  });

  it('keeps an item that cannot be chosen now, says why, and does nothing when it is pressed', () => {
    const list = actions([{ disabled: 'The AI is working.' }]);
    draw(<AddMenu items={list} />);
    act(() => opener().click());
    expect(items()[0].getAttribute('aria-disabled')).toBe('true');
    expect(items()[0].title).toBe('The AI is working.');
    act(() => items()[0].click());
    expect(list[0].onSelect).not.toHaveBeenCalled();
    expect(items()).toHaveLength(3);
  });

  // On a phone the Files panel is a sheet, which closes on Escape by a listener on the document:
  // one press closed the menu and the sheet it was in.
  it.each(['Escape', 'Tab'])('%s closes the menu and not the sheet it is in', (key) => {
    const sheet = vi.fn();
    document.addEventListener('keydown', sheet, true);
    draw(<ActionMenu label="More" align="end" className="wb-icon" items={actions()}>...</ActionMenu>);
    act(() => opener().click());
    expect(press(key).defaultPrevented).toBe(true);
    expect(items()).toEqual([]);
    expect(document.activeElement).toBe(opener());
    expect(sheet).not.toHaveBeenCalled();
    // With the menu closed the key is the sheet's again.
    press(key);
    expect(sheet).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', sheet, true);
  });

  it('closes on a press outside it, and not where Safari focuses what is around it', () => {
    draw(<AddMenu items={actions()} />);
    act(() => opener().click());
    act(() => { document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(items()).not.toEqual([]);
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(items()).toEqual([]);
  });
});

it('names what a panel’s arrows put away, and "Running" by a word beside its dot', () => {
  const onHide = vi.fn();
  draw(<><HideButton panel="files" onHide={onHide} /><Running data-live="1" /></>);
  const hide = host.querySelector<HTMLButtonElement>('button')!;
  expect(hide.getAttribute('aria-label')).toBe('Hide files panel');
  act(() => hide.click());
  expect(onHide).toHaveBeenCalledTimes(1);
  expect(host.querySelector('.wb-running')!.textContent).toBe('Running');
  expect(host.querySelector<HTMLElement>('.wb-running')!.dataset.live).toBe('1');
});

describe('workbench.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/workbench.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('takes every colour but a shadow’s from the brand’s tokens', () => {
    expect(css.replace(/box-shadow:[^;]*;/g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(/i);
  });

  it('uses mint for what is running and for nothing else', () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /var\(--(?:mint|coral)/.test(body)).map(([, selector]) => selector.trim());
    expect(rules).toEqual(['.wb-running::before']);
  });

  it('gives a finger 44 pixels on every control', () => {
    const touch = css.slice(css.indexOf('@media (pointer: coarse)'));
    const tall = [...touch.matchAll(/([^{}]+)\{\s*(?:min-height|width): 2\.75rem;/g)].flatMap(([, selectors]) => selectors.split(',').map((name) => name.trim()));
    for (const name of ['.wb-tabs > button', '.wb-tool', '.wb-primary', '.wb-icon', '.wb-menu-item', '.wb-file']) expect(tall.some((one) => one.endsWith(name)), name).toBe(true);
  });
});
