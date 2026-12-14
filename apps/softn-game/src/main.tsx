import { createRoot } from 'react-dom/client';
import '@softn/brand/fonts';
import { App } from './App';
import { validateProject } from '@softn/game';
import { examples } from './examples';
import './style.css';
import './workspace.css';
import './examples.css';

const root = createRoot(document.getElementById('root')!);
if (window.parent !== window && new URLSearchParams(location.search).has('studio')) {
  // Never expose the device's standalone draft to an embedded session.
  const studio = new URL(location.origin);
  if (import.meta.env.DEV && studio.port === '1425') studio.port = '1423';
  const connect = (event: MessageEvent) => {
    if (event.source !== parent || (event.origin !== location.origin && event.origin !== studio.origin)
        || event.data?.type !== 'softn:edit-game' || !event.ports[0]) return;
    window.removeEventListener('message', connect);
    const connection = event.ports[0];
    try {
      root.render(<App connection={connection} initial={validateProject(event.data.project)} />);
    } catch (error) {
      connection.postMessage({ type: 'error', message: String(error) });
    }
  };
  window.addEventListener('message', connect);
} else if (window.parent === window && new URLSearchParams(location.search).has('example')) {
  // A link can name a bundled example, never an arbitrary script or URL.
  const id = new URLSearchParams(location.search).get('example');
  const sample = examples.find(item => item.name.toLowerCase().replaceAll(' ', '-') === id);
  const unavailable = () => root.render(<div className="starter-status" role="alert">
    This example could not be opened. <a href={location.pathname}>Open Game Studio</a>
  </div>);
  if (sample && id) {
    root.render(<div className="starter-status" role="status">Loading {sample.name}…</div>);
    sample.load().then(project => root.render(<App initial={validateProject(project)} example={id}/>)).catch(unavailable);
  } else unavailable();
} else {
  root.render(<App/>);
}
