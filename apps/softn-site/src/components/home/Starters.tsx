import starters from '../../../../../examples/offline-web-apps/catalog.json';
import { exampleLinks } from '../../lib/examples';
import { ChangeMenu } from './ChangeMenu';
import { Picture } from './Picture';

/** Three small apps whose code can be read in a sitting. The picture runs the app, as "Run it" does. */
export function Starters() {
  return (
    <div className="starters" id="offline-examples">
      <h3 id="try-it">Small apps to read and change</h3>
      <ul className="starter-list">
        {starters.map((app) => {
          const links = exampleLinks(`/examples/${app.file}.softn`, '/#offline-examples');
          return (
            <li key={app.id} className="starter">
              <Picture src={`/examples/${app.file}.webp`} width={620} height={465} />
              <div>
                <h4>{app.name}</h4>
                <p>{app.kind}, in {app.tag}</p>
                <div className="starter-links">
                  <a className="starter-run" href={links.runtime} aria-label={`Run it: ${app.name}`}>Run it</a>
                  <ChangeMenu name={app.name} links={[['studio', links.studio], ['builder', links.builder]]} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
