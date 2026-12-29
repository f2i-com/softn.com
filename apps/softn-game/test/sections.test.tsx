// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import postcss from 'postcss';
import { SECTIONS } from '@softn/brand';
import { THEME_KEY } from '@softn/brand/theme';
import { Editor } from '../src/Editor';
import { draft, draftKey, openEditor, scene, stubBrowser } from './editorHarness';

const mount = vi.hoisted(() => vi.fn());
vi.mock('@softn/container/mount', () => ({ mountSoftNContainer: mount }));

beforeEach(() => {
  stubBrowser();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mount.mockReturnValue(new Promise(() => {}));
  localStorage.setItem(draftKey, draft(scene('Harbour')));
  document.documentElement.dataset.theme = 'dark';
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
});
const bar = (host: HTMLElement) => host.querySelector<HTMLElement>('nav.softn-bar');

it('has the bar of the site over it, with the same links and its own marked', async () => {
  const editor = await openEditor();
  const links = [...bar(editor.host)!.querySelectorAll('.softn-bar-links a')];
  expect(links.map(link => link.textContent)).toEqual(SECTIONS.map(section => section.label));
  expect(links.filter(link => link.getAttribute('aria-current') === 'page').map(link => link.textContent)).toEqual(['Game Studio']);
  expect(bar(editor.host)!.compareDocumentPosition(editor.host.querySelector('main')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  // One way there, not two: the logo and its menu are not in the toolbar as well.
  expect(editor.host.querySelector('header :is(.brand, details)')).toBeNull();
  await editor.click('Project menu');
  expect([...editor.host.querySelectorAll('.file-actions a')].map(a => a.textContent)).toEqual(['Game Studio guide']);
  // The keyboard gets past the bar in one step.
  expect(editor.host.querySelector('a, button')!.className).toBe('skip');
  await editor.close();
});

it('changes the theme from the bar and keeps the choice for the whole site', async () => {
  const editor = await openEditor();
  await act(async () => bar(editor.host)!.querySelector<HTMLElement>('.softn-theme-toggle')!.click());
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(localStorage.getItem(THEME_KEY)).toBe('light');
  await editor.close();
});

it('shows only the logo inside another editor, which has its own way there', async () => {
  const { port1, port2 } = new MessageChannel();
  const editor = await openEditor({ initial: scene('From Builder'), connection: { host: 'Builder', port: port1 } });
  expect(bar(editor.host)).toBeNull();
  expect(editor.host.querySelector('header .brand')).not.toBeNull();
  await editor.close();
  port1.close();
  port2.close();
});

it('gives the bar’s place to a game that plays, and brings it back', async () => {
  const editor = await openEditor();
  await editor.click('Play');
  expect(editor.host.querySelector('main.playing')).not.toBeNull();
  expect(bar(editor.host)).toBeNull();
  expect(editor.host.querySelector('header .brand')).not.toBeNull();
  await editor.click('Stop');
  expect(bar(editor.host)).not.toBeNull();
  await editor.close();
});

it('has the way back in the project menu where the window is too low for the bar', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-height: 540px)', addEventListener() {}, removeEventListener() {} }));
  // The same height in the styles, which leave the bar out.
  expect(css('style.css')).toMatch(/@media \(max-height: 540px\) \{\s*\.softn-bar \{ display: none \}/);
  const editor = await openEditor();
  await editor.click('Project menu');
  expect([...editor.host.querySelectorAll('.file-actions a')].map(a => a.textContent)).toEqual(['Game Studio guide', 'SoftN home']);
  await editor.close();
});

it('has the bar when the editor has stopped', async () => {
  const failed = Object.assign(new Editor({}), { state: { failure: 'Lost' } }).render();
  const { renderToStaticMarkup } = await import('react-dom/server');
  expect(renderToStaticMarkup(failed)).toMatch(/class="softn-bar".*Lost/s);
});

const src = join(import.meta.dirname, '../src');
const css = (name: string) => readFileSync(join(src, name), 'utf8').replaceAll('\r\n', '\n');
it('says nothing of the bar’s own links and buttons in its styles', async () => {
  const editor = await openEditor();
  const parts = [bar(editor.host)!, ...bar(editor.host)!.querySelectorAll('*')], reached: string[] = [];
  const classes = new Set(parts.flatMap(part => [...part.classList]));
  let rules = 0;
  for (const name of readdirSync(src).filter(name => name.endsWith('.css'))) {
    postcss.parse(css(name)).walkRules(rule => {
      if (rule.parent?.type === 'atrule' && /keyframes/.test((rule.parent as postcss.AtRule).name)) return;
      for (const selector of rule.selectors) {
        rules++;
        // As if everything were pointed at, pressed and focused.
        const plain = selector.replace(/::[\w-]+/g, '').replace(/:not\((:disabled|:focus)\)|:(hover|focus-visible|focus-within|focus|active|disabled)\b/g, '');
        if (/^(\*|:root|\.softn-bar)/.test(plain)) continue;
        // Most end in a class that the bar does not have.
        const last = plain.replace(/\([^()]*\)|\[[^\]]*\]/g, '').split(/[\s>+~]+/).at(-1)!;
        if ((last.match(/\.[\w-]+/g) ?? []).some(own => !classes.has(own.slice(1)))) continue;
        if (parts.some(part => part.matches(plain))) reached.push(name + ': ' + selector);
      }
    });
  }
  expect(rules).toBeGreaterThan(900);
  expect(reached).toEqual([]);
  await editor.close();
});
