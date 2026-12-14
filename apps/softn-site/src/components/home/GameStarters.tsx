import starters from '../../../../../examples/game-studio/starters.json';
import { GAME_HREF, STUDIO_HREF } from '../../lib/appUrls';
import { exampleLinks } from '../../lib/examples';
import { GAME_STUDIO_GUIDE_HREF } from '../../lib/guides';
import { Arrow, PlayGlyph } from '../glyphs';
import './GameStarters.css';

// These are real player captures. Keep the canvas, engine and game bundles
// off the landing page until the visitor chooses an action.
const previews = import.meta.glob<string>('../../../../softn-game/src/previews/{Maple-Shrine,Amber-Run,Manta-School}.jpg',
  { eager: true, import: 'default', query: '?url' });

export function GameStarters() {
  return (
    <section className="band game-starters" id="games" aria-labelledby="games-heading">
      <div className="wrap">
        <div className="band-head band-head-row">
          <div>
            <p className="eyebrow">SoftN Game Studio</p>
            <h2 className="band-title" id="games-heading">Play a 3D game. Make it yours.</h2>
            <p className="band-sub">
              Play an example and move objects in Game Studio. For AI edits, open a copy in Agent,
              connect a model and describe what you want to change.
            </p>
          </div>
          <div className="game-start-actions">
            <a className="cta cta-primary" href={STUDIO_HREF + '?create=game'}>Create a game with AI <Arrow /></a>
            <a className="game-guide-link" href={GAME_STUDIO_GUIDE_HREF}>Game Studio guide</a>
          </div>
        </div>
        <div className="game-examples">
          {starters.map(({ id, name, file, topic, description }) => {
            const bundle = '/examples/' + file + '.softn';
            const { runtime, studio } = exampleLinks(bundle, '/#game-' + id);
            return (
              <article key={id} id={'game-' + id} aria-labelledby={'name-' + id}>
                <a className="game-poster" href={runtime} aria-label={'Play ' + name}>
                  <img src={previews['../../../../softn-game/src/previews/' + file + '.jpg']}
                    loading="lazy" decoding="async" width="512" height="288" alt="" />
                  <span><PlayGlyph /> Play</span>
                </a>
                <div className="game-info">
                  <p className="game-topic">{topic}</p>
                  <h3 id={'name-' + id}>{name}</h3>
                  <p>{description}</p>
                  <div className="game-links">
                    <a className="cta cta-small" href={GAME_HREF + '?example=' + id}
                      aria-label={'Edit ' + name + ' in Game Studio'}>Edit in Game Studio <Arrow /></a>
                    <a href={studio} aria-label={'Open ' + name + ' in Agent'}>Open in Agent</a>
                    <a href={bundle} download={file + '.softn'} aria-label={'Download ' + name}>Download .softn</a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
