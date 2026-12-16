import { useEffect, useRef, useState } from 'react';
import { useDemoVisibility } from './useDemoPlayback';
import starters from '../../../../../examples/game-studio/starters.json';
import { GAME_HREF, STUDIO_HREF } from '../../lib/appUrls';
import { exampleLinks } from '../../lib/examples';
import { GAME_STUDIO_GUIDE_HREF } from '../../lib/guides';
import { Arrow } from '../glyphs';
import './GameStarters.css';

// Real game footage recorded in Runtime by scripts/build/capture-game-previews.mjs.
const previews = import.meta.glob<string>('../../../../softn-game/src/previews/{Maple-Shrine,Amber-Run,Manta-School,Skybound}.jpg',
  { eager: true, import: 'default', query: '?url' });
const clips = import.meta.glob<string>('../../previews/*.mp4', { eager: true, import: 'default', query: '?url' });

function GamePreview({ file, name, runtime, enabled }: { file: string; name: string; runtime: string; enabled: boolean }) {
  const { stageRef, visible } = useDemoVisibility();
  const video = useRef<HTMLVideoElement>(null);
  const [showClip, setShowClip] = useState(false);
  const clip = clips['../../previews/' + file + '.mp4'];
  useEffect(() => {
    const player = video.current;
    if (!player || !clip || !visible || !enabled) return;
    if (!player.hasAttribute('src')) player.src = clip;
    player.muted = true;
    void player.play().catch(() => { /* Keep the still when playback is blocked. */ });
    return () => player.pause();
  }, [clip, visible, enabled]);
  return (
    <a ref={stageRef} className="game-poster" href={runtime} aria-label={'Play ' + name}>
      <img src={previews['../../../../softn-game/src/previews/' + file + '.jpg']}
        loading="lazy" decoding="async" width="512" height="288" alt="" />
      {clip && <video ref={video} muted loop playsInline preload="none" aria-hidden="true"
        onPlaying={() => setShowClip(true)} onError={() => setShowClip(false)} data-ready={showClip} />}
      <span>Play Game <Arrow /></span>
    </a>
  );
}

export function GameStarters() {
  const { stageRef, automatic } = useDemoVisibility();
  const [override, setOverride] = useState<boolean>();
  const enabled = override ?? automatic;
  return (
    <section ref={stageRef} className="band game-starters" id="games" aria-labelledby="games-heading">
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
            <button type="button" className="game-motion" onClick={() => setOverride(!enabled)}>
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
                <path d={enabled ? 'M3 2h3.5v12H3zm6.5 0H13v12H9.5z' : 'M3 1.5 14 8 3 14.5Z'} />
              </svg>
              {enabled ? 'Pause previews' : 'Resume previews'}
            </button>
            <a className="game-guide-link" href={GAME_STUDIO_GUIDE_HREF}>Game Studio guide</a>
          </div>
        </div>
        <div className="game-examples">
          {starters.map(({ id, name, title = name, file, topic, description, source }) => {
            const bundle = '/examples/' + file + '.softn';
            const { runtime, studio } = exampleLinks(bundle, '/#game-' + id);
            return (
              <article key={id} id={'game-' + id} className={source ? 'game-feature' : undefined} aria-labelledby={'name-' + id}>
                <GamePreview file={file} name={title} runtime={runtime} enabled={enabled} />
                <div className="game-info">
                  <p className="game-topic">{topic}</p>
                  <h3 id={'name-' + id}>{title}</h3>
                  <p>{description}</p>
                  <div className="game-links">
                    <a className="cta cta-small" href={GAME_HREF + '?example=' + id}
                      aria-label={(source ? 'Open ' : 'Edit ') + title + ' in Game Studio'}>
                      {source ? 'Open in Game Studio' : 'Edit in Game Studio'} <Arrow /></a>
                    {source && <a href={'/examples/' + source} download={source}>Download Project</a>}
                    <a href={studio} aria-label={'Open ' + title + ' in Agent'}>Open in Agent</a>
                    <a href={bundle} download={file + '.softn'} aria-label={'Download ' + title}>Download .softn</a>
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
