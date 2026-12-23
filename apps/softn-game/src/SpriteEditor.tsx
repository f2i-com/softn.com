import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Copy, Eraser, FlipHorizontal2, ImagePlus, Paintbrush, PaintBucket, Pipette, Play, Plus, Redo2, Trash2, Undo2 } from 'lucide-react';
import { sheetFrames, type GameProject, type SpriteSheet } from '@softn/game';
import { framePicture, sheetName, sheetUsers } from './flatEdit';
import { addColour, clear, colourAt, copyFrame, cutSheet, fillFrom, flipFrame, guessFrame, newSheet, readPixels, removeFrame, resizeSheet, setPixels, shiftFrame, toPixels,
  type Pixel, type Pixels } from './spriteDraw';
import { NumberField } from './Fields';
import { StudioDialog } from './StudioDialog';
import { lineOfCells } from './tilePaint';
import { useDialogUndo } from './undoKeys';
import './spriteEditor.css';

type Sheets = Record<string, SpriteSheet>;
type Tool = 'draw' | 'erase' | 'fill' | 'pick';
const drawTools = [['draw', Paintbrush, 'Draw (B)'], ['erase', Eraser, 'Erase (E)'], ['fill', PaintBucket, 'Fill (G)'], ['pick', Pipette, 'Pick a colour (I)']] as const;
interface State { sheets: Sheets; name: string }

/** A clip played in a corner of the editor. */
function Motion({ sheet, clip }: { sheet: SpriteSheet; clip: string }) {
  const [step, setStep] = useState(0);
  const { frames, fps } = sheet.clips![clip];
  useEffect(() => {
    const timer = setInterval(() => setStep(n => n + 1), 1000 / fps);
    return () => clearInterval(timer);
  }, [fps]);
  return <img className="pixels" alt="" src={framePicture(sheet, frames[step % frames.length])}/>;
}

function Clips({ sheet, change }: { sheet: SpriteSheet; change: (sheet: SpriteSheet) => void }) {
  const names = Object.keys(sheet.clips ?? {}), last = sheetFrames(sheet) - 1;
  const [bad, setBad] = useState('');
  const put = (name: string, clip?: Partial<NonNullable<SpriteSheet['clips']>[string]>, as = name) => {
    const clips = Object.fromEntries(Object.entries(sheet.clips ?? {}).flatMap(([key, value]) => key !== name ? [[key, value]] : clip ? [[as, { ...value, ...clip }]] : []));
    change({ ...sheet, clips: Object.keys(clips).length ? clips : undefined });
  };
  return <>
    <h3>Clips</h3>
    <p>In a 2D game the player shows the clips <code>idle</code>, <code>run</code>, <code>jump</code> and <code>fall</code> by themselves.</p>
    {names.map(name => <div className="sprite-clip" key={name}>
      <Motion sheet={sheet} clip={name}/>
      <div>
        <input type="text" aria-label="Clip name" defaultValue={name} maxLength={40} onBlur={e => {
          const next = sheetName(e.target.value, names.filter(n => n !== name));
          if (next !== name) put(name, {}, next);
          else e.target.value = name;
        }}/>
        <label>Frames<input type="text" aria-label={'Frames of ' + name} key={sheet.clips![name].frames.join()} defaultValue={sheet.clips![name].frames.join(' ')} onBlur={e => {
          const frames = e.target.value.split(/[\s,]+/).filter(Boolean).map(Number);
          const wrong = !frames.length || frames.some(f => !Number.isInteger(f) || f < 0 || f > last);
          setBad(wrong ? 'Write the frames of ' + name + ' as numbers from 0 to ' + last + ', with spaces between.' : '');
          if (!wrong) put(name, { frames });
        }}/></label>
        <label>Per second<NumberField label={'Speed of ' + name} min={1} max={60} step={1} value={sheet.clips![name].fps} onChange={fps => put(name, { fps })}/></label>
        <label><input type="checkbox" checked={!sheet.clips![name].once} onChange={e => put(name, { once: !e.target.checked || undefined })}/>Repeat</label>
      </div>
      <button className="icon" title={'Remove ' + name} onClick={() => put(name)}><Trash2/></button>
    </div>)}
    {bad && <p className="issue" role="alert">{bad}</p>}
    <div className="actions"><button onClick={() => change({ ...sheet, clips: { ...sheet.clips,
      [sheetName(names.includes('idle') ? names.includes('run') ? 'clip' : 'run' : 'idle', names)]: { frames: Array.from({ length: last + 1 }, (_, i) => i), fps: 8 } } })}><Play/>Add clip</button></div>
  </>;
}

/** Draw the pictures of a 2D game, or cut up the ones made elsewhere. */
export function SpriteEditor({ project, open, change, cancel }: {
  project: GameProject;
  /** The sheet to begin with. */
  open: string;
  change: (fields: Partial<GameProject>) => boolean;
  cancel: () => void;
}) {
  const [history, setHistory] = useState<{ past: State[]; now: State; future: State[] }>(() => {
    const sheets = project.sprites ?? {};
    return { past: [], future: [], now: { sheets, name: open in sheets ? open : Object.keys(sheets)[0] ?? '' } };
  });
  const { sheets, name } = history.now, sheet = sheets[name] as SpriteSheet | undefined;
  /** Names that sheets of the project have now. */
  const renamed = useRef(new Map<string, string>());
  const originals = useRef(new Map<string, Pixels>());
  const [frameId, setFrame] = useState(0);
  const [tool, setTool] = useState<Tool>('draw');
  const [colour, setColour] = useState('');
  const [mirror, setMirror] = useState(false);
  const [issue, setIssue] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null), input = useRef<HTMLInputElement>(null);
  const stroke = useRef<{ pointer: number; last: Pixel; before: State }>();
  const count = sheet ? sheetFrames(sheet) : 0, frame = Math.min(frameId, count - 1);
  const char = sheet?.palette && colour in sheet.palette ? colour : Object.keys(sheet?.palette ?? {})[0] ?? clear;

  function set(now: State, keep = true) {
    setIssue('');
    setHistory(h => ({ past: keep ? [...h.past.slice(-60), h.now] : h.past, now, future: keep ? [] : h.future }));
  }
  const edit = (next: SpriteSheet, keep = true) => { if (next !== sheet) set({ sheets: { ...sheets, [name]: next }, name }, keep); };
  const attempt = (action: () => void) => { try { action(); } catch (error) { setIssue((error as Error).message); } };
  const step = (from: 'past' | 'future') => setHistory(h => {
    const list = h[from];
    if (!list.length) return h;
    const now = from === 'past' ? list[list.length - 1] : list[0];
    return from === 'past' ? { past: list.slice(0, -1), now, future: [h.now, ...h.future] } : { past: [...h.past, h.now], now, future: list.slice(1) };
  });

  useDialogUndo(history.now, () => step('past'), () => step('future'));
  // Drawing leaves the keyboard on no field at all, so the keys are taken from the whole page.
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).matches?.('input:not([type=checkbox]):not([type=color]),select,textarea')) return;
      const next = ({ b: 'draw', e: 'erase', g: 'fill', i: 'pick' } as const)[e.key.toLowerCase() as 'b'];
      if (next) setTool(next);
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, []);

  // The picture is drawn in the pixels of the screen, so that its grid stays sharp.
  useEffect(() => {
    const area = canvas.current, context = area?.getContext('2d');
    if (!area || !context || !sheet) return;
    const paint = () => {
      const density = devicePixelRatio || 1, { clientWidth, clientHeight } = area.parentElement!;
      const scale = Math.max(1, Math.floor(Math.min((clientWidth - 24) * density / sheet.width, (clientHeight - 24) * density / sheet.height)));
      area.width = sheet.width * scale;
      area.height = sheet.height * scale;
      area.style.width = area.width / density + 'px';
      area.style.height = area.height / density + 'px';
      const picture = new Image();
      const url = framePicture(sheet, frame);
      const lines = () => {
        if (scale < 7) return;
        context.fillStyle = '#ffffff12';
        for (let x = 1; x < sheet.width; x++) context.fillRect(x * scale, 0, 1, area.height);
        for (let y = 1; y < sheet.height; y++) context.fillRect(0, y * scale, area.width, 1);
      };
      if (sheet.frames) {
        for (let y = 0; y < sheet.height; y++) for (let x = 0; x < sheet.width; x++) {
          const c = colourAt(sheet, frame, x, y);
          if (c !== clear) { context.fillStyle = sheet.palette![c]; context.fillRect(x * scale, y * scale, scale, scale); }
        }
        lines();
      } else if (url) {
        picture.onload = () => { context.imageSmoothingEnabled = !!sheet.smooth; context.clearRect(0, 0, area.width, area.height); context.drawImage(picture, 0, 0, area.width, area.height); };
        picture.src = url;
      }
    };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(area.parentElement!);
    return () => observer.disconnect();
  }, [sheet, frame]);

  function draw(e: PointerEvent<HTMLCanvasElement>) {
    if (!sheet?.frames || e.button > 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const at: Pixel = [Math.floor((e.clientX - rect.left) / rect.width * sheet.width), Math.floor((e.clientY - rect.top) / rect.height * sheet.height)];
    if (e.type === 'pointerdown') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const under = colourAt(sheet, frame, ...at);
      if (tool === 'pick' || e.altKey) { if (under && under !== clear) { setColour(under); setTool('draw'); } return; }
      if (tool === 'fill') return edit(fillFrom(sheet, frame, at, char));
      stroke.current = { pointer: e.pointerId, last: at, before: history.now };
    } else if (stroke.current?.pointer !== e.pointerId || e.type === 'pointermove' && !e.buttons) return;
    const line = lineOfCells(stroke.current!.last, at);
    stroke.current!.last = at;
    const pixels = mirror ? line.flatMap(([x, y]): Pixel[] => [[x, y], [sheet.width - 1 - x, y]]) : line;
    const next = setPixels(sheet, frame, pixels, tool === 'erase' ? clear : char);
    // One stroke is one step back.
    if (next !== sheet) edit(next, stroke.current!.before === history.now);
  }

  function rename(to: string) {
    const next = sheetName(to, Object.keys(sheets).filter(n => n !== name));
    if (next === name) return;
    const old = [...renamed.current].find(([, now]) => now === name)?.[0] ?? (project.sprites && name in project.sprites ? name : undefined);
    if (old) renamed.current.set(old, next);
    const original = originals.current.get(name);
    if (original) originals.current.set(next, original);
    set({ sheets: Object.fromEntries(Object.entries(sheets).map(([key, value]) => [key === name ? next : key, value])), name: next });
  }
  const users = sheetUsers(project, [...renamed.current].find(([, now]) => now === name)?.[0] ?? name);
  function removeSheet() {
    if (users.length) return setIssue('This sheet is used by ' + users.slice(0, 3).join(', ') + (users.length > 3 ? ' and ' + (users.length - 3) + ' more' : '') + '. Give them another one first.');
    const rest = Object.fromEntries(Object.entries(sheets).filter(([key]) => key !== name));
    set({ sheets: rest, name: Object.keys(rest)[0] ?? '' });
  }
  function addSheet(next: SpriteSheet, wanted: string) {
    const id = sheetName(wanted, Object.keys(sheets));
    set({ sheets: { ...sheets, [id]: next }, name: id });
    setFrame(0);
    return id;
  }
  async function load(files: File[]) {
    for (const file of files) {
      try {
        const pixels = await readPixels(file);
        originals.current.set(addSheet(cutSheet(pixels, ...guessFrame(pixels)), file.name), pixels);
      } catch (error) { setIssue((error as Error).message); }
    }
  }
  function resize(width: number, height: number) {
    const original = sheet?.image && originals.current.get(name);
    attempt(() => edit(original ? cutSheet(original, width, height, sheet) : resizeSheet(sheet!, width, height)));
  }
  function save() {
    const of = (id: string) => renamed.current.get(id) ?? id, { shot } = project.flat ?? {};
    const saved = change({ sprites: sheets,
      nodes: renamed.current.size ? project.nodes.map(n => n.sprite ? { ...n, sprite: { ...n.sprite, sheet: of(n.sprite.sheet) } } :
        n.tiles ? { ...n, tiles: { ...n.tiles, key: Object.fromEntries(Object.entries(n.tiles.key).map(([c, k]) => [c, k.sheet === undefined ? k : { ...k, sheet: of(k.sheet) }])) } } : n) : project.nodes,
      ...(shot?.sheet !== undefined && { flat: { ...project.flat!, shot: { ...shot, sheet: of(shot.sheet) } } }) });
    if (saved) cancel();
  }
  return <StudioDialog title="Sprites" className="sprite-editor" cancel={cancel} actions={<>
    <button className="icon" title="Undo" disabled={!history.past.length} onClick={() => step('past')}><Undo2/></button>
    <button className="icon" title="Redo" disabled={!history.future.length} onClick={() => step('future')}><Redo2/></button>
    <button className="play" disabled={sheets === (project.sprites ?? {})} onClick={save}>Save sprites</button>
  </>}>
    <div className="sprite-body">
      <nav aria-label="Sprite sheets">
        {Object.entries(sheets).map(([id, item]) => <button key={id} aria-pressed={id === name} onClick={() => { setHistory(h => ({ ...h, now: { ...h.now, name: id } })); setFrame(0); }}>
          <span><img className="pixels" src={framePicture(item)} alt=""/></span>{id}</button>)}
        <button onClick={() => addSheet(newSheet(), 'sprite')}><Plus/>New sheet</button>
        <button onClick={() => input.current!.click()}><ImagePlus/>Import image</button>
        <input hidden type="file" multiple accept="image/png,image/webp,image/jpeg,image/gif" aria-label="Sprite image" ref={input}
          onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void load(files); }}/>
      </nav>
      {!sheet ? <div className="sprite-empty"><p>Draw a new sheet, or import a picture with one or more frames.</p></div> : <div className="sprite-draw">
        {sheet.frames && <div className="sprite-tools">
          {drawTools.map(([id, Icon, title]) => <button key={id} className="icon" title={title} aria-pressed={tool === id} onClick={() => setTool(id)}><Icon/></button>)}
          <button className="icon" title="Draw on both sides" aria-pressed={mirror} onClick={() => setMirror(!mirror)}><FlipHorizontal2/></button>
          <hr/>
          {([[ArrowLeft, 'left', -1, 0], [ArrowRight, 'right', 1, 0], [ArrowUp, 'up', 0, -1], [ArrowDown, 'down', 0, 1]] as const).map(([Icon, way, x, y]) =>
            <button key={way} className="icon" title={'Move the drawing ' + way} onClick={() => edit(shiftFrame(sheet, frame, x, y))}><Icon/></button>)}
          <button className="icon" title="Mirror the drawing" onClick={() => edit(flipFrame(sheet, frame))}><FlipHorizontal2/></button>
        </div>}
        <div className="sprite-area"><canvas ref={canvas} aria-label={'Frame ' + frame + ' of ' + name} data-tool={sheet.frames ? tool : undefined}
          onPointerDown={draw} onPointerMove={draw} onPointerUp={() => { stroke.current = undefined; }} onPointerCancel={() => { stroke.current = undefined; }}/></div>
        {sheet.frames && <div className="sprite-palette" role="group" aria-label="Colours">
          {Object.entries(sheet.palette!).map(([id, value]) => <button key={id} title={value} aria-label={'Colour ' + value} aria-pressed={id === char && tool !== 'erase'}
            style={{ background: value }} onClick={() => { setColour(id); if (tool === 'erase' || tool === 'pick') setTool('draw'); }}/>)}
          <label title="Add a colour"><Plus/><input type="color" aria-label="Add a colour" value="#ffffff" onChange={() => {}} onInput={e => {
            const added = addColour(sheet, e.currentTarget.value);
            if (!added) return setIssue('A sheet can have 64 colours.');
            // The picker reports every colour on the way. Only the first one is a new entry.
            if (colour in sheet.palette! && e.currentTarget.dataset.char === colour) return edit({ ...sheet, palette: { ...sheet.palette, [colour]: e.currentTarget.value } }, false);
            e.currentTarget.dataset.char = added.char;
            edit(added.sheet);
            setColour(added.char);
            setTool('draw');
          }} onBlur={e => { delete e.currentTarget.dataset.char; }}/></label>
          {char !== clear && <label className="sprite-recolour">Change<input type="color" aria-label="Change this colour" value={sheet.palette![char].slice(0, 7)}
            onChange={e => edit({ ...sheet, palette: { ...sheet.palette, [char]: e.target.value + sheet.palette![char].slice(7) } })}/></label>}
        </div>}
        <div className="sprite-frames" role="group" aria-label="Frames">
          {Array.from({ length: Math.min(count, 256) }, (_, i) => <button key={i} aria-label={'Frame ' + i} aria-pressed={i === frame} onClick={() => setFrame(i)}>
            <img className="pixels" src={framePicture(sheet, i)} alt=""/><small>{i}</small></button>)}
          {sheet.frames && <>
            <button title="Copy this frame" onClick={() => { edit(copyFrame(sheet, frame)); setFrame(frame + 1); }}><Copy/><small>Copy</small></button>
            {count > 1 && <button title="Remove this frame" onClick={() => edit(removeFrame(sheet, frame))}><Trash2/><small>Remove</small></button>}
          </>}
        </div>
      </div>}
      {sheet && <aside><div className="fields">
        <label className="field"><span>Name</span><input type="text" aria-label="Sheet name" key={name} defaultValue={name} maxLength={34}
          onBlur={e => { rename(e.target.value); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/></label>
          <div className="field"><span>Frame width</span><NumberField label="Frame width" min={1} max={sheet.frames ? 128 : 512} step={1} value={sheet.width} onChange={w => resize(Math.round(w), sheet.height)}/></div>
          <div className="field"><span>Frame height</span><NumberField label="Frame height" min={1} max={sheet.frames ? 128 : 512} step={1} value={sheet.height} onChange={h => resize(sheet.width, Math.round(h))}/></div>
        {sheet.image && <p>{count} {count === 1 ? 'frame' : 'frames'}, from left to right and from top to bottom. Set the width and height of one frame.</p>}
        {sheet.image && <div className="actions"><button onClick={() => attempt(() => edit(toPixels(sheet)))}><Paintbrush/>Paint on it</button></div>}
        <label className="field"><span>Blend pixels</span><input type="checkbox" checked={!!sheet.smooth} onChange={e => edit({ ...sheet, smooth: e.target.checked || undefined })}/></label>
        <p>Blend pixels suits painted pictures. Leave it off to keep pixel art sharp.</p>
        <Clips key={name} sheet={sheet} change={edit}/>
        <div className="actions"><button onClick={removeSheet}><Trash2/>Remove sheet</button></div>
      </div></aside>}
    </div>
    {issue && <p className="issue sprite-issue" role="alert">{issue}</p>}
  </StudioDialog>;
}
