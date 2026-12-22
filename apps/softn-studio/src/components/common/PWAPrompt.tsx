import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRegisterSW } from 'virtual:softn-pwa/react';
import { useNoticeSlot } from './NoticeSlot';
import { useCompilerOfflineNotice } from '@softn/editor-shared/useCompilerOfflineNotice';
import { useInstalled } from '../../lib/installed';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** How long something newly kept for offline use is named in the status bar. */
const NEWS_MS = 12_000;

/** Whether a dialog is over the page, watched only while there is a card that would have to wait for it. */
function useDialogOpen(watch: boolean): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!watch) return;
    const look = () => setOpen(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null);
    look();
    const observer = new MutationObserver(look);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'aria-modal'] });
    return () => observer.disconnect();
  }, [watch]);
  return watch && open;
}

/**
 * The service worker's three things to say: a new build is waiting (Reload
 * takes it), Agent is installed for offline use, and installing it for
 * offline use failed.
 *
 * Only what asks for something is drawn over the page: the update and the
 * failure. That Agent works offline is read out here and shown where it
 * covers nothing, in the status bar and on the start page
 * (lib/installed.ts): as a card, it lay for its first twelve seconds on Send,
 * on the plan's title or on the project under it.
 *
 * The registration hook (scripts/build/pwa.mjs) watches the waiting and the
 * installing worker itself — the one already installing when this tab
 * registers, as well as one that arrives later — and answers `needRefresh`
 * for a worker installed while a page is controlled (an update) and
 * `offlineReady` for one installed while none is (the first install). The
 * worker waits for SKIP_WAITING (registerType 'prompt'), so an update never
 * reloads the canvas out from under a design in progress.
 */
export const PWAPrompt: React.FC = () => {
  /** Why Agent could not be installed for offline use, until dismissed. */
  const [offlineFailure, setOfflineFailure] = useState<string | null>(null);
  const news = useInstalled((s) => s.news);
  const sayNews = useCallback((text: string) => useInstalled.setState({ news: text }), []);
  useCompilerOfflineNotice('studio', sayNews);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      // Installed on an earlier visit.
      if (registration.active) useInstalled.setState({ offline: true });
      // The first install, followed to its end. A worker thrown away before it was installed
      // did not finish keeping Studio's files (one did not download, or storage refused it),
      // and the hook says nothing of that. An update that fails leaves the installed build
      // working offline, so only a first install is followed.
      const followed = new WeakSet<ServiceWorker>();
      const followFirstInstall = (worker: ServiceWorker | null) => {
        if (!worker || followed.has(worker) || navigator.serviceWorker.controller) return;
        followed.add(worker);
        let installed = worker.state !== 'installing' && worker.state !== 'parsed';
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed') installed = true;
          else if (worker.state === 'redundant' && !installed) {
            setOfflineFailure('one of its files could not be downloaded or stored');
          }
        });
      };
      followFirstInstall(registration.installing);
      registration.addEventListener('updatefound', () => followFirstInstall(registration.installing));
    },
    onRegisterError(error) {
      setOfflineFailure(error instanceof Error && error.message ? error.message : 'the browser refused its service worker');
    },
  });

  useEffect(() => {
    if (offlineReady) useInstalled.setState({ offline: true });
  }, [offlineReady]);

  useEffect(() => {
    if (!news) return;
    const timer = window.setTimeout(() => useInstalled.setState({ news: null }), NEWS_MS);
    return () => window.clearTimeout(timer);
  }, [news]);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      // Chrome shows its own mini-infobar unless the event is cancelled, and
      // the event object is the only handle on the prompt, so it is kept.
      event.preventDefault();
      if (isStandalone()) return;
      // A prompt can only be shown once, so the offer goes either way.
      useInstalled.setState({ install: () => {
        useInstalled.setState({ install: null });
        void (event as BeforeInstallPromptEvent).prompt();
      } });
    };
    const onInstalled = () => useInstalled.setState({ install: null });
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleReload = useCallback(() => {
    // The worker only calls skipWaiting() when asked, and it takes over this
    // page once it activates; the hook reloads on that controller swap, which
    // is the cue that the new build is live and the reload will land on it.
    setNeedRefresh(false);
    void updateServiceWorker(true);
  }, [setNeedRefresh, updateServiceWorker]);

  // A screen with its controls along the bottom gives the cards a place in its own flow
  // (NoticeSlot); elsewhere they float in a corner, and never over a dialog: they wait for it.
  const slot = useNoticeSlot();
  const held = useDialogOpen(!slot && (offlineFailure !== null || needRefresh));

  const dock = (
    // Where the dock sits is in styles/start.css (.st-pwa-dock): it depends on what is under it.
    // In a page that has given it a place of its own, it stands there, in the page's flow.
    <div className={slot ? 'st-pwa-dock st-pwa-dock-inline' : 'st-pwa-dock'}>
      {/* Always in the page, so a screen reader hears what is put in it. */}
      <div role="status" className="st-visually-hidden">{news ?? (offlineReady ? 'Agent now works offline.' : '')}</div>
      {offlineFailure && !held && (
        <div role="alert" className="st-pwa-card">
          <span>Could not install SoftN Agent for offline use. {offlineFailure.replace(/[.\s]+$/, '')}. It still works while you are online; reload to try again.</span>
          <button type="button" onClick={() => setOfflineFailure(null)} className="st-icon-btn" aria-label="Dismiss">×</button>
        </div>
      )}
      {needRefresh && !held && (
        <div className="st-pwa-card">
          <span>Update ready</span>
          <button type="button" onClick={handleReload} className="st-btn st-btn-sm">Reload</button>
        </div>
      )}
    </div>
  );
  return slot ? createPortal(dock, slot) : dock;
};
