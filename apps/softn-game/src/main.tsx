import type { ComponentProps, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@softn/brand/fonts';
import '@softn/brand/tokens.css';
import '@softn/brand/bar.css';
import { subscribeTheme } from '@softn/brand/theme';
import { Editor } from './Editor';
import { editorHost } from './editorHost';
import { validateProject } from '@softn/game';
import { examples } from './examples';
import { handoffIdFrom } from '@softn/bundle-format/handoff';
import { openHandedOver } from './handedOver';
import { loadFiles, namesFiles, sweepFiles } from './fileStore';
import { workspaceKey } from './projectState';
import { SiteBar } from './SiteBar';
import './theme.css';
import './style.css';
import './workspace.css';
import './examples.css';
import './stage.css';
import './assets.css';
import './touch.css';

const root = createRoot(document.getElementById('root')!);
/** What stands where the editor will: the way to the rest of the site is there already. */
const show = (page: ReactNode) => root.render(<><SiteBar/>{page}</>);
// Also without the bar, inside Builder and while a game plays: another tab, or Builder, may change the theme.
subscribeTheme(() => {});
const url = new URL(location.href);
/** Open the editor once the files its draft names are at hand. */
async function edit(props: ComponentProps<typeof Editor> = {}) {
  let text: string | null = null;
  try { text = localStorage.getItem(props.example ? workspaceKey + '.' + props.example : workspaceKey); } catch { /* The editor starts without a store. */ }
  if (namesFiles(text)) {
    show(<div className="starter-status" role="status">Loading your game…</div>);
    await loadFiles(text);
  }
  root.render(<Editor {...props}/>);
  void sweepFiles(workspaceKey);
}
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
  const unavailable = () => show(<div className="starter-status" role="alert">
    This example could not be opened. <a href={location.pathname}>Open Game Studio</a>
  </div>);
  if (sample && id) {
    show(<div className="starter-status" role="status">Loading {sample.name}…</div>);
    sample.load().then(project => edit({ initial: validateProject(project), example: id })).catch(unavailable);
  } else unavailable();
} else if (handoffIdFrom(location.search, 'game').opened) {
  void openHandedOver(show, file => void edit({ open: file }));
} else {
  void edit();
}
