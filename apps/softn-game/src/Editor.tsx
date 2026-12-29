import { Component, type ComponentProps } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { App } from './App';
import { projectJson } from './projectFile';
import { download, OpenProject } from './projectState';
import { SiteBar } from './SiteBar';

/** Keep the work within reach when the editor itself fails. React removes a
 * tree that throws, and an empty page has nothing left to save from. */
export class Editor extends Component<ComponentProps<typeof App>, { failure?: string }> {
  state: { failure?: string } = {};
  // The editor keeps this at the last project it showed.
  project: ComponentProps<typeof OpenProject.Provider>['value'] = {};

  static getDerivedStateFromError(error: unknown) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch() {
    this.props.connection?.port.postMessage({ type: 'error', message: 'Game Studio stopped. ' + this.state.failure });
  }

  render() {
    const { failure } = this.state;
    const { connection } = this.props;
    if (failure === undefined) {
      return <OpenProject.Provider value={this.project}><App {...this.props}/></OpenProject.Provider>;
    }
    const { current } = this.project;
    return <>{!connection && <SiteBar/>}<div className="starter-status editor-failure" role="alert">
      <p>Game Studio stopped because of an error.</p>
      <p>{failure}</p>
      <p>{connection ? 'Download the project to keep your edits, then close this editor in ' + connection.host + '.' :
        'Download the project to keep a copy, then reload.'}</p>
      <div className="actions">
        {current && <button className="play" onClick={() => download(current.name + '.game.json', projectJson(current))}>
          <Download/>Download project</button>}
        {!connection && <button onClick={() => location.reload()}><RefreshCw/>Reload</button>}
      </div>
    </div></>;
  }
}
