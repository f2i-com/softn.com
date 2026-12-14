import { useCallback, useEffect, useRef, useState } from 'react';
import type { SoftNContainerHandle } from '@softn/container/mount';

// Observe the stage itself. On a phone the heading and app picker can take
// up an entire screen before the first pixel of the demo is visible.
export function useDemoVisibility() {
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  useEffect(() => {
    if (!stage || typeof IntersectionObserver === 'undefined') return;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
    let inView = false;
    const update = () => {
      setVisible(inView && !document.hidden);
      setAutomatic(!motion?.matches && !connection?.saveData);
    };
    const observer = new IntersectionObserver(entries => {
      const last = entries[entries.length - 1];
      inView = last.isIntersecting && last.intersectionRatio >= 0.1;
      update();
    }, { threshold: [0, 0.1] });
    observer.observe(stage);
    document.addEventListener('visibilitychange', update);
    motion?.addEventListener?.('change', update);
    connection?.addEventListener?.('change', update);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
      motion?.removeEventListener?.('change', update);
      connection?.removeEventListener?.('change', update);
    };
  }, [stage]);
  return { stageRef: setStage, visible, automatic };
}

type DemoHandle = Pick<SoftNContainerHandle, 'setActive' | 'setTheme'>;

export function useDemoPlayback(autoPlay?: boolean) {
  const { stageRef, visible, automatic } = useDemoVisibility();
  // undefined means waiting for the first automatic start. Stop is sticky.
  const [started, setPlaying] = useState(autoPlay);
  const handleRef = useRef<DemoHandle | null>(null);
  const active = visible || typeof IntersectionObserver === 'undefined';
  const activeRef = useRef(active);

  useEffect(() => {
    if (started !== undefined || !visible || !automatic || typeof Worker === 'undefined') return;
    // Don't boot every runtime when following an anchor past the showcases.
    const timer = window.setTimeout(() => setPlaying(true), 180);
    return () => window.clearTimeout(timer);
  }, [started, visible, automatic]);

  useEffect(() => {
    activeRef.current = active;
    handleRef.current?.setActive(active);
  }, [active]);

  const attach = useCallback((mounted: DemoHandle) => {
    handleRef.current = mounted;
    // A slow download can finish after the visitor has already scrolled away.
    if (!activeRef.current) mounted.setActive(false);
  }, []);
  return { stageRef, playing: started === true, setPlaying, handleRef, attach };
}

export function readDocumentTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export function resolveRuntimeBase(): string {
  const configured = import.meta.env.VITE_SOFTN_CONTAINER_RUNTIME;
  const raw =
    configured && configured.trim()
      ? configured.endsWith('/')
        ? configured
        : `${configured}/`
      : '/assets/container-runtime/';
  if (raw.startsWith('/')) return raw;
  const base = (import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/');
  return `${base}${raw}`;
}

export function resolveWorkerUrl(): string | undefined {
  const workerName = import.meta.env.VITE_SOFTN_CONTAINER_WORKER;
  if (!workerName || !workerName.trim()) return undefined;
  const raw = workerName.startsWith('/')
    ? workerName
    : `${(import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/')}${workerName}`;
  if (typeof document === 'undefined') return raw;
  try {
    return new URL(raw, document.baseURI).href;
  } catch {
    return raw;
  }
}
