import { BUILDER_HREF, GAME_HREF } from '../../lib/appUrls';
import { HomeMakeBox } from './HomeMakeBox';

/** The two editors that need no AI. */
const BY_HAND = [
  { href: BUILDER_HREF, name: 'Builder', line: 'Drag a page together, or bring a website you have and edit its code.' },
  { href: GAME_HREF, name: 'Game Studio', line: 'Place models in a 2D or 3D scene and press Play.' },
];

/** Say what you want and Agent makes it, or make it yourself. */
export function MakeYourOwn() {
  return (
    <section className="band make-band" id="create" aria-labelledby="by-hand-heading">
      <div className="wrap make-layout">
        <HomeMakeBox />
        <div className="by-hand">
          <h3 id="by-hand-heading">Or make it by hand</h3>
          <ul>
            {BY_HAND.map(({ href, name, line }) => (
              <li key={name}>
                <a href={href}><strong>{name}</strong><span>{line}</span></a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
