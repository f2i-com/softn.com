import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import App from '../src/App';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  document.documentElement.removeAttribute('data-softn-booting');
  document.documentElement.style.removeProperty('--softn-styles-ready');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Landing page CSS boot gate (FOUC prevention)', () => {
  it('paints the theme ground and hides pre-hydration #root children until CSS loads while keeping #boot SSR HTML intact', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    const css = fs.readFileSync(path.resolve(__dirname, '../src/styles.css'), 'utf8');

    expect(html).toContain("setAttribute('data-softn-booting', '1')");
    expect(html).toContain("removeAttribute('data-softn-booting')");
    expect(html).toContain("html[data-softn-booting='1'] #root > :not([role='alert'])");
    expect(html).toContain('visibility: hidden;');
    expect(html).toContain('var(--ink, #101317)');
    expect(html).toContain('var(--ink, #f4f6f9)');
    expect(html).toContain('data-softn-ssr="home"');
    expect(css).toContain('--softn-styles-ready: 1;');
  });

  it('reveals immediately on mount once --softn-styles-ready is active', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ categories: [], apps: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    document.documentElement.setAttribute('data-softn-booting', '1');
    document.documentElement.style.setProperty('--softn-styles-ready', '1');

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<App />));

    expect(document.documentElement.hasAttribute('data-softn-booting')).toBe(false);
  });

  it('keeps data-softn-booting set until --softn-styles-ready arrives', () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ categories: [], apps: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    document.documentElement.setAttribute('data-softn-booting', '1');

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<App />));

    expect(document.documentElement.hasAttribute('data-softn-booting')).toBe(true);

    document.documentElement.style.setProperty('--softn-styles-ready', '1');
    act(() => {
      vi.advanceTimersByTime(30);
    });

    expect(document.documentElement.hasAttribute('data-softn-booting')).toBe(false);
  });
});
