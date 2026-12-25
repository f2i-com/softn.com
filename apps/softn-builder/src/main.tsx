import React from 'react';
import ReactDOM from 'react-dom/client';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
// The same look as softn.com, the runtime and Studio: one set of tokens, the
// same faces and the same product bar, from one package — bundled, so the
// builder still looks like itself offline. It is installable, and a PWA that
// falls back to Segoe UI is a different product on every machine.
import '@softn/brand/fonts';
import '@softn/brand/tokens.css';
import '@softn/brand/bar.css';
// The controls Builder has in common with Agent's editor.
import '@softn/editor-shared/workbench.css';
// Builder's own chrome on those tokens: focus, form controls, shared controls.
import './styles/builder.css';
import App from './App';
import { AppBoundary } from './components/AppBoundary';
import { startBlankProject } from './utils/newProject';
import { useProjectStore } from './stores/projectStore';
import { filesOfStoredSession } from './utils/openProject';
import { awaitZippGlue, awaitZippWasmSource, cacheUncontrolledZippEngine, configureZippTorchSource } from '@softn/core/authoring';
import { hostedEngineSource, hostedGlueSource, isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { keepPreviewEngines } from '@softn/editor-shared/keepPreviewEngines';
import zippSource from '../../../packages/@softn/core/wasm-zipp/SOURCE.json';

// In FormLogic the engine comes from the page that opened the Builder, which
// has downloaded and checked it already: one file for the whole site, and the
// Builder FormLogic installs carries no copy of its own. With it, the glue of
// the site's own ZIPP where FormLogic serves one, so the Builder runs the ZIPP
// the site has, which may be newer than the one it was built with.
if (isHostedEditor()) {
  document.title = "FormLogic · Builder";
  awaitZippWasmSource(hostedEngineSource(zippSource));
  // The site's torch package with its glue: the one built for its engine.
  awaitZippGlue(hostedGlueSource().then(site => {
    if (site?.torch) configureZippTorchSource(site.torch);
    return site ? site.glue : null;
  }));
} else if (import.meta.env.PROD && !import.meta.env.TAURI_ENV_PLATFORM) {
  // A project can start its first full preview before the editor's service worker takes control.
  cacheUncontrolledZippEngine('softn-full-engine');
  keepPreviewEngines();
}

// Prepare the empty workspace before React can mount a classic canvas. A link
// or a restored project can then replace it with the format in its manifest.
const agentRequested = !isHostedEditor() && !import.meta.env.TAURI_ENV_PLATFORM && window.top === window &&
  new URLSearchParams(location.search).get('agent') === '1';
// Not named as a component is: with one of its own this module would be one that hot
// reload runs again in place, and a second run is a second editor in the same page.
const agentPage = React.lazy(() => import('./BuilderAgent'));
const initialProject = useProjectStore.getState();
if (!agentRequested && !isHostedEditor() && initialProject.revision === 0 && !initialProject.isDirty && initialProject.projectFormat === 'ui') {
  startBlankProject();
}

const show = () => ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DndProvider backend={HTML5Backend}>
      <AppBoundary>
        {agentRequested ? <React.Suspense fallback={null}>{React.createElement(agentPage)}</React.Suspense> : <App />}
      </AppBoundary>
    </DndProvider>
  </React.StrictMode>
);
// The files of a large project are in the browser's database, and the page puts its session together at once.
const files = isHostedEditor() ? null : filesOfStoredSession();
if (files) void Promise.race([files, new Promise((resolve) => setTimeout(resolve, 15_000))]).finally(show);
else show();
