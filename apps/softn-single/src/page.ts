/**
 * Zero-React runtime for a page of a site: what `softn.js` loads when a site's own
 * `index.html` names it. The page is the app; this mounts the React-free container
 * shell directly in place of what the browser was given.
 */
import { adoptHeadMetas, pageHeadMetas } from '@softn/single-shell/headMetas';

interface PageBoot {
  pageUrl: string;
  runtimeScripts: string[];
  runtimeBase?: string;
}

declare global {
  interface Window {
    __softnPage?: PageBoot;
    __softnPageBooted?: boolean;
  }
}

async function boot(): Promise<void> {
  if (window.__softnPageBooted) return;
  window.__softnPageBooted = true;
  const written = document.querySelector('plaintext');
  if (written?.textContent) adoptHeadMetas(pageHeadMetas(written.textContent));
  const page = {
    ...(window.__softnPage ?? { pageUrl: location.href, runtimeScripts: [] }),
    documentUrl: location.href,
  };
  const shell = await import('./page-shell');
  if (document.readyState === 'loading' || !document.body) {
    await new Promise<void>((resolve) => {
      document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
    });
  }
  document.body.replaceChildren();
  const root = document.createElement('div');
  root.id = 'root';
  document.body.appendChild(root);
  document.documentElement.removeAttribute('data-softn-page-loading');
  const runtimeBase =
    window.__softnPage?.runtimeBase ??
    (typeof import.meta.url === 'string' ? new URL('./', import.meta.url).href : undefined);
  shell.mountPageApp(root, page, runtimeBase);
}

void boot().catch((error: unknown) => {
  console.error('[SoftN] Page runtime could not load:', error);
  document.documentElement.removeAttribute('data-softn-page-loading');
  if (document.body) {
    const box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText =
      'min-height:100dvh;box-sizing:border-box;padding:24px;display:grid;place-content:center;justify-items:center;gap:12px;text-align:center;font:15px/1.55 system-ui;background:#101317;color:#f2f0ec';
    const msg = document.createElement('p');
    msg.textContent = 'This page could not load. Please reload to try again.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Reload';
    btn.style.cssText =
      'padding:10px 20px;border-radius:8px;border:1px solid #f2f0ec;background:#f2f0ec;color:#101317;font:600 14px/1 system-ui;cursor:pointer';
    btn.addEventListener('click', () => location.reload());
    box.append(msg, btn);
    document.body.replaceChildren(box);
  }
});

export {};
