// @vitest-environment jsdom
/**
 * The box where a person says what they want to make, both ways it is used: on the front page, where
 * the browser keeps the words and "Build it" is a link, and in Agent, where the page keeps them and
 * it is a button. The words and the example ideas are the same in both.
 */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDEAS, MakeBox, type MakeBoxProps, type MakeIdea } from '../src/MakeBox';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const box = () => host.querySelector('textarea')!;
const named = (text: string) => [...host.querySelectorAll<HTMLElement>('a, button')].find((b) => b.textContent === text)!;
const kind = (value: string) => host.querySelector<HTMLInputElement>(`input[value="${value}"]`)!;
const type = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text);
  box().dispatchEvent(new Event('input', { bubbles: true }));
});
/** Presses something without leaving the page; says whether the browser would have followed it. */
function press(control: HTMLElement): boolean {
  let followed = false;
  const stay = (event: Event) => { followed = !event.defaultPrevented; event.preventDefault(); };
  window.addEventListener('click', stay);
  act(() => control.click());
  window.removeEventListener('click', stay);
  return followed;
}

const onIdea = vi.fn<(idea: MakeIdea) => void>();
const onBuild = vi.fn<(idea: MakeIdea) => void>();
const onMore = vi.fn<(idea: MakeIdea) => void>();
beforeEach(() => { onIdea.mockClear(); onBuild.mockClear(); onMore.mockClear(); });

const drawLink = () => act(() => root.render(<MakeBox id="idea" href="/there" onIdea={onIdea} />));
function Kept(props: Partial<MakeBoxProps>) {
  const [idea, setIdea] = useState<MakeIdea>({ text: '', kind: 'app' });
  return <MakeBox id="kept" heading idea={idea} onIdea={(next) => { onIdea(next); setIdea(next); }} onBuild={onBuild} onMore={onMore} {...props} />;
}
const drawKept = (props: Partial<MakeBoxProps> = {}) => act(() => root.render(<Kept {...props} />));
/** The form's own submit, which jsdom does not reach from a press that is stopped at the window. */
const build = () => act(() => { named('Build it').click(); });

describe.each([['a link', drawLink], ['a button', () => drawKept()]])('with %s', (_name, draw) => {
  beforeEach(draw);

  it('asks the same question, offers the same two kinds and the same button', () => {
    expect(box().labels![0].textContent).toBe('What do you want to make?');
    expect([...host.querySelectorAll('fieldset label')].map((l) => l.textContent)).toEqual(['App', '3D game']);
    expect(kind('app').checked).toBe(true);
    expect(named('Build it')).toBeTruthy();
  });

  it('tells the page what is typed and which kind, and keeps the words when the kind changes', () => {
    type('A fox in a forest');
    expect(onIdea).toHaveBeenLastCalledWith({ text: 'A fox in a forest', kind: 'app' });
    act(() => kind('game').click());
    expect(onIdea).toHaveBeenLastCalledWith({ text: 'A fox in a forest', kind: 'game' });
    expect(kind('game').checked).toBe(true);
    expect(box().value).toBe('A fox in a forest');
  });

  it('writes an example in the box, where it can be changed, and starts nothing', () => {
    for (const idea of IDEAS) {
      press(named(idea.label));
      expect(box().value).toBe(idea.text);
      expect(document.activeElement).toBe(box());
      expect(onIdea).toHaveBeenLastCalledWith({ text: idea.text, kind: idea.kind });
      expect(kind(idea.kind).checked).toBe(true);
    }
    expect(onBuild).not.toHaveBeenCalled();
    type(IDEAS[0].text + ', for two people');
    expect(onIdea).toHaveBeenLastCalledWith({ text: IDEAS[0].text + ', for two people', kind: 'game' });
  });

  it('says what is missing when nothing was typed, and stops saying it once something is', () => {
    type('   ');
    build();
    expect(onBuild).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box());
    const said = host.querySelector('[role="status"]')!;
    expect(said.textContent).toMatch(/Write a few words first/);
    expect(box().getAttribute('aria-describedby')).toBe(said.id);
    type('A timer');
    expect(said.textContent).toBe('');
    expect(box().hasAttribute('aria-describedby')).toBe(false);
  });

  it('starts with Ctrl and Enter, not with Enter alone or while a word is being composed', () => {
    type('A timer');
    const pressed = vi.fn((event: Event) => event.preventDefault());
    named('Build it').addEventListener('click', pressed);
    const key = (init: KeyboardEventInit) => act(() => {
      box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
    });
    key({});
    key({ ctrlKey: true, isComposing: true });
    expect(pressed).not.toHaveBeenCalled();
    key({ ctrlKey: true });
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it('is brought whole into view when Tab reaches it, and stays put for a mouse', () => {
    const shown = vi.fn();
    box().scrollIntoView = shown;
    const up = (key: string) => act(() => { box().dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true })); });
    up('a');
    expect(shown).not.toHaveBeenCalled();
    up('Tab');
    expect(shown).toHaveBeenCalledWith({ block: 'nearest' });
  });
});

it('follows its link only with something written', () => {
  drawLink();
  expect(press(named('Build it'))).toBe(false);
  type('A timer');
  expect(press(named('Build it'))).toBe(true);
  // A form would send the page to itself when used before the script is there.
  expect(host.querySelector('form')).toBeNull();
});

it('counts what the browser put back in the box on the way back to the page', () => {
  drawLink();
  box().value = 'A tide table';
  kind('game').checked = true;
  act(() => { window.dispatchEvent(new Event('pageshow')); });
  expect(onIdea).toHaveBeenLastCalledWith({ text: 'A tide table', kind: 'game' });
});

it('builds with the words trimmed, asks for more, and is not pressed twice', () => {
  drawKept();
  type('  A timer ');
  build();
  expect(onBuild.mock.calls).toEqual([[{ text: 'A timer', kind: 'app' }]]);
  press(named('More choices'));
  expect(onMore).toHaveBeenCalledWith({ text: '  A timer ', kind: 'app' });
  drawKept({ busy: true, error: 'Could not start.' });
  expect(host.querySelector('[role="status"]')!.textContent).toBe('Could not start.');
  act(() => named('Starting…').click());
  expect(onBuild).toHaveBeenCalledTimes(1);
});

it('has nothing to choose where only apps can be made', () => {
  drawKept({ kinds: false });
  expect(host.querySelector('fieldset')).toBeNull();
  type('A timer');
  expect(onIdea).toHaveBeenLastCalledWith({ text: 'A timer', kind: 'app' });
});
