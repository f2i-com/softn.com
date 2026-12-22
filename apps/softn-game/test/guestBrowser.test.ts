// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { unsupported } from '../src/unsupported';

afterEach(() => {
  vi.doUnmock('three');
  vi.resetModules();
});

it('says what to do in a browser that cannot draw a game', async () => {
  document.body.innerHTML = '<div id="loading"><b>Fox</b><span id="loading-text">Loading…</span></div>';
  await import('../src/guestBrowser');
  expect(document.getElementById('loading-text')!.textContent).toBe('Loading…');
  vi.resetModules();
  // What SoftN hands an app where a worker has no OffscreenCanvas.
  vi.doMock('three', () => ({ Quaternion: undefined }));
  await expect(import('../src/guestBrowser')).rejects.toThrow(unsupported);
  expect(document.getElementById('loading-text')!.textContent).toBe(unsupported);
});
