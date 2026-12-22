import { useEffect, useRef, useState } from 'react';
import { readDocumentTheme, resolveRuntimeBase, resolveWorkerUrl, useDemoPlayback } from '../home/useDemoPlayback';
import type { Demo, DemoGroup } from './demos';

/**
 * One demo running in the page: started and stopped, restarted, moved on to another file. A demo
 * that is being taken down finishes before the next one is put in its place, and it rests while it
 * is out of view.
 */
export function useInlineApp(group: DemoGroup, demo: Demo, autoPlay?: boolean) {
  const { stageRef, playing, setPlaying, handleRef, attach } = useDemoPlayback(autoPlay);
  const [run, setRun] = useState(0);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<{ missing: boolean; text: string } | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const turns = useRef({ last: 0 }).current;
  const previous = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    setReady(false);
    setStatus(null);
    setAsking(false);
    setError(null);
    const host = hostRef.current;
    if (!playing || !host) {
      handleRef.current = null;
      return;
    }
    let failed = false;
    const mine = ++turns.last;
    const controller = new AbortController();
    const { signal } = controller;
    const started = () => {
      if (signal.aborted || failed) return;
      setReady(true);
      setAsking(false);
      setStatus(null);
    };
    const fail = (reason: unknown) => {
      if (signal.aborted) return;
      failed = true;
      setReady(false);
      setAsking(false);
      setError({
        // What the container says of an add-on that is not there is for whoever runs the site.
        missing: (reason as { code?: unknown } | null)?.code === 'not-installed',
        text: (reason instanceof Error ? reason.message : String(reason)) || 'The add-on stopped.',
      });
    };

    const mounted = (async () => {
      await previous.current;
      if (signal.aborted) return undefined;
      host.textContent = '';
      const { mountSoftNContainer } = await import('@softn/container/mount');
      if (signal.aborted) return undefined;
      const workerUrl = resolveWorkerUrl();
      const container = await mountSoftNContainer(host, {
        source: `/examples/${demo.file}.softn`,
        runtimeUrl: resolveRuntimeBase(),
        ...(workerUrl ? { workerUrl } : {}),
        appId: group.storagePrefix + demo.id,
        signal,
        theme: readDocumentTheme(),
        permissionMode: 'deny',
        nestedApps: 'allow',
        persistStorage: true,
        extensionRuntime: {
          hostKind: 'softn',
          usageMode: 'personal-noncommercial',
          requireLicenseAcceptance: false,
          allowExperimental: demo.experimental,
          compactLicenseNotice: true,
          frameless: demo.frameless,
          ...group.extension,
        },
        onStatus: (next) => {
          if (signal.aborted || failed) return;
          setAsking(next.phase === 'awaiting-license');
          if (next.phase === 'ready') started();
          else if (next.message) setStatus(next.message);
        },
        onReady: started,
        onError: fail,
      });
      if (signal.aborted) return container;
      attach(container);
      started();
      return container;
    })();
    mounted.catch(fail);

    return () => {
      controller.abort();
      handleRef.current = null;
      previous.current = mounted
        .then((container) => container?.dispose())
        .then(() => undefined, () => undefined)
        .then(() => {
          // Only the last one to leave clears the box: by then it may hold the next demo.
          if (turns.last === mine) host.textContent = '';
        });
    };
  }, [attach, demo, group, handleRef, playing, run, turns]);

  useEffect(() => {
    if (!playing || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => handleRef.current?.setTheme?.(readDocumentTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [handleRef, playing]);

  return {
    stageRef, hostRef, playing, ready, error,
    /** What to say while it is not on screen yet; null when it is, or when it is asking something itself. */
    waiting: playing && !ready && !asking && !error ? status ?? `Opening ${demo.name}` : null,
    start: () => setPlaying(true),
    stop: () => setPlaying(false),
    restart: () => setRun((n) => n + 1),
  };
}
