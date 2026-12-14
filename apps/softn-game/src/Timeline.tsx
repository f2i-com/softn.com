import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Bone, Crosshair, Diamond, Film, Pause, Play, SkipBack } from 'lucide-react';
import { animationTime, clipLength, createAnimation, type AnimationSettings, type GameNode, type ModelAsset } from '@softn/game';
import './timeline.css';

// The inspector stays mounted while switching asset tabs. Sharing the live
// sample keeps both cursors together when the timeline is reopened mid-clip.
interface Cursor {
  time: number;
  timer: number;
  listeners: Set<(seconds: number) => void>;
}
const cursors = new WeakMap<AnimationSettings, Cursor>();

export function useAnimationCursor(model: ModelAsset, animation: AnimationSettings) {
  const [time, setTime] = useState(animation.time);
  useLayoutEffect(() => {
    if (!animation.playing || !animation.speed) return;
    let clock = cursors.get(animation);
    if (!clock) {
      const start = performance.now();
      const sample: Cursor = { time: animation.time, listeners: new Set(), timer: 0 };
      sample.timer = window.setInterval(() => {
        const t = animationTime(model, animation, (performance.now() - start) / 1000);
        sample.time = Math.round(t * 1000) / 1000;
        for (const listener of sample.listeners) listener(sample.time);
      }, 1000 / 30);
      clock = sample;
      cursors.set(animation, clock);
    }
    setTime(clock.time);
    clock.listeners.add(setTime);
    return () => {
      clock.listeners.delete(setTime);
      if (!clock.listeners.size) {
        window.clearInterval(clock.timer);
        cursors.delete(animation);
      }
    };
  }, [model, animation]);
  return Math.min(clipLength(model, animation), animation.playing && animation.speed ? time : animation.time);
}

export interface TimelineProps {
  selected?: GameNode;
  bone: number;
  selectBone: (index: number) => void;
  patch: (fields: Partial<GameNode>, group?: string) => void;
}

const seconds = (t: number) => Number(t.toFixed(3)) + 's';

export function Timeline({ selected, bone, selectBone, patch }: TimelineProps & { selected: GameNode }) {
  const model = selected.model!;
  const a = useMemo(() => selected.animation ?? createAnimation(model), [model, selected.animation]);
  const clip = model.clips[a.clip];
  const duration = clipLength(model, a);
  const time = useAnimationCursor(model, a);
  const custom = a.clip === -1 && !!model.bones.length;
  const disabled = !duration || (!clip && !custom);
  const tracks = useMemo(() => {
    const rows = model.bones.map(() => [] as number[]);
    a.keys.forEach((key, index) => rows[key.bone].push(index));
    return rows;
  }, [a.keys, model]);
  const active = useRef<HTMLButtonElement>(null);
  const dragStart = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (custom) active.current?.scrollIntoView({ block: 'nearest' });
  }, [bone, custom]);

  const set = (fields: Partial<AnimationSettings>, group?: string) => patch({ animation: { ...a, ...fields } }, group);
  const seek = (t: number) => set({ time: Math.max(0, Math.min(duration, t)), playing: false }, 'scrub');
  const percent = (t: number) => (duration ? 100 * t / duration : 0) + '%';
  const at = (x: number, track: Element) => {
    const bounds = track.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (x - bounds.left) / bounds.width));
    return Math.min(duration, Math.round(fraction * duration * 1000) / 1000);
  };
  const scrub = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.target instanceof Element && e.target.closest('button')) return;
    if (e.type === 'pointerdown') {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      if (e.currentTarget.dataset.bone) selectBone(Number(e.currentTarget.dataset.bone));
    } else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    seek(at(e.clientX, e.currentTarget));
  };
  const moveKey = (e: PointerEvent<HTMLButtonElement>, index: number) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    if (dragStart.current !== null && Math.abs(e.clientX - dragStart.current) < 3) return;
    dragStart.current = null;
    const t = at(e.clientX, e.currentTarget.parentElement!);
    const key = a.keys[index];
    if (a.keys.some(k => k.bone === key.bone && k.time === t)) return;
    set({ time: t, playing: false, keys: a.keys.map(k => k === key ? { ...k, time: t } : k) }, 'retime-' + index);
  };

  return <div className="timeline" role="region" aria-label="Animation timeline"
    style={{ '--cursor': percent(time) } as CSSProperties}>
    <div className="timeline-scroll">
      <div className="timeline-track timeline-head">
        <div className="timeline-controls">
          <button disabled={disabled} title="Rewind animation" onClick={() => seek(0)}><SkipBack/></button>
          <button disabled={disabled} title={a.playing ? 'Pause animation' : 'Play animation'}
            onClick={() => set({ playing: !a.playing, time: !a.playing && time >= duration ? 0 : time })}>
            {a.playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}
          </button>
          <output>{time.toFixed(3)}s</output>
        </div>
        <div className="timeline-lane timeline-ruler" role="slider" tabIndex={disabled ? -1 : 0}
          aria-label="Timeline time" aria-valuenow={time} aria-valuemin={0} aria-valuemax={duration}
          aria-valuetext={seconds(time)} aria-disabled={disabled}
          onPointerDown={scrub} onPointerMove={scrub}
          onKeyDown={e => {
            const frame = e.shiftKey ? .1 : 1 / 30;
            switch (e.key) {
              case 'ArrowLeft': case 'ArrowDown': seek(time - frame); break;
              case 'ArrowRight': case 'ArrowUp': seek(time + frame); break;
              case 'Home': seek(0); break;
              case 'End': seek(duration); break;
              default: return;
            }
            e.preventDefault();
          }}>
          {Array.from({ length: 9 }, (_, i) => <span key={i} style={{ left: (i * 12.5) + '%' }}>
            {seconds(i * duration / 8)}
          </span>)}
          <i/>
        </div>
      </div>
      {custom ? model.bones.map((name, index) =>
        <div key={index} className={'timeline-track' + (bone === index ? ' current' : '')}>
          <button className="timeline-bone" ref={bone === index ? active : null} title={'Select bone ' + name}
            aria-pressed={bone === index} onClick={() => selectBone(index)}>
            <Bone/><span>{name}</span>
          </button>
          <div className="timeline-lane" data-bone={index} onPointerDown={scrub} onPointerMove={scrub}>
            {tracks[index].map(i => {
              const key = a.keys[i];
              return <button key={i} title={name + ' key at ' + seconds(key.time)} className="timeline-key"
                aria-pressed={key.time === time && index === bone} style={{ left: percent(key.time) }}
                onPointerDown={e => {
                  if (e.button !== 0) return;
                  dragStart.current = e.clientX;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  selectBone(index);
                }}
                onPointerMove={e => moveKey(e, i)}
                onClick={() => {
                  selectBone(index);
                  if (a.playing || time !== key.time) seek(key.time);
                }}
                onKeyDown={e => {
                  if (e.key !== 'Delete' && e.key !== 'Backspace') return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (!e.repeat) set({ keys: a.keys.filter(k => k !== key) });
                }}>
                <Diamond fill="currentColor"/>
              </button>;
            })}
          </div>
        </div>) :
        <div className="timeline-track timeline-imported">
          <span className="timeline-bone" title={clip?.name}><Film/><span>{clip?.name || 'Rest pose'}</span></span>
          <div className="timeline-lane" onPointerDown={scrub} onPointerMove={scrub}>
            {clip && <div className="timeline-clip">Imported clip · {seconds(duration)}</div>}
          </div>
        </div>}
      {custom && a.constraints?.map((c,i) => !!c.weights?.length &&
        <div className="timeline-track timeline-weight" key={i}>
          <button className="timeline-bone" title={model.bones[c.bone] + ' constraint ' + (i+1) + ' weight'}
            onClick={() => selectBone(c.bone)}>
            <Crosshair/><span>{i+1} · {model.bones[c.bone]} weight</span>
          </button>
          <div className="timeline-lane" data-bone={c.bone} onPointerDown={scrub} onPointerMove={scrub}>
            <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
              <polyline fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke"
                points={[[0,c.weights[0][1]],...c.weights,[duration,c.weights.at(-1)![1]]]
                  .map(([t,v]) => t/duration + ',' + (1-v)).join(' ')}/>
            </svg>
            {c.weights.map(([t,v]) => <button key={t} title={seconds(t) + ' · ' + Math.round(v*100) + '%'}
              onClick={() => { selectBone(c.bone); seek(t); }}
              style={{ left:percent(t),top:(80-v*60)+'%' }}/>)}
          </div>
        </div>)}
    </div>
    <div className="timeline-note">
      {custom ? <><Diamond/>Scrub and edit a bone transform to add a key. Drag keys to retime.</> :
        model.bones.length ? <>Choose <strong>Custom pose</strong> in the inspector to edit bone keys.</> :
        clip ? 'Drag the ruler to preview this imported clip.' : 'Choose a clip in the inspector to preview it.'}
    </div>
  </div>;
}
