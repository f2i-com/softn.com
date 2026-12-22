import { createRoot } from 'react-dom/client';
import '@softn/brand/fonts';
import '@softn/brand/menu.css';
import { Editor } from './Editor';
import { editorHost } from './editorHost';
import { validateProject } from '@softn/game';
import { examples } from './examples';
import { handoffIdFrom } from '@softn/bundle-format/handoff';
import { openHandedOver } from './handedOver';
import './style.css';
import './workspace.css';
import './examples.css';
import './stage.css';
import './touch.css';

const root = createRoot(document.getElementById('root')!);
const url = new URL(location.href);
const host = editorHost(url, import.meta.env.DEV);
if (window.parent !== window && host) {
  const connect = (event: MessageEvent) => {
    if (event.source !== window.parent || !host.accepts(event.origin)
        || event.data?.type !== 'softn:edit-game' || !event.ports[0]) return;
    window.removeEventListener('message', connect);
    const port = event.ports[0];
    try {
      root.render(<Editor connection={{ host: host.name, port }} initial={validateProject(event.data.project)} />);
    } catch (error) {
      port.postMessage({ type: 'error', message: String(error) });
    }
  };
  window.addEventListener('message', connect);
} else if (window.parent !== window) {
  // Never load a standalone or example draft in an unrecognised frame.
  root.render(<div className="starter-status">
    <a href={location.pathname} target="_blank" rel="noreferrer">Open Game Studio in a new tab</a>
  </div>);
} else if (url.searchParams.has('example')) {
  // A link can name a bundled example, never an arbitrary script or URL.
  const id = url.searchParams.get('example');
  const sample = examples.find(item => item.name.toLowerCase().replaceAll(' ', '-') === id);
  const unavailable = () => root.render(<div className="starter-status" role="alert">
    This example could not be opened. <a href={location.pathname}>Open Game Studio</a>
  </div>);
  if (sample && id) {
    root.render(<div className="starter-status" role="status">Loading {sample.name}…</div>);
    sample.load().then(project => root.render(<Editor initial={validateProject(project)} example={id}/>)).catch(unavailable);
  } else unavailable();
} else if (handoffIdFrom(location.search, 'game').opened) {
  void openHandedOver(page => root.render(page), file => root.render(<Editor open={file}/>));
} else {
  root.render(<Editor/>);
}
