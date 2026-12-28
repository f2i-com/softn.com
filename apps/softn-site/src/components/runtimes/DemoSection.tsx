import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { usePicture } from '@softn/brand';
import { exampleLinks } from '../../lib/examples';
import { replaceQueryValue } from '../../lib/router';
import { RUNTIME_EXTENSIONS_GUIDE_HREF } from '../../lib/guides';
import { PlayGlyph } from '../glyphs';
import type { DemoGroup } from './demos';
import { useInlineApp } from './useInlineApp';

// Taken from the running demos by scripts/build/capture-format-pictures.mjs.
const pictures = import.meta.glob<string>('../../previews/formats/stage-*.webp', { eager: true, import: 'default', query: '?url' });

/** The demos of one kind of file: a list to choose from, and the chosen one, running where its picture was. */
export function DemoSection({ group, autoPlay }: { group: DemoGroup; autoPlay?: boolean }) {
  const { demos } = group;
  const [asked] = useState(() => {
    const id = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(group.query);
    return demos.find((demo) => demo.id === id);
  });
  const [demo, setDemo] = useState(asked ?? demos[0]);
  const still = pictures[`../../previews/formats/stage-${demo.id}.webp`];
  const { waiting, img } = usePicture(still);
  const [full, setFull] = useState(false);
  // A demo somebody followed a link to starts by itself (unless motion or data is to be saved); the others wait to be pressed.
  const app = useInlineApp(group, demo, autoPlay ?? (asked ? undefined : false));
  const list = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const { stageRef } = app;
  const holdStage = useCallback((at: HTMLDivElement | null) => { stage.current = at; stageRef(at); }, [stageRef]);
  const bundle = `/examples/${demo.file}.softn`;
  const { runtime } = exampleLinks(bundle, `/runtimes?${group.query}=${demo.id}#${group.id}`);
  const expanded = full && app.playing;

  useEffect(() => {
    if (!expanded) return;
    const leave = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setFull(false); };
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', leave);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener('keydown', leave);
    };
  }, [expanded]);

  const choose = (next: (typeof demos)[number]) => {
    if (next === demo && app.error) app.restart();
    setDemo(next);
    replaceQueryValue(group.query, next.id);
    app.start();
  };
  // Play, Stop and Try again are gone once they are pressed. A keyboard goes on from the demo, or from Play again.
  const play = (how: () => void) => { how(); stage.current?.focus({ preventScroll: true }); };
  const stop = () => {
    flushSync(() => { setFull(false); app.stop(); });
    stage.current?.querySelector<HTMLButtonElement>('.demo-start')?.focus({ preventScroll: true });
  };
  // The arrows move along the list and change nothing: the demo that is running goes on until another one is pressed.
  const onKeyDown = (event: KeyboardEvent) => {
    const tabs = [...list.current!.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const at = tabs.indexOf(event.target as HTMLButtonElement);
    const next = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    tabs[(next + tabs.length) % tabs.length].focus();
  };

  return (
    <section className="band" id={group.id} aria-labelledby={group.id + '-title'}>
      <div className="wrap">
        <div className="band-head">
          <h2 className="band-title" id={group.id + '-title'}>{group.title}</h2>
          <p className="band-sub">{group.line}</p>
        </div>
        <div className="demo-layout">
          <div ref={list} className="demo-list" role="tablist" aria-label={group.title} onKeyDown={onKeyDown}>
            {demos.map((item) => (
              <button key={item.id} type="button" role="tab" id={'demo-tab-' + item.id} aria-selected={item === demo}
                aria-controls={group.id + '-panel'} tabIndex={item === demo ? 0 : -1} onClick={() => choose(item)}>
                <strong>{item.name}</strong>
                <span>{item.kind}</span>
              </button>
            ))}
          </div>
          <div className={expanded ? 'demo is-full' : 'demo'} role="tabpanel" id={group.id + '-panel'} aria-labelledby={'demo-tab-' + demo.id}>
            <div ref={holdStage} className="demo-stage" data-live={app.ready} tabIndex={-1} role="group" aria-label={demo.name}
              data-shape={demo.phone ? 'phone' : demo.size && 'window'}
              style={demo.size && { '--w': demo.size[0], '--h': demo.size[1] } as CSSProperties}>
              {app.playing ? (
                <div className="demo-screen">
                  <div ref={app.hostRef} className="demo-host" />
                  {app.waiting && <p className="demo-over" role="status">{app.waiting}</p>}
                  {app.error && (
                    <div className="demo-over" role="alert">
                      <strong>This demo could not start.</strong>
                      <p>{app.error.missing ? <>This site does not have the <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>add-on it needs</a>.</> : app.error.text}</p>
                      <p>You can still <a href={bundle} download={demo.file + '.softn'}>download the .softn file</a>.</p>
                      <button type="button" className="cta cta-small" onClick={() => play(app.restart)}>Try again</button>
                    </div>
                  )}
                </div>
              ) : (
                <button type="button" className="demo-screen demo-start" onClick={() => play(app.start)} aria-label={'Play ' + demo.name} data-waiting={waiting ? '' : undefined}>
                  <img {...img} src={still} alt=""
                    width={demo.size?.[0] ?? 979} height={demo.size?.[1] ?? 558} decoding="async" loading="lazy" />
                  <span className="round-play"><PlayGlyph size={28} /></span>
                </button>
              )}
            </div>
            <div className="demo-foot">
              <p><strong>{demo.name}.</strong> {demo.line}</p>
              <div className="demo-actions">
                {app.playing && (
                  <>
                    <button type="button" aria-pressed={expanded} onClick={() => setFull(!expanded)}>{expanded ? 'Exit full screen' : 'Full screen'}</button>
                    <button type="button" onClick={app.restart}>Restart</button>
                    <button type="button" onClick={stop}>Stop</button>
                  </>
                )}
                <a href={runtime} aria-label={`Open ${demo.name} in Runtime`}>Open in Runtime</a>
                <a href={bundle} download={demo.file + '.softn'} aria-label={`Download ${demo.name} as a .softn file`}>Download .softn</a>
              </div>
            </div>
          </div>
          <p className="demo-licence">
            {group.licence} free for personal use and learning. Commercial use and public hosting need
            a <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>licence</a>.
          </p>
        </div>
      </div>
    </section>
  );
}
