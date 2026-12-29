/** Connects a running app with the others: what it uses of them, and what they use of it. */
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AskedConnection, ConnectionBroker } from './broker';
import { getCachedAppByOrigin, type CachedApp } from '../lib/appCache';
import type { RunningApp } from './answering';

const AskConnection = lazy(() => import('./ConnectionDialog').then((all) => ({ default: all.AskConnection })));
const ConnectionList = lazy(() => import('./ConnectionDialog').then((all) => ({ default: all.ConnectionList })));

const OPEN_WAIT_MS = 5_000;

/** Whether the manifest speaks of connections at all. What it says is read with the rest (./broker). */
export function connects(manifest: Record<string, unknown> | null | undefined, which: 'uses' | 'offers'): boolean {
  const said = manifest?.connections;
  const list = said && typeof said === 'object' ? (said as Record<string, unknown>)[which] : undefined;
  return Array.isArray(list) && list.length > 0;
}

export function useConnections({ app, appName, manifest, online, running, listOpen, onCloseList }: {
  /** The app's identity. */
  app: string;
  appName: string;
  manifest: Record<string, unknown> | null;
  online: boolean;
  /** What the running app's backend is asked through, for the apps that use it. */
  running(): RunningApp;
  listOpen: boolean;
  onCloseList(): void;
}): {
  backendCall?: (action: string, input: Record<string, unknown>) => Promise<unknown>;
  dialog: React.ReactElement | null;
  /** Whether it may start: not while a copy of it that answers another app has its databases. */
  ready: boolean;
} {
  // What the app asks for, one question after the other: a new one never takes the place of the one that is read.
  const [asked, setAsked] = useState<readonly { key: number; asked: AskedConnection; answer(app: CachedApp | null): void }[]>([]);
  const questions = useRef(0);
  const uses = connects(manifest, 'uses');
  const offers = connects(manifest, 'offers');
  const broker = useRef<Promise<ConnectionBroker> | null>(null);

  const start = useCallback((): Promise<ConnectionBroker> => (broker.current ??= (async () => {
    const [{ ConnectionBroker }, provider] = await Promise.all([import('./broker'), import('./provider')]);
    return new ConnectionBroker({ origin: app, name: appName, manifest, ...await provider.historyOf(app) }, {
      ...provider, getCachedAppByOrigin,
      ask: (question, signal) => new Promise((resolve) => {
        const key = ++questions.current;
        const done = (chosen: CachedApp | null) => { setAsked((all) => all.filter((one) => one.key !== key)); resolve(chosen); };
        signal.addEventListener('abort', () => done(null), { once: true });
        setAsked((all) => [...all, { key, asked: question, answer: done }]);
      }),
    });
  })()), [app, appName, manifest]);

  useEffect(() => {
    if (!uses) return;
    // What it had still to send is sent now that it is open.
    void start().catch(() => {});
    return () => {
      void broker.current?.then((one) => one.dispose(), () => {});
      broker.current = null;
    };
  }, [uses, start]);

  const [open, setOpen] = useState<string>();
  useEffect(() => {
    if (!offers) return;
    let over = false, end = (): void => {};
    const go = (): void => { if (!over) setOpen(app); };
    // A copy that is stuck does not keep the person out. Its next save is the one that is refused, or theirs, and they are told.
    const late = setTimeout(go, OPEN_WAIT_MS);
    void import('./hold').then(({ whileOpen }) => { if (!over) end = whileOpen(app, go); }, go);
    return () => { over = true; clearTimeout(late); setOpen(undefined); end(); };
  }, [offers, app]);

  const latest = useRef(running);
  latest.current = running;
  useEffect(() => {
    if (!offers) return;
    let over = false, end = (): void => {};
    // Until it answers, an app that asks is told this one is open and does not, and asks again.
    void import('./answering').then(({ whileAnswering, answerFrom }) => {
      if (!over) end = whileAnswering(app, (request) => answerFrom(latest.current(), request));
    }, () => {});
    return () => { over = true; end(); };
  }, [offers, app]);

  const backendCall = useMemo(() => (uses ? async (action: string, input: Record<string, unknown>) => {
    try {
      return await (await start()).call(action, input);
    } catch (error) {
      broker.current = null;
      return { error: error instanceof Error ? error.message : String(error), code: 'wrong' };
    }
  } : undefined), [uses, start]);

  const [question] = asked;
  const dialog = question ? <Suspense fallback={null}><AskConnection key={question.key} appName={appName} online={online} asked={question.asked} onAnswer={question.answer} /></Suspense>
    : listOpen ? <Suspense fallback={null}><ConnectionList app={app} appName={appName} onClose={onCloseList} /></Suspense> : null;
  return { backendCall, dialog, ready: !offers || open === app };
}
