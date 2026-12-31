import React from 'react';
import ReactDOM from 'react-dom/client';
import { cacheUncontrolledZippEngine } from '@softn/core/web-host';
// The runtime's chrome wears the same look as the site, Studio and Builder:
// one set of tokens, the same faces and the same product bar. The apps it
// runs are unaffected — they bring their own themes.
import '@softn/brand/fonts';
import '@softn/brand/tokens.css';
import '@softn/brand/bar.css';
import '@softn/brand/picture.css';
import App from './App';

if (import.meta.env.PROD) cacheUncontrolledZippEngine('softn-full-engine');
// An offline install reads which scripts this page fetched (lib/keepLoadedScripts.ts). A browser lists
// 250 requests of a page by itself, which a shelf of pictures and an app with many files can pass.
performance.setResourceTimingBufferSize?.(2000);

// Keep component declarations out of the entry module. Fast Refresh otherwise
// imports this module again with a timestamp and the player mounts twice.
function initialView() {
  if (new URLSearchParams(window.location.search).get('preview') !== 'fieldnotes') return <App />;
  const LazyFieldnotesPreview = React.lazy(() =>
    import('./components/FieldnotesPreview').then((m) => ({ default: m.FieldnotesPreview }))
  );
  return (
    <React.Suspense fallback={null}>
      <LazyFieldnotesPreview />
    </React.Suspense>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{initialView()}</React.StrictMode>
);
