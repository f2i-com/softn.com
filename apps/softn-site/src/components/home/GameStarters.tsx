import { useEffect, useRef, useState } from 'react';
import { usePicture } from '@softn/brand';
import { useDemoVisibility } from './useDemoPlayback';
import starters from '../../../../../examples/game-studio/starters.json';
import { GAME_HREF, STUDIO_HREF } from '../../lib/appUrls';
import { exampleLinks } from '../../lib/examples';
import { ChangeMenu } from './ChangeMenu';
import { HeroStage, type Act } from './HeroStage';
import { PlayGlyph } from '../glyphs';

// Real game footage, and a still of each, recorded in Runtime by scripts/build/capture-game-previews.mjs.
const stills = import.meta.glob<string>('../../previews/*.webp', { eager: true, import: 'default', query: '?url' });
const clips = import.meta.glob<string>('../../previews/*.mp4', { eager: true, import: 'default', query: '?url' });

/** The game's picture, which plays it. With `moving`, its footage runs over the still. */
export function GamePoster({ file, name, runtime, moving = false }: { file: string; name: string; runtime: string; moving?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [showClip, setShowClip] = useState(false);
  const clip = clips['../../previews/' + file + '.mp4'];
  const still = stills['../../previews/' + file + '.webp'];
  const { waiting, img } = usePicture(still);
  useEffect(() => {
    const player = video.current;
    if (!player || !clip || !moving) return;
    if (!player.hasAttribute('src')) player.src = clip;
    player.muted = true;
    void player.play().catch(() => { /* Keep the still when playback is blocked. */ });
    return () => player.pause();
  }, [clip, moving]);
  return (
    <a className="game-poster" href={runtime} aria-label={'Play ' + name} data-waiting={waiting ? '' : undefined}>
      <img {...img} src={still}
        loading="lazy" decoding="async" width="512" height="288" alt="" />
      {clip && <video ref={video} muted loop playsInline preload="none" aria-hidden="true"
        onPlaying={() => setShowClip(true)} onError={() => setShowClip(false)} data-ready={showClip} />}
      <span className="round-play"><PlayGlyph size={18} /></span>
    </a>
  );
}

/** Five of the games on the first screen, for a directory with nothing to put there. */
export function GameShelf() {
  const acts = starters.slice(0, 5).map(({ id, name, file, topic }): Act => {
    const { runtime } = exampleLinks('/examples/' + file + '.softn', '/');
    return {
      id, name, is: topic,
      picture: (first) => <GameStill src={stills['../../previews/' + file + '.webp']} first={first} />,
      play: ({ className, children, quiet }) => <a className={className} href={runtime}
        {...(quiet ? { tabIndex: -1, 'aria-hidden': true } : { 'aria-label': 'Play ' + name })}>{children}</a>,
    };
  });
  return <HeroStage acts={acts} label="Games" />;
}

function GameStill({ src, first }: { src: string; first: boolean }) {
  const { waiting, img } = usePicture(src, first);
  return <div className="thumb thumb-image" data-waiting={waiting ? '' : undefined}><img {...img} src={src} width="512" height="288" alt="" decoding="async" /></div>;
}

// Games that stood here before. A link to one of them still lands on the games.
const FORMER = ['maple-shrine', 'amber-run', 'manta-school'];

/**
 * The example games. One at a time moves: the one the pointer or the keyboard is on. Nine at once were a wall
 * of television, and there was a button to stop them; what moves because somebody pointed at it stops when they
 * leave. Not where less motion or less data was asked for.
 */
export function GameStarters() {
  const { stageRef, visible, automatic } = useDemoVisibility();
  const [on, setOn] = useState<string>();
  return (
    <section ref={stageRef} className="band games-band" id="games" aria-labelledby="games-heading">
      <div className="wrap">
        <div className="band-head band-head-row">
          <div>
            {FORMER.map((id) => <span key={id} id={'game-' + id} className="anchor" />)}
            <h2 className="band-title" id="games-heading">Play a game, then make it yours</h2>
            <p className="band-sub">Each one opens as your own copy. Move things around in Game Studio, or tell Agent what to change.</p>
          </div>
          <a className="cta" href={STUDIO_HREF + '?create=game'}>Start a new game</a>
        </div>
        <div className="games-grid">
          {starters.map(({ id, name, title = name, file, topic, source }) => {
            const bundle = '/examples/' + file + '.softn';
            const { runtime, studio, builder } = exampleLinks(bundle, '/#game-' + id);
            const leave = () => setOn((now) => (now === id ? undefined : now));
            return (
              <article key={id} id={'game-' + id} className="game" aria-labelledby={'name-' + id}
                onPointerEnter={(event) => { if (event.pointerType !== 'touch') setOn(id); }} onPointerLeave={leave}
                onFocus={() => setOn(id)} onBlur={leave}>
                <GamePoster file={file} name={title} runtime={runtime} moving={on === id && visible && automatic} />
                <div className="game-info">
                  <h3 id={'name-' + id}>{title}</h3>
                  <p>{topic}</p>
                  <ChangeMenu name={title} links={[['game', GAME_HREF + '?example=' + id], ['studio', studio], ['builder', builder]]}
                    files={[
                      { label: 'Download', note: 'The game as one .softn file', href: bundle },
                      ...(source ? [{ label: 'Download its project', note: 'Every level, for Game Studio', href: '/examples/' + source }] : []),
                    ]} />
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
