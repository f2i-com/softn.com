/** @vitest-environment jsdom */
import { act, createRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FrameBar } from '../src/FrameBar';

let root: Root;
let container: HTMLDivElement;
const tab = { id: 'one', name: 'Fieldnotes', directorySlug: 'fieldnotes' };
const props = {
  tab,
  onHome: vi.fn(),
  onClose: vi.fn(),
  onHide: vi.fn(),
  onDownload: vi.fn(),
  fullscreenTarget: createRef<HTMLDivElement>(),
};
const menuButton = () => container.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe('runtime frame controls', () => {
  it('stays open while something in it is pressed in Safari, which focuses what is around it', () => {
    act(() => root.render(<FrameBar {...props} />));
    act(() => menuButton().click());
    act(() => { container.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(container.querySelector('[role="menu"]')).toBeTruthy();
    const other = document.body.appendChild(document.createElement('button'));
    act(() => other.focus());
    expect(container.querySelector('[role="menu"]')).toBeNull();
    other.remove();
  });

  it('exposes a selectable share link when clipboard permission fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    act(() => root.render(<FrameBar {...props} />));
    act(() => menuButton().click());
    const copy = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Copy share link'
    )!;
    await act(async () => copy.click());
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'Could not copy automatically'
    );
    expect(container.querySelector<HTMLInputElement>('[aria-label="Share link"]')?.value).toBe(
      `${location.origin}/app/fieldnotes`
    );
    expect(container.querySelector('[role="menu"]')).toBeTruthy();
  });

  it('resets menu state when the active app changes', () => {
    act(() => root.render(<FrameBar {...props} />));
    act(() => menuButton().click());
    act(() => root.render(<FrameBar {...props} tab={{ ...tab, id: 'two', name: 'Second app' }} />));
    expect(menuButton().getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[role="menu"]')).toBeNull();
  });

  it('reports unavailable fullscreen without rejecting the event handler', async () => {
    act(() =>
      root.render(
        <div ref={props.fullscreenTarget}>
          <FrameBar {...props} />
        </div>
      )
    );
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="Fullscreen"]')!.click()
    );
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'Fullscreen is unavailable'
    );
    expect(container.querySelector('[aria-label="Hide bar"]')).toBeTruthy();
  });

  it('names each control by the label it shows, and describes it with its title', () => {
    act(() => root.render(<FrameBar {...props} closeTitle="Stop the app and go back to its page" homeLabel="softn.com" homeTitle="Back to the directory." />));
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.softn-frame-bar button')];
    const home = container.querySelector<HTMLButtonElement>('.softn-frame-home')!;
    // No aria-label: the name is its content, the mark's "SoftN" and the visible label.
    expect(home.hasAttribute('aria-label')).toBe(false);
    expect(home.querySelector('small')?.textContent).toBe('softn.com');
    expect(home.title).toBe('Back to the directory.');
    for (const button of buttons) {
      const label = button.querySelector('.softn-frame-mobile-label')?.textContent;
      if (!label) continue;
      expect(button.getAttribute('aria-label'), label).toBe(label);
    }
    const close = buttons.find((button) => button.classList.contains('softn-frame-close'))!;
    expect(close.title).toBe('Stop the app and go back to its page');
  });

  const drawn = (selector: string) => [...container.querySelectorAll<HTMLElement>(selector)].filter((el) => getComputedStyle(el).display !== 'none');

  it('draws the bar and its menu without what the host cannot do: nothing to change, nothing to publish', () => {
    act(() => root.render(<FrameBar {...props} />));
    expect(drawn('.softn-frame-actions > button').map((button) => button.getAttribute('aria-label'))).toEqual(['Hide bar', 'Fullscreen', 'Close']);
    expect(container.textContent).not.toContain('Change it');
    act(() => menuButton().click());
    expect(drawn('[role="menuitem"]').map((item) => item.textContent)).toEqual(['Download .softn', 'App page', 'Copy share link']);
  });

  it('offers to change a copy with AI or by hand, once the host says where it can be opened', () => {
    const onChange = vi.fn();
    act(() => root.render(<FrameBar {...props} onChange={onChange} />));
    expect(container.textContent).not.toContain('Change it');
    act(() => root.render(<FrameBar {...props} onChange={onChange} changeWays={['studio', 'builder']} />));
    const change = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Change it')!;
    act(() => change.click());
    const items = drawn('[role="menuitem"]');
    expect(items.map((item) => item.textContent)).toEqual(['With AIOpens a copy in Agent', 'By handOpens a copy in Builder']);
    expect(document.activeElement).toBe(items[0]);
    act(() => items[1].click());
    expect(onChange.mock.calls).toEqual([['one', 'builder']]);
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(change);
    act(() => root.render(<FrameBar {...props} onChange={onChange} changeWays={['studio']} />));
    act(() => change.click());
    expect(drawn('[role="menuitem"]').map((item) => item.textContent)).toEqual(['With AIOpens a copy in Agent']);
  });

  it('has the host’s own editor under "Change it", and "Stop editing" in its place while that is open', () => {
    const Host = () => {
      const [editing, setEditing] = useState(false);
      return <FrameBar {...props} onChange={() => {}} changeWays={['studio', 'builder']} onEdit={(id) => { expect(id).toBe('one'); setEditing(!editing); }} editing={editing} />;
    };
    const named = (name: string) => [...container.querySelectorAll('button')].find((button) => button.textContent === name);
    act(() => root.render(<Host />));
    act(() => named('Change it')!.click());
    const items = drawn('[role="menuitem"]');
    expect(items.map((item) => item.textContent)).toEqual(['With AIOpens a copy in Agent', 'By handOpens a copy in Builder', 'Here, while it runsOpens its files beside it']);
    act(() => items[2].click());
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(named('Change it')).toBeUndefined();
    // One stands where the other did, and the keyboard with it.
    expect(document.activeElement).toBe(named('Stop editing'));
    act(() => named('Stop editing')!.click());
    expect(document.activeElement).toBe(named('Change it'));
    // An app that can be copied nowhere is still changed here.
    act(() => root.render(<FrameBar {...props} onEdit={() => {}} />));
    act(() => named('Change it')!.click());
    expect(drawn('[role="menuitem"]').map((item) => item.firstChild!.textContent)).toEqual(['Here, while it runs']);
  });

  it('goes through the menu by keyboard, past what this size of screen does not draw', () => {
    act(() => root.render(<FrameBar {...props} />));
    act(() => menuButton().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    const press = (key: string) => act(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    expect(document.activeElement?.textContent).toBe('Download .softn');
    press('End');
    expect(document.activeElement?.textContent).toBe('Copy share link');
    press('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Download .softn');
    press('Escape');
    expect(document.activeElement).toBe(menuButton());
  });

  it('colours a link in the menu under the pointer as it colours a button there, whatever the page says of links', () => {
    act(() => root.render(<FrameBar {...props} />));
    const css = container.ownerDocument.querySelector('style')?.textContent ?? '';
    // A page's own `a:hover` (the app theme's link blue, underlined) is one
    // class and one element strong; the menu's rule is written under its list,
    // which outranks it, and says the colour and the underline itself.
    const rule = /\.softn-frame-menu-list \.softn-frame-menu-item:hover,\s*\.softn-frame-menu-list \.softn-frame-menu-item:focus-visible\s*\{([^}]*)\}/.exec(css);
    expect(rule, 'the menu has a hover rule under its list').not.toBeNull();
    expect(rule![1]).toMatch(/color: var\(--paper\)/);
    expect(rule![1]).toMatch(/background: var\(--ink-3\)/);
    expect(rule![1]).toMatch(/text-decoration: none/);
  });

  it('offers the version the app went on from, and names it', () => {
    const run = vi.fn();
    const back = () => [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.startsWith('Go back to version'));
    act(() => root.render(<FrameBar {...props} />));
    act(() => menuButton().click());
    expect(back()).toBeUndefined();
    act(() => root.render(<FrameBar {...props} goBack={{ version: '1.0.0', run }} />));
    expect(back()?.textContent).toBe('Go back to version 1.0.0With your data as it was before the update');
    act(() => back()!.click());
    expect(run).toHaveBeenCalledWith('one');
    expect(container.querySelector('[role="menu"]')).toBeNull();
  });

  it('says of an app the directory does not have only that publishing it gives it a link', () => {
    const onPublish = vi.fn();
    act(() => root.render(<FrameBar {...props} tab={{ id: 'x', name: 'Linked' }} onPublish={onPublish} />));
    act(() => menuButton().click());
    const note = container.querySelector('.softn-frame-menu-note')!;
    expect(note.textContent).toBe('Publish it to share it with a link.');
    act(() => note.querySelector('button')!.click());
    expect(onPublish).toHaveBeenCalledWith('x');
    // One the directory has is shared by its link already.
    act(() => root.render(<FrameBar {...props} onPublish={onPublish} />));
    act(() => menuButton().click());
    expect(container.querySelector('.softn-frame-menu-note')).toBeNull();
  });
});
