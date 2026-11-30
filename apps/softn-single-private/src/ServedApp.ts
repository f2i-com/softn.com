import {
  mountApplication,
  renderFailure,
  renderLoading,
  type RunnableApplication,
} from '@softn/single-shell/mount';
import { watchForStall } from '@softn/single-shell/stall';
import type { BootConfig } from './boot';
import { loadServedContainerApplication } from './loadContainer';

export function mountServedApp(root: HTMLElement, boot: BootConfig): () => void {
  const mainEl = document.createElement('main');
  mainEl.className = 'single-app';
  root.replaceChildren(mainEl);
  renderLoading(mainEl, boot.loadingText);

  const controller = new AbortController();
  const stall = watchForStall(controller);
  let active = true;
  let owned: RunnableApplication | null = null;
  let disposeApp: (() => void) | undefined;

  void loadServedContainerApplication(boot.endpoint, document.baseURI, controller.signal, stall.touch)
    .then((result) => {
      owned = result;
      if (!active) {
        result.assets.dispose();
        return;
      }
      document.title = result.config.title;
      disposeApp = mountApplication(mainEl, result);
    })
    .catch((error: unknown) => {
      if (!active) return;
      console.error('[SoftN] The application could not open:', error);
      renderFailure(mainEl, error);
    })
    .finally(() => stall.stop());

  return () => {
    active = false;
    controller.abort();
    stall.stop();
    disposeApp?.();
    owned?.assets.dispose();
  };
}
