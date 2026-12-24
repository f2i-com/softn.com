// @vitest-environment jsdom
/**
 * The bar and its menu: every section by its one name, the same list in the guides (which are
 * generated without this package), and a menu that closes the ways a person tries.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductBar } from '../src/ProductBar';
import { ProductMenu } from '../src/ProductMenu';
import { DEFAULT_URLS, SECTIONS } from '../src/sections';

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

const menu = (): HTMLDetailsElement => host.querySelector('details')!;
const button = (): HTMLElement => menu().querySelector('summary')!;
const press = (target: Element): void => void target.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));

describe('ProductBar', () => {
  it('leads to every section, marks the one it is on, and says its name where the links are hidden', () => {
    act(() => root.render(<ProductBar current="game" />));
    const links = [...host.querySelectorAll('.softn-bar-links a')];
    expect(links.map((a) => a.textContent)).toEqual(['Apps', 'Runtime', 'Agent', 'Builder', 'Game Studio', 'Publish', 'Docs']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(SECTIONS.map((s) => DEFAULT_URLS[s.id]));
    expect(links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)).toEqual(['Game Studio']);
    expect(host.querySelector('.softn-bar-mark')?.textContent).toBe('SoftN');
    expect(host.querySelector('.softn-bar-here')?.textContent).toBe('Game Studio');
    expect([...menu().querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([...links.map((a) => a.getAttribute('href')), DEFAULT_URLS.repo]);
    expect(host.querySelector('.softn-bar-repo')?.getAttribute('aria-label')).toBe('SoftN on GitHub');
  });

  it('is the list the guides are generated with', () => {
    const { site } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../../docs/content/softn-docs.json'), 'utf8'));
    expect([...site.products, { label: site.labels.docsShort, href: site.basePath, line: site.labels.docsLine }]).toEqual(
      SECTIONS.map((s) => ({ label: s.label, href: DEFAULT_URLS[s.id], line: s.line }))
    );
  });
});

describe('ProductMenu', () => {
  it('closes on Escape, tells nothing else of it, and gives focus back to the button', () => {
    act(() => root.render(<ProductMenu current="apps" />));
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    menu().open = true;
    const link = menu().querySelectorAll('a')[2]!;
    link.focus();
    act(() => void link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(menu().open).toBe(false);
    expect(document.activeElement).toBe(button());
    expect(heard).not.toHaveBeenCalled();
    // Closed, Escape is the page's again.
    act(() => void button().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(heard).toHaveBeenCalledOnce();
    document.removeEventListener('keydown', heard);
  });

  it('closes on a press outside, with focus back on the button unless something else took it', async () => {
    act(() => root.render(<><ProductMenu /><p>Page</p><button type="button">Other</button></>));
    const other = host.querySelector('button')!;
    menu().open = true;
    menu().querySelector('a')!.focus();
    press(menu().querySelector('a')!);
    expect(menu().open).toBe(true);
    // Safari focuses what is around a link that is pressed.
    host.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(menu().open).toBe(true);
    press(host.querySelector('p')!);
    (document.activeElement as HTMLElement).blur();
    await frame();
    expect(menu().open).toBe(false);
    expect(document.activeElement).toBe(button());

    menu().open = true;
    menu().querySelector('a')!.focus();
    press(other);
    other.focus();
    await frame();
    expect(menu().open).toBe(false);
    expect(document.activeElement).toBe(other);
  });

  it('closes when Tab leaves it', () => {
    act(() => root.render(<><ProductMenu /><button type="button">Next</button></>));
    menu().open = true;
    act(() => host.querySelector('button')!.focus());
    expect(menu().open).toBe(false);
    expect(document.activeElement?.textContent).toBe('Next');
  });

  it('starts with the front page where the logo opens it, and sends a desktop host its links', () => {
    const onNavigate = vi.fn();
    act(() => root.render(<ProductMenu current="game" withHome label="SoftN Game Studio menu" onNavigate={onNavigate} urls={{ apps: 'https://softn.com/apps' }}>SoftN Game Studio</ProductMenu>));
    expect(button().getAttribute('aria-label')).toBe('SoftN Game Studio menu');
    const [home, apps] = menu().querySelectorAll('a');
    expect(home!.getAttribute('href')).toBe('/');
    menu().open = true;
    act(() => apps!.click());
    expect(onNavigate).toHaveBeenCalledWith('https://softn.com/apps');
    expect(menu().open).toBe(false);
  });
});
