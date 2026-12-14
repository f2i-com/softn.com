import { useOnline } from './useOnline';
import { productUrls } from '../lib/siteUrls';
import shrine from '../../../softn-game/src/previews/Maple-Shrine.jpg';
import trail from '../../../softn-site/public/examples/TrailPack.webp';
import ratio from '../../../softn-site/public/examples/RatioBar.webp';
import './StarterShelf.css';

const starters = [
  { file: 'Maple-Shrine', name: 'Maple Shrine', image: shrine, detail: '3D coin hunt', editor: 'Game Studio' },
  { file: 'TrailPack', name: 'Trail Pack', image: trail, detail: 'Hiking checklist', editor: 'Agent' },
  { file: 'RatioBar', name: 'Ratio Bar', image: ratio, detail: 'Coffee calculator', editor: 'Builder' },
] as const;

// All three buttons use the same local examples as the landing page. Editing
// starts from the original source, leaving the player's saved records alone.
export default function StarterShelf({ onOpen, compact = false }: { onOpen: (path: string) => void; compact?: boolean }) {
  if (!useOnline()) return null;
  const cards = (
    <div className="softn-starters">
      {starters.map(({ file, name, image, detail, editor }) => {
        const bundle = '/examples/' + file + '.softn';
        const game = editor === 'Game Studio';
        const url = new URL(game ? productUrls.game : editor === 'Agent' ? productUrls.studio : productUrls.builder, location.href);
        if (game) url.searchParams.set('example', 'maple-shrine');
        else {
          url.searchParams.set('open', bundle);
          if (editor === 'Builder') url.searchParams.set('view', 'preview');
        }
        return (
          <article className="softn-starter" data-game={game} key={file}>
            <button type="button" onClick={() => onOpen(bundle)} aria-label={`${game ? 'Play' : 'Run'} ${name}`}>
              <img src={image} alt="" decoding="async" />
              <span>
                <strong>{name}</strong>
                <span className="softn-starter-detail">{detail}</span>
              </span>
              <span className="softn-starter-run">
                <svg width="9" height="11" viewBox="0 0 9 11" fill="currentColor" aria-hidden="true"><path d="M1 0v11l8-5.5z" /></svg>
                {game ? 'Play' : 'Run'}
              </span>
            </button>
            <a href={url.href} aria-label={`Edit ${name} in ${editor}`}>Edit in {editor} <span aria-hidden="true">→</span></a>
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
        <span className="softn-starters-hint">Open an app or game to add it to your library.</span>
      </div>
      {cards}
    </section>
  );
}
