// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetLoadProgressForTests, trackLoad } from '../../core/src/runtime/load-progress';

vi.mock('@softn/core/web-host', async () => await import('../../core/src/runtime/load-progress'));
vi.mock('@softn/container/mount', () => ({ mountSoftNContainer: vi.fn(), startContainerAhead: vi.fn() }));
import { renderLoading, showDownload } from '../src/mountSingleApp';

const MB = 1024 * 1024;
beforeEach(() => vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] }));
afterEach(() => {
  resetLoadProgressForTests();
  vi.useRealTimers();
});

it('says how much of a large app has arrived, once it takes long enough to be asked about', () => {
  const loading = renderLoading(document.createElement('main'), 'Opening Maple…');
  const stop = showDownload(loading);
  const amount = loading.querySelector<HTMLElement>('.loading-amount')!;
  const bundle = trackLoad('maple', 'bundle', { total: 20 * MB });
  bundle.advance(3 * MB);
  vi.advanceTimersByTime(100);
  expect(amount.hidden).toBe(true);
  vi.advanceTimersByTime(700);
  bundle.advance(5 * MB);
  vi.advanceTimersByTime(100);
  expect(amount.hidden).toBe(false);
  expect(amount.textContent).toBe('8 of 20 MB');
  // The line that is read out does not change with it.
  expect(loading.querySelector('[role="status"]')!.textContent).toBe('Opening Maple…');
  bundle.finish();
  vi.advanceTimersByTime(100);
  expect(amount.hidden).toBe(true);
  stop();
  expect(loading.querySelector('.loading-amount')).toBeNull();
});

it('says nothing of a small app, or of one whose size is not known', () => {
  const loading = renderLoading(document.createElement('main'));
  showDownload(loading);
  const amount = loading.querySelector<HTMLElement>('.loading-amount')!;
  for (const total of [MB, undefined]) {
    const bundle = trackLoad(`of ${total}`, 'bundle', { total });
    vi.advanceTimersByTime(2000);
    bundle.advance(MB / 2);
    vi.advanceTimersByTime(100);
    expect(amount.hidden).toBe(true);
    bundle.finish();
  }
});
