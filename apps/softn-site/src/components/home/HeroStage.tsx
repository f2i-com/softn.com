import React, { useEffect, useRef, useState } from 'react';

/** One of the things to open: what the stage shows of it, and where it leads. */
export interface Act {
  id: string;
  name: string;
  /** What it is, in a few words. */
  is: string;
  /** Something true and short about the file, at the end of the line. */
  fact?: string;
  /** Its picture. The first one is on the page before the others are asked for. */
  picture: (first: boolean) => React.ReactNode;
  /** A link that runs it, around what is given. */
  play: (props: { className: string; children: React.ReactNode; quiet?: boolean }) => React.ReactNode;
  page?: string;
}

/**
 * One app at a time, large and with nothing laid over it. The names under it choose which. Five pictures of five
 * programs beside each other, each with its own bars and buttons, had nowhere for the eye to rest.
 */
export function HeroStage({ acts, label }: { acts: Act[]; label: string }): React.ReactElement {
  const [on, setOn] = useState(0);
  const [rest, setRest] = useState(false);
  const names = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; y: number }>();
  const shown = Math.min(on, acts.length - 1);
  // The other pictures come once the page has nothing better to do, so that a press shows one at once.
  useEffect(() => {
    let idle = 0;
    const timer = window.setTimeout(() => {
      if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(() => setRest(true), { timeout: 3000 });
      else setRest(true);
    }, 1200);
    return () => {
      window.clearTimeout(timer);
      if (idle) cancelIdleCallback(idle);
    };
  }, []);
  function choose(next: number): void {
    const index = (next + acts.length) % acts.length;
    setOn(index);
    const row = names.current;
    const name = row?.children[index] as HTMLElement | undefined;
    if (!row || !name) return;
    // Only the row moves, never the page.
    row.scrollTo?.({ left: name.offsetLeft - (row.clientWidth - name.offsetWidth) / 2, behavior: 'smooth' });
  }
  const act = acts[shown];
  return (
    <section className="stage" aria-labelledby="featured-title">
      <h2 id="featured-title" className="visually-hidden">{label}</h2>
      <div
        className="stage-views"
        onPointerDown={(event) => { from.current = event.pointerType === 'mouse' ? undefined : { x: event.clientX, y: event.clientY }; }}
        onPointerUp={(event) => {
          const start = from.current;
          from.current = undefined;
          const across = start ? event.clientX - start.x : 0;
          if (start && Math.abs(across) > 40 && Math.abs(across) > 2 * Math.abs(event.clientY - start.y)) choose(shown + (across < 0 ? 1 : -1));
        }}
      >
        {acts.map((one, i) => (
          <div key={one.id} className="stage-view" data-on={i === shown || undefined}>
            {one.play({ className: 'stage-picture', quiet: true, children: i === shown || rest ? one.picture(i === 0) : null })}
          </div>
        ))}
      </div>
      <div className="stage-names" role="group" aria-label={label} ref={names}>
        {acts.map((one, i) => (
          <button key={one.id} type="button" aria-pressed={i === shown} onClick={() => choose(i)}>
            {one.name}
          </button>
        ))}
      </div>
      <div className="stage-about">
        <p aria-live="polite">{[act.is, act.fact].filter(Boolean).join('. ')}</p>
        {act.page && <a className="quiet-link" href={act.page} aria-label={'About it: ' + act.name}>About it</a>}
        {act.play({ className: 'cta stage-play', children: 'Play' })}
      </div>
    </section>
  );
}

/** The same places, empty, while the directory is asked. */
export function HeroStageSkeleton(): React.ReactElement {
  return (
    <div className="stage stage-skeleton" aria-hidden="true">
      <div className="stage-views"><div className="stage-view" data-on="true"><div className="stage-picture"><div className="thumb" data-waiting="" /></div></div></div>
      <div className="stage-names" />
      <div className="stage-about" />
    </div>
  );
}
