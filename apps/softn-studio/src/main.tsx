import React from 'react';
import ReactDOM from 'react-dom/client';

// The same look as softn.com, the runtime and Builder: one set of tokens, the
// same faces and the same product bar, from one package — self-hosted, because
// an app that installs and runs offline should not need a font CDN to render
// its own chrome.
import '@softn/brand/fonts';
import '@softn/brand/tokens.css';
import '@softn/brand/bar.css';
import '@softn/brand/make-box.css';
import '@softn/editor-shared/workbench.css';
import './styles/studio.css';
import './styles/editor.css';
import './styles/ai-setup.css';
import './styles/start.css';

import App from './App';
import { isNarratorInline } from './lib/narratorInline';
import { AppBoundary } from './components/common/AppBoundary';
import { PWAPrompt } from './components/common/PWAPrompt';
import { awaitZippGlue, awaitZippWasmSource, cacheUncontrolledZippEngine, configureZippTorchSource } from '@softn/core/authoring';
import { hostedEngineSource, hostedGlueSource, isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { keepPreviewEngines } from '@softn/editor-shared/keepPreviewEngines';
import zippSource from '../../../packages/@softn/core/wasm-zipp/SOURCE.json';

// In FormLogic the engine comes from the page that opened Studio, which has
// downloaded and checked it already: one file for the whole site, and the
// Studio FormLogic installs carries no copy of its own. With it, the glue of
// the site's own ZIPP where FormLogic serves one, so Studio runs the ZIPP the
// site has, which may be newer than the one it was built with.
if (isHostedEditor()) {
  if (isNarratorInline()) {
    document.documentElement.setAttribute('data-narrator-inline', '');
    document.documentElement.setAttribute('data-theme', 'light');
    document.title = 'Narrator project designer';
  } else {
    document.title = 'FormLogic · Agent';
  }
  awaitZippWasmSource(hostedEngineSource(zippSource));
  // The site's torch package with its glue: the one built for its engine.
  awaitZippGlue(hostedGlueSource().then(site => {
    if (site?.torch) configureZippTorchSource(site.torch);
    return site ? site.glue : null;
  }));
} else if (import.meta.env.PROD) {
  // A project can start its first full preview before the editor's service worker takes control.
  cacheUncontrolledZippEngine('softn-full-engine');
  keepPreviewEngines();
}


ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppBoundary>
      <App />
      <PWAPrompt />
    </AppBoundary>
  </React.StrictMode>,
);
