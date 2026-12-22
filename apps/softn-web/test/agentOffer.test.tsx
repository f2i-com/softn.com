/** @vitest-environment jsdom */
/**
 * A game that the browser cannot draw still runs without a picture, so the
 * runtime offers that where its publisher allows it, and keeps saying what a
 * person who came to play can do.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { webcrypto } from 'node:crypto';
import { createProject } from '@softn/game';
import { agentForProject } from '../../softn-game/src/agentProject';
import { unsupported } from '../../softn-game/src/unsupported';

const mounted = vi.hoisted(() => vi.fn());
vi.mock('@softn/runtime-shell/WebContainerView', () => ({
  WebContainerView(props: Record<string, unknown>) {
    mounted(props);
    return null;
  },
}));

import App from '../src/App';

let root: Root;
let container: HTMLDivElement;
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 0)); });
const panel = () => container.querySelector('.agent-panel');
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal('crypto', webcrypto);
  for (const level of ['error', 'warn', 'log', 'info'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  localStorage.clear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => {
  act(() => root.unmount());
  await settle();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

it.each([
  ['in an old browser', '[SoftN] Script startup error: sdk.js:2:573 — ' + unsupported, unsupported],
  ['without WebGL', 'Error: Graphics startup failed: Error creating WebGL context.', 'Graphics startup failed. WebGL 2 or WebGPU is unavailable.'],
])('offers a game without its picture %s', async (_, line, said) => {
  const bytes = zipSync({
    'manifest.json': strToU8(JSON.stringify({ name: 'Woods', version: '1.0.0', engine: 2, main: 'index.html', agent: agentForProject({ ...createProject(), agent: true }) })),
    'index.html': strToU8('<canvas id="view"></canvas>'),
  });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Woods.softn')
    ? new Response(bytes as BodyInit, { headers: { 'content-type': 'application/octet-stream' } }) : new Response('{"ok":true,"apps":[],"page":1,"pages":1,"total":0}')));
  window.history.replaceState({}, '', '/?open=/Woods.softn');
  act(() => root.render(<App />));
  await vi.waitFor(async () => { await settle(); expect(panel()).toBeTruthy(); }, 20000);
  const { onConsole } = mounted.mock.lastCall![0] as { onConsole: (level: string, text: string) => void };
  await act(async () => onConsole('error', 'TypeError: score is undefined'));
  expect(panel()!.querySelector('form')).toBeNull();
  await act(async () => onConsole('error', line));
  expect(panel()!.querySelector('[role=status]')!.textContent).toBe(said);
  expect(panel()!.querySelector('form button')!.textContent).toBe('Start isolated simulation');
}, 30000);
