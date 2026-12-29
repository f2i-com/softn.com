import { RUNTIME_EXTENSIONS_GUIDE_HREF } from '../../lib/guides';
import { Picture } from './Picture';

// Taken from the running demos by scripts/build/capture-format-pictures.mjs.
const pictures = import.meta.glob<string>('../../previews/formats/card-*.webp', { eager: true, import: 'default', query: '?url' });

/**
 * The files from other systems that SoftN also runs, one real screenshot each. The live demos are on
 * a page of their own, /runtimes. The ids are the ones those demos had here: links to them are out there.
 */
const FORMATS = [
  { id: 'flash-showcase', picture: 'flash', name: 'Flash', line: 'Old .swf games and animations play again.', href: '/runtimes?flash=brick-breaker#flash-showcase' },
  { id: 'office-bi-showcase', picture: 'excel', name: 'Excel', line: 'Change a number and the totals follow.', href: '/runtimes?officebi=office-excel-invoice#office-bi-showcase' },
  { id: undefined, picture: 'access', name: 'Access', line: 'Open the forms and records of a database.', href: '/runtimes?officebi=office-access-crm#office-bi-showcase' },
  { id: 'native-apps-showcase', picture: 'dotnet', name: '.NET', line: 'Use a small Windows program as it was built.', href: '/runtimes?native=dotnet-budget-studio#native-apps-showcase' },
  { id: undefined, picture: 'android', name: 'Android', line: 'Try an app from its .apk file.', href: '/runtimes?native=android-pocket-pulse#native-apps-showcase' },
];

export function Formats() {
  return (
    <section className="band" id="formats" aria-labelledby="formats-heading">
      <div className="wrap">
        <div className="band-head">
          <h2 className="band-title" id="formats-heading">Runs older files too</h2>
          <p className="band-sub">Flash, Office, Windows and Android files open in the browser, in the same sandbox.</p>
        </div>
        <ul className="formats">
          {FORMATS.map(({ id, picture, name, line, href }) => (
            <li key={name} id={id}>
              <a href={href}>
                <Picture src={pictures[`../../previews/formats/card-${picture}.webp`]} width={480} height={360} />
                <strong>{name}</strong>
                <span>{line}</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="formats-note">
          <a className="quiet-link" href="/runtimes">See all of them running</a>
          <span>
            These add-ons are free for personal use and learning. Commercial use and public hosting need
            a <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>licence</a>.
          </span>
        </p>
      </div>
    </section>
  );
}
