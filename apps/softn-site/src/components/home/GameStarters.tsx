import { useEffect, useRef, useState } from 'react';
import { usePicture } from '@softn/brand';
import { useDemoVisibility } from './useDemoPlayback';
import starters from '../../../../../examples/game-studio/starters.json';
import { GAME_HREF, STUDIO_HREF } from '../../lib/appUrls';
import { exampleLinks } from '../../lib/examples';
import { ChangeMenu } from './ChangeMenu';
import { PlayGlyph } from '../glyphs';

// Real game footage, and a still of each, recorded in Runtime by scripts/build/capture-game-previews.mjs.
const stills = import.meta.glob<string>('../../previews/*.webp', { eager: true, import: 'default', query: '?url' });
const clips = import.meta.glob<string>('../../previews/*.mp4', { eager: true, import: 'default', query: '?url' });

/** The game's picture, which plays it. */
export function GamePoster({ file, name, runtime, enabled = false }: { file: string; name: string; runtime: string; enabled?: boolean }) {
  const { stageRef, visible } = useDemoVisibility();
  const video = useRef<HTMLVideoElement>(null);
  const [showClip, setShowClip] = useState(false);
  const clip = clips['../../previews/' + file + '.mp4'];
  const still = stills['../../previews/' + file + '.webp'];
  const { waiting, img } = usePicture(still);
  useEffect(() => {
    const player = video.current;
    if (!player || !clip || !visible || !enabled) return;
    if (!player.hasAttribute('src')) player.src = clip;
    player.muted = true;
    void player.play().catch(() => { /* Keep the still when playback is blocked. */ });
    return () => player.pause();
  }, [clip, visible, enabled]);
  return (
    <a ref={stageRef} className="game-poster" href={runtime} aria-label={'Play ' + name} data-waiting={waiting ? '' : undefined}>
      <img {...img} src={still}
        loading="lazy" decoding="async" width="512" height="288" alt="" />
      {clip && <video ref={video} muted loop playsInline preload="none" aria-hidden="true"
        onPlaying={() => setShowClip(true)} onError={() => setShowClip(false)} data-ready={showClip} />}
      <span className="round-play"><PlayGlyph size={20} /></span>
    </a>
  );
}

// Games that stood here before. A link to one of them still lands on the games.
const FORMER = ['maple-shrine', 'amber-run', 'manta-school'];

const firstSentence = (text: string) => /^.*?\.(?=\s|$)/.exec(text)?.[0] ?? text;

export function GameStarters() {
  const { stageRef, automatic } = useDemoVisibility();
  const [override, setOverride] = useState<boolean>();
  const enabled = override ?? automatic;
  return (
    <section ref={stageRef} className="band games-band" id="games" aria-labelledby="games-heading">
      <div className="wrap">
        <div className="band-head band-head-row">
          <div>
            {FORMER.map((id) => <span key={id} id={'game-' + id} />)}
            <h2 className="band-title" id="games-heading">Play a 3D game. Make it yours.</h2>
            <p className="band-sub">
              Each one opens as a copy you can change: move things around in <a href={GAME_HREF}>Game Studio</a>, or
              tell Agent what you want.
            </p>
          </div>
          <div className="games-actions">
            <button type="button" className="games-motion" onClick={() => setOverride(!enabled)}>
              {enabled ? 'Pause previews' : 'Resume previews'}
            </button>
            <a className="cta" href={STUDIO_HREF + '?create=game'}>Make a game with AI</a>
          </div>
        </div>
        <div className="games-grid">
          {starters.map(({ id, name, title = name, file, description, source }) => {
            const bundle = '/examples/' + file + '.softn';
            const { runtime, studio, builder } = exampleLinks(bundle, '/#game-' + id);
            return (
              <article key={id} id={'game-' + id} className={source ? 'game game-lead' : 'game'} aria-labelledby={'name-' + id}>
                <GamePoster file={file} name={title} runtime={runtime} enabled={enabled} />
                <div className="game-info">
                  <h3 id={'name-' + id}>{title}</h3>
                  <p>{source ? description : firstSentence(description)}</p>
                  <div className="game-links">
                    <ChangeMenu name={title} links={[['game', GAME_HREF + '?example=' + id], ['studio', studio], ['builder', builder]]} />
                    <a href={bundle} download={file + '.softn'} aria-label={'Download ' + title}>Download</a>
                    {source && <a href={'/examples/' + source} download={source}>Download its project</a>}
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
