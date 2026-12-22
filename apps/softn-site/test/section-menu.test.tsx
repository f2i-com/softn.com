// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Nav } from '../src/components/Nav';

it('keeps the list of sections open while one is pressed in Safari, which focuses what is around it', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  act(() => root.render(<Nav />));
  const menu = host.querySelector('details')!;
  menu.open = true;
  host.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(menu.open).toBe(true);
  host.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(menu.open).toBe(false);
  act(() => root.unmount());
  host.remove();
});
