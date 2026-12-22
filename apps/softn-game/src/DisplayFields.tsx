import { useState } from 'react';
import { ArrowDown, ArrowUp, Clock3, Gem, RectangleHorizontal, SquareMousePointer, Trash2, Type } from 'lucide-react';
import { hudPlaces, hudScreens, maxHudItems, maxNumber, numberNames, validNumberName,
  type GameHud, type GameProject, type HudItem, type HudKind, type HudScreen, type HudScreenName } from '@softn/game';
import { ColorField, NumberField, Slider } from './Fields';
import { hudShapes, setHudPreview, useHudPreview, type HudShape } from './HudOverlay';
import './sections.css';

const kinds = {
  text: ['Text', Type], score: ['Score', Gem], timer: ['Timer', Clock3], bar: ['Bar', RectangleHorizontal], button: ['Button', SquareMousePointer],
} as const;
const screenNames: Record<HudScreenName, string> = { title: 'Title screen', win: 'Win screen', lose: 'Lose screen' };
const newScreens: Record<HudScreenName, (project: GameProject) => HudScreen> = {
  title: project => ({ title: project.name.slice(0, 80), button: 'Play' }),
  win: () => ({ title: 'You win!', button: 'Play again' }),
  lose: () => ({ title: 'Game over', button: 'Try again' }),
};

/** A text box that hands on every change the project accepts. */
function Words({ label, value, change, max, accept = () => true, list, required }: {
  label: string; value: string; change: (text: string) => void; max: number; accept?: (text: string) => boolean; list?: string[]; required?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  const good = (text: string) => (!required || !!text.trim()) && accept(text);
  const id = list && 'names-' + label.replace(/\W/g, '');
  return <label className="field"><span>{label}</span>
    <input type="text" maxLength={max} value={draft ?? value} list={id} aria-invalid={draft !== undefined && !good(draft)}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onChange={e => { setDraft(e.target.value); if (good(e.target.value) && e.target.value !== value) change(e.target.value); }}
      onBlur={() => setDraft(undefined)}/>
    {list && <datalist id={id}>{list.map(name => <option key={name}>{name}</option>)}</datalist>}
  </label>;
}

function newItem(kind: HudKind, project: GameProject): HudItem {
  const taken = new Set(project.hud?.items.map(item => item.id));
  let n = 1;
  while (taken.has(kind + '-' + n)) n++;
  const base = { id: kind + '-' + n, kind };
  switch (kind) {
    case 'text': return { ...base, at: 'top', text: 'Find the way home' };
    case 'score': return { ...base, at: 'top-left', color: '#ffcf64' };
    case 'timer': return { ...base, at: 'top-right' };
    case 'bar': return { ...base, at: 'top-left', text: 'Health', number: 'health', max: 100, color: '#ff7d6e' };
    case 'button': return { ...base, at: 'bottom-right', text: 'Use' };
  }
}

export function DisplayFields({ project, change }: {
  project: GameProject; change: (patch: Partial<GameProject>, group?: string) => boolean;
}) {
  const [chosen, choose] = useState<string>();
  const { visible, shape, screen } = useHudPreview();
  const { hud } = project;
  const items = hud?.items ?? [];
  const index = items.findIndex(item => item.id === chosen), item = items[index];
  const save = (next: Partial<GameHud>, group?: string) => {
    const all = { items, ...hud, ...next };
    // An empty display would still hide today's score line.
    const empty = !all.items.length && !hudScreens.some(name => all[name]);
    return change({ hud: empty ? undefined : all }, group && 'hud-' + group);
  };
  const edit = (fields: Partial<HudItem>, group?: string) =>
    save({ items: items.map(i => i === item ? { ...i, ...fields } : i) }, group && item.id + group);
  function add(kind: HudKind) {
    const next = newItem(kind, project);
    if (save({ items: [...items, next] })) choose(next.id);
    setHudPreview({ visible: true, screen: undefined });
  }
  function move(by: number) {
    const next = [...items];
    next.splice(index + by, 0, ...next.splice(index, 1));
    save({ items: next });
  }
  const names = numberNames(project);
  return <>
    {!hud && <p>Put text, a score, a timer, bars and buttons over the picture, and add a title, win or lose screen.</p>}
    <div className="hud-add" role="group" aria-label="Add to the display">
      {(Object.keys(kinds) as HudKind[]).map(kind => {
        const [name, Icon] = kinds[kind];
        return <button key={kind} disabled={items.length >= maxHudItems} title={'Add ' + name.toLowerCase()} onClick={() => add(kind)}><Icon/>{name}</button>;
      })}
    </div>
    {items.length > 0 && <ul className="hud-items" aria-label="Display items">{items.map(i => {
      const [name, Icon] = kinds[i.kind];
      return <li key={i.id}><button aria-pressed={i === item} onClick={() => choose(i === item ? undefined : i.id)}>
        <Icon/><span>{i.text || name}</span><small>{i.at.replace('-', ' ')}</small></button></li>;
    })}</ul>}
    {item && <div className="hud-edit" role="group" aria-label={kinds[item.kind][0] + ' settings'}>
      <Words key={item.id + 'text'} label={item.kind === 'button' || item.kind === 'text' ? 'Text' : 'Label'} max={200} value={item.text ?? ''}
        required={item.kind === 'button' || item.kind === 'text'} change={text => edit({ text: text || (item.kind === 'score' ? undefined : text) }, 'text')}/>
      <div className="field"><span>Place</span><div className="hud-places" role="group" aria-label="Place">
        {hudPlaces.map(at => <button key={at} title={at.replace('-', ' ')} aria-pressed={at === item.at} onClick={() => edit({ at })}/>)}
      </div></div>
      {(item.kind === 'score' || item.kind === 'bar') && <Words key={item.id + 'number'} label="Number" max={24} value={item.number ?? ''} list={names}
        accept={text => validNumberName(text) || item.kind === 'score' && !text} change={number => edit({ number: number || undefined }, 'number')}/>}
      {item.kind === 'bar' && <div className="field"><span>Full at</span><NumberField label="Full at" min={0.001} max={maxNumber} step={1} value={item.max!}
        onChange={max => edit({ max }, 'max')}/></div>}
      {item.kind === 'timer' && <>
        <label className="field"><span>Count down</span><input type="checkbox" checked={item.from !== undefined}
          onChange={e => edit({ from: e.target.checked ? 60 : undefined })}/></label>
        {item.from !== undefined && <div className="field"><span>Start at</span><NumberField label="Start at" min={1} max={36000} step={1} value={item.from}
          onChange={from => edit({ from }, 'from')}/>s</div>}
      </>}
      <Slider label="Text size" min={10} max={96} step={1} value={item.size ?? 18} change={size => edit({ size }, 'size')}/>
      <ColorField color={item.color ?? (item.kind === 'bar' ? '#72e4c4' : '#ffffff')} change={color => edit({ color }, 'color')}/>
      <label className="field"><span>Dark panel</span><input type="checkbox" checked={!item.plain} onChange={e => edit({ plain: e.target.checked ? undefined : true })}/></label>
      <p>{{
        text: 'Write {lives} to show the number called lives.',
        score: 'Counts the collected pickups, or shows the number you name.',
        timer: 'Only shows the time. Add a Timer block in Logic to act when it is over.',
        bar: 'A number starts at 0. In Logic, set it with On start and Set number.',
        button: 'Add Button pressed in Logic to give it a job.',
      }[item.kind]}</p>
      <div className="actions">
        <button className="icon" title="Move up" disabled={index < 1} onClick={() => move(-1)}><ArrowUp/></button>
        <button className="icon" title="Move down" disabled={index === items.length - 1} onClick={() => move(1)}><ArrowDown/></button>
        <button className="icon" title="Remove item" onClick={() => { save({ items: items.filter(i => i !== item) }); choose(undefined); }}><Trash2/></button>
      </div>
    </div>}
    {hudScreens.map(name => {
      const page = hud?.[name];
      const edit = (fields: Partial<HudScreen>, group: string) => save({ [name]: { ...page!, ...fields } }, name + group);
      return <div key={name} className="hud-page">
        <label className="field"><span>{screenNames[name]}</span><input type="checkbox" checked={!!page} onChange={e => {
          save({ [name]: e.target.checked ? newScreens[name](project) : undefined });
          setHudPreview({ visible: true, screen: e.target.checked ? name : undefined });
        }}/></label>
        {page && <>
          <Words label="Title" required max={80} value={page.title} change={title => edit({ title }, 'title')}/>
          <Words label="Text" max={300} value={page.text ?? ''} change={text => edit({ text: text || undefined }, 'text')}/>
          <Words label="Button" max={40} value={page.button ?? ''} change={button => edit({ button: button || undefined }, 'button')}/>
          <div className="actions"><button aria-pressed={screen === name} onClick={() => setHudPreview({ visible: true, screen: screen === name ? undefined : name })}>
            {screen === name ? 'Hide this screen' : 'Show this screen'}</button></div>
        </>}
      </div>;
    })}
    {hud && <>
      <label className="field"><span>Restart button</span><input type="checkbox" checked={hud.restart !== false}
        onChange={e => save({ restart: e.target.checked ? undefined : false })}/></label>
      <label className="field"><span>Show while editing</span><input type="checkbox" checked={visible} onChange={e => setHudPreview({ visible: e.target.checked })}/></label>
      {visible && <label className="field"><span>Screen</span><select aria-label="Screen shape" value={shape} onChange={e => setHudPreview({ shape: e.target.value as HudShape })}>
        {(Object.keys(hudShapes) as HudShape[]).map(key => <option key={key} value={key}>{hudShapes[key].name}</option>)}
      </select></label>}
    </>}
  </>;
}
