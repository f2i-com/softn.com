// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { act } from 'react';
import { THEME_KEY } from '@softn/brand/theme';
import { stubBrowser } from './editorHarness';

// No bar, so no switch that listens: as inside Builder, or while a game plays.
vi.mock('../src/Editor', () => ({ Editor: () => null }));

it('follows a theme chosen in another tab, or in the page around it', async () => {
  stubBrowser();
  document.documentElement.dataset.theme = 'dark';
  document.body.innerHTML = '<div id="root"></div>';
  await act(async () => { await import('../src/main'); });
  localStorage.setItem(THEME_KEY, 'light');
  dispatchEvent(new StorageEvent('storage', { key: THEME_KEY }));
  expect(document.documentElement.dataset.theme).toBe('light');
});
