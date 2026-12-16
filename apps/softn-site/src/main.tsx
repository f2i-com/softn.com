import React from 'react';
import ReactDOM from 'react-dom/client';

// The look is shared with the runtime, Studio and Builder: the faces, the
// tokens and the product bar all come from one package, imported here ahead
// of the site's own styles so those can build on them.
import '@softn/brand/fonts';
import '@softn/brand/tokens.css';
import '@softn/brand/bar.css';

import './styles.css';
import App from './App';

// Management must be a direct navigation with the server's private-page
// headers. Never enter it via the public SPA router or a forwarded 404 URL.
const management = /^\/agent\/?$/.test(window.location.pathname);
const AgentPage = React.lazy(() => import('./pages/AgentPage'));

function sameOriginPath(value: string | null): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value, window.location.href);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.pathname.startsWith('//')) return null;
  return url.pathname + url.search + url.hash;
}

// Restore the original path when a static host (e.g. GitHub Pages 404.html)
// forwards deep links like /apps, /app/<slug>, or /publish via ?softn-restore=.
(function restoreForwardedPath() {
  if (management) return;
  const params = new URLSearchParams(window.location.search);
  const forwarded = sameOriginPath(params.get('softn-restore'));
  if (!forwarded) return;
  try {
    window.history.replaceState(null, '', forwarded);
  } catch {
    // Embedded or restricted contexts may disallow replaceState.
  }
})();

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from index.html');

// Capture SSR route marker before React replaces `#root`'s children during initial mount.
const ssrKind = root.querySelector('[data-softn-ssr]')?.getAttribute('data-softn-ssr');
if (ssrKind) {
  document.documentElement.dataset.softnSsr = ssrKind;
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    {management ? <React.Suspense fallback={null}><AgentPage /></React.Suspense> : <App />}
  </React.StrictMode>
);
