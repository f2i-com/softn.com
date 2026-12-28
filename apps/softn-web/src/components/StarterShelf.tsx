import { usePicture } from '@softn/brand';
import { ChangeMenu, type ChangeWay } from '@softn/runtime-shell/MenuButton';
import { useOnline } from './useOnline';
import { productUrls } from '../lib/siteUrls';
import shrine from '../../../softn-game/src/previews/Maple-Shrine.jpg';
import trail from '../../../softn-site/public/examples/TrailPack.webp';
import ratio from '../../../softn-site/public/examples/RatioBar.webp';
import './StarterShelf.css';

const starters = [
  { file: 'Maple-Shrine', name: 'Maple Shrine', image: shrine, detail: '3D coin hunt', game: 'maple-shrine' },
  { file: 'TrailPack', name: 'Trail Pack', image: trail, detail: 'Hiking checklist', game: undefined },
  { file: 'RatioBar', name: 'Ratio Bar', image: ratio, detail: 'Coffee calculator', game: undefined },
] as const;

/** A copy of an example in an editor, from its original source: the player's saved records are left alone. */
function editorOf(way: ChangeWay, bundle: string, game?: string): string {
  const url = new URL(productUrls[way], location.href);
  if (way === 'game' && game) url.searchParams.set('example', game);
  else url.searchParams.set('open', bundle);
  return url.href;
}

function StarterPicture({ src }: { src: string }) {
  const { waiting, img } = usePicture(src);
  return (
    <span className="softn-starter-picture" data-waiting={waiting ? '' : undefined}>
      <img {...img} src={src} alt="" decoding="async" />
    </span>
  );
}

// These are the landing page's own local examples.
export default function StarterShelf({ onOpen, compact = false }: { onOpen: (path: string) => void; compact?: boolean }) {
  if (!useOnline()) return null;
  const cards = (
    <div className="softn-starters">
      {starters.map(({ file, name, image, detail, game }) => {
        const bundle = '/examples/' + file + '.softn';
        const ways: ChangeWay[] = game ? ['game', 'studio', 'builder'] : ['studio', 'builder'];
        const hrefs = Object.fromEntries(ways.map((way) => [way, editorOf(way, bundle, game)]));
        return (
          <article className="softn-starter" data-game={Boolean(game)} key={file}>
            <button type="button" onClick={() => onOpen(bundle)} aria-label={`${game ? 'Play' : 'Run'} ${name}`}>
              <StarterPicture src={image} />
              <span>
                <strong>{name}</strong>
                <span className="softn-starter-detail">{detail}</span>
              </span>
              <span className="softn-starter-run">
                <svg width="9" height="11" viewBox="0 0 9 11" fill="currentColor" aria-hidden="true"><path d="M1 0v11l8-5.5z" /></svg>
                {game ? 'Play' : 'Run'}
              </span>
            </button>
            <div className="softn-starter-change">
              <ChangeMenu app={name} ways={ways} hrefs={hrefs} name={`Change it: ${name}`} className="softn-starter-change-btn" />
            </div>
          </article>
        );
      })}
    </div>
  );
  if (compact) return cards;
  return (
    <section className="softn-starter-shelf" aria-labelledby="softn-starters-title">
      <div className="softn-launcher-section-head">
        <h2 className="softn-launcher-section-title" id="softn-starters-title">Try an example</h2>
        <span className="softn-starters-hint">What you open is saved on this device.</span>
      </div>
      {cards}
    </section>
  );
}
