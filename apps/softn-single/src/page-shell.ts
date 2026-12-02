import { mountSingleApp } from '@softn/single-shell/mount';
import { loadPageContainerApplication, type PageSource } from '@softn/single-shell/loadContainer';
import '@softn/single-shell/style.css';

/** Mount the zero-React shell, loading the app from the page it is mounted on. */
export function mountPageApp(root: HTMLElement, page: PageSource, runtimeBase?: string): () => void {
  return mountSingleApp(root, {
    load: (signal, progress) => loadPageContainerApplication(page, signal, progress),
    ...(runtimeBase ? { runtimeBase } : {}),
  });
}
