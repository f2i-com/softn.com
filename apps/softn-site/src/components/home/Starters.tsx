import starters from '../../../../../examples/offline-web-apps/catalog.json';
import { exampleLinks } from '../../lib/examples';
import { ChangeMenu } from './ChangeMenu';
import { Picture } from './Picture';

/** The other way to make an app: take one that already works. The picture runs it, as "Run it" does. */
export function Starters() {
  return (
    <section className="band" id="offline-examples" aria-labelledby="try-it">
      <div className="wrap starters">
        <div>
          <h2 className="band-title" id="try-it">Or start from one that works</h2>
          <p className="band-sub">Each of these is a finished app. Run it, or open a copy and change it: tell an AI what you want, or edit its code yourself.</p>
        </div>
        <ul className="starter-list">
          {starters.map((app) => {
            const links = exampleLinks(`/examples/${app.file}.softn`, '/#offline-examples');
            return (
              <li key={app.id} className="starter">
                <Picture src={`/examples/${app.file}.webp`} width={620} height={465} />
                <div>
                  <h3>{app.name}</h3>
                  <p>{app.kind}</p>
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
    </section>
  );
}
