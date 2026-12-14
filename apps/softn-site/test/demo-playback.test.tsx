import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDemoPlayback } from '../src/components/home/useDemoPlayback';

let observe: (visible: boolean) => void;
const host = document.createElement('div');
const setActive = vi.fn();
const connection = Object.assign(new EventTarget(), { saveData: false });
const original = Object.getOwnPropertyDescriptor(navigator, 'connection');
let root: ReturnType<typeof createRoot>;

function Fixture({ downloaded = true }: { downloaded?: boolean }) {
  const { stageRef, playing, setPlaying, attach, handleRef } = useDemoPlayback();
  useEffect(() => {
    if (!playing || !downloaded) return;
    attach({ setActive, setTheme: () => {} });
    return () => { handleRef.current = null; };
  }, [playing, downloaded, handleRef, attach]);
  return <div ref={stageRef}>
    <button onClick={() => setPlaying(!playing)}>{playing ? 'Stop' : 'Start'}</button>
  </div>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
      observe = visible => callback([{ isIntersecting: visible, intersectionRatio: visible ? .85 : 0 }]);
    }
    observe() {}
    disconnect() {}
  });
  connection.saveData = false;
  Object.defineProperty(navigator, 'connection', { configurable: true, value: connection });
  setActive.mockReset();
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (original) Object.defineProperty(navigator, 'connection', original);
  else Reflect.deleteProperty(navigator, 'connection');
});

function scroll(visible: boolean, dwell = 250) {
  act(() => observe(visible));
  act(() => { vi.advanceTimersByTime(dwell); });
}

it('ignores a fast scroll, pauses a late mount and respects Stop after scrolling back', () => {
  act(() => root.render(<Fixture downloaded={false} />));
  scroll(true, 50);
  scroll(false);
  expect(host.textContent).toBe('Start');
  scroll(true);
  expect(host.textContent).toBe('Stop');
  scroll(false);
  act(() => root.render(<Fixture />));
  expect(setActive).toHaveBeenLastCalledWith(false);
  scroll(true);
  expect(setActive).toHaveBeenLastCalledWith(true);
  act(() => host.querySelector('button')!.click());
  scroll(false);
  scroll(true);
  expect(host.textContent).toBe('Start');
});

it('keeps data-saving visits manual but allows explicit starts', () => {
  connection.saveData = true;
  act(() => root.render(<Fixture />));
  scroll(true);
  expect(host.textContent).toBe('Start');
  act(() => host.querySelector('button')!.click());
  expect(host.textContent).toBe('Stop');
});
