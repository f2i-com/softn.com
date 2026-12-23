import { useState } from 'react';
import { Eraser, Paintbrush, Plus, X } from 'lucide-react';
import { flatTouches, sheetFrames, tileTouches, type FlatNode, type FlatSettings, type GameNode, type GameProject, type NodeSprite, type TileKind } from '@softn/game';
import { framePicture, tilePicture } from './flatEdit';
import type { TileBrush } from './tilePaint';
import { ColorField, NumberField, Slider } from './Fields';
import './spriteEditor.css';

type Patch = (fields: Partial<GameNode>, group?: string) => boolean;
type Change = (fields: Partial<GameProject>, group?: string) => boolean;

const Check = ({ label, value, change }: { label: string; value: boolean; change: (on: boolean) => void }) =>
  <label className="field"><span>{label}</span><input type="checkbox" checked={value} onChange={e => change(e.target.checked)}/></label>;
const Amount = ({ label, ...rest }: { label: string; value: number; min?: number; max?: number; step?: number; onChange: (n: number) => void }) =>
  <div className="field"><span>{label}</span><NumberField label={label} {...rest}/></div>;

/** Rules of a 2D game, in the scene settings. */
export function FlatFields({ project, change }: { project: GameProject; change: Change }) {
  const flat = project.flat!, side = flat.view === 'side', { shot } = flat;
  const set = (fields: Partial<FlatSettings>, group?: string) => change({ flat: { ...flat, ...fields } }, group);
  const setShot = (fields: Partial<NonNullable<FlatSettings['shot']>>, group?: string) => set({ shot: { ...shot!, ...fields } }, group);
  return <>
    <label className="field"><span>Seen from</span><select value={flat.view} onChange={e => set({ view: e.target.value as FlatSettings['view'] })}>
      <option value="side">The side</option><option value="top">Above</option></select></label>
    <Slider label="Speed" value={project.speed} max={30} step={.1} change={speed => change({ speed }, 'speed')}/>
    {side && <>
      <Slider label="Jump height" value={flat.jump ?? 3.3} max={12} step={.1} change={jump => set({ jump }, 'flat-jump')}/>
      <Slider label="Gravity" value={flat.gravity ?? 38} max={120} step={1} change={gravity => set({ gravity }, 'flat-gravity')}/>
      <label className="field"><span>Jumps</span><select value={flat.jumps ?? 1} onChange={e => set({ jumps: Number(e.target.value) })}>
        <option value={1}>One</option><option value={2}>Double</option><option value={3}>Triple</option></select></label>
      <Check label="Jump off walls" value={!!flat.wallJump} change={wallJump => set({ wallJump: wallJump || undefined })}/>
    </>}
    <Check label="Count lives" value={flat.lives !== undefined} change={on => set({ lives: on ? 3 : undefined })}/>
    {flat.lives !== undefined && <Amount label="Lives" min={1} max={99} step={1} value={flat.lives} onChange={lives => set({ lives: Math.round(lives) }, 'flat-lives')}/>}
    <label className="field"><span>When hurt</span><select value={flat.hurt ?? 'respawn'} onChange={e => set({ hurt: e.target.value as FlatSettings['hurt'] })}>
      <option value="respawn">Back to checkpoint</option><option value="knock">Thrown back</option></select></label>
    <label className="field"><span>Player turns</span><select value={flat.facing ?? 'flip'} onChange={e => set({ facing: e.target.value as FlatSettings['facing'] })}>
      <option value="flip">Mirror the picture</option><option value="turn">Turn the picture</option><option value="none">Never</option></select></label>
    <Check label="Camera follows" value={flat.follow !== false} change={follow => set({ follow: follow ? undefined : false })}/>
    <Check label="Scroll by itself" value={!!flat.scroll} change={on => set({ scroll: on ? side ? [3, 0] : [0, 3] : undefined })}/>
    {flat.scroll && <>
      <Amount label="Scroll across" min={-60} max={60} value={flat.scroll[0]} onChange={x => set({ scroll: [x, flat.scroll![1]] }, 'flat-scroll')}/>
      <Amount label="Scroll up" min={-60} max={60} value={flat.scroll[1]} onChange={y => set({ scroll: [flat.scroll![0], y] }, 'flat-scroll')}/>
    </>}
    <Check label="Stay inside maps" value={flat.edges !== false} change={edges => set({ edges: edges ? undefined : false })}/>
    <Amount label="View height" min={1} max={500} value={project.camera?.orthoHeight ?? 12}
      onChange={orthoHeight => change({ camera: { position: [0, 0, 30], target: [0, 0, 0], ...project.camera, orthoHeight } }, 'flat-height')}/>
    <Check label="Dark, with lamps" value={flat.light !== undefined} change={on => set({ light: on ? .35 : undefined })}/>
    {flat.light !== undefined && <Slider label="Brightness" value={flat.light} change={light => set({ light }, 'flat-light')}/>}
    <Check label="Player shoots" value={!!shot} change={on => set({ shot: on ? { color: '#ffe066', size: .3, speed: 16, every: .25 } : undefined })}/>
    {shot && <>
      <label className="field"><span>Shot picture</span><select value={shot.sheet ?? ''} onChange={e => setShot({ sheet: e.target.value || undefined, frame: undefined })}>
        <option value="">Plain square</option>{Object.keys(project.sprites ?? {}).map(name => <option key={name}>{name}</option>)}</select></label>
      {!shot.sheet && <ColorField label="Shot colour" color={shot.color ?? '#ffffff'} change={color => setShot({ color }, 'shot-color')}/>}
      <Amount label="Shot size" min={.05} max={20} value={shot.size} onChange={size => setShot({ size }, 'shot-size')}/>
      <Amount label="Shot speed" min={.5} max={100} value={shot.speed} onChange={speed => setShot({ speed }, 'shot-speed')}/>
      <Amount label="Seconds between" min={.05} max={10} step={.05} value={shot.every} onChange={every => setShot({ every }, 'shot-every')}/>
      <label className="field"><span>Aim</span><select value={shot.aim ?? 'facing'} onChange={e => setShot({ aim: e.target.value as 'facing' })}>
        <option value="facing">Where the player faces</option><option value="up">Up</option><option value="right">Right</option><option value="nearest">At the nearest enemy</option></select></label>
      <p>Hold F to fire. A shot takes one health from what hurts the player.</p>
    </>}
  </>;
}

/** The picture of one sprite. */
export function SpriteFields({ node, project, patch, openSheet }: { node: GameNode; project: GameProject; patch: Patch; openSheet: (name: string) => void }) {
  const sprite = node.sprite!, sheets = project.sprites ?? {}, sheet = sheets[sprite.sheet];
  const set = (fields: Partial<NodeSprite>, group?: string) => patch({ sprite: { ...sprite, ...fields } }, group);
  const clips = Object.keys(sheet?.clips ?? {}), first = sprite.frame ?? sheet?.clips?.[sprite.clip ?? '']?.frames[0] ?? 0;
  return <>
    <div className="sheet-preview"><span><img className="pixels" src={framePicture(sheet, first)} alt=""/></span>
      <button onClick={() => openSheet(sprite.sheet)}><Paintbrush/>Edit sprite</button></div>
    <label className="field"><span>Sheet</span><select value={sprite.sheet} onChange={e => patch({ sprite: { sheet: e.target.value, flip: sprite.flip, repeat: sprite.repeat } })}>
      {Object.keys(sheets).map(name => <option key={name}>{name}</option>)}</select></label>
    {clips.length > 0 && <label className="field"><span>Clip</span><select value={sprite.clip ?? ''} onChange={e => set({ clip: e.target.value || undefined, frame: undefined })}>
      <option value="">Still picture</option>{clips.map(name => <option key={name}>{name}</option>)}</select></label>}
    {!sprite.clip && sheet && sheetFrames(sheet) > 1 && <Slider label="Frame" max={sheetFrames(sheet) - 1} step={1} value={sprite.frame ?? 0} change={frame => set({ frame }, 'sprite-frame')}/>}
    <Check label="Mirror" value={!!sprite.flip} change={flip => set({ flip: flip || undefined })}/>
    <Amount label="Repeat across" min={1} max={64} step={1} value={sprite.repeat?.[0] ?? 1} onChange={x => set({ repeat: [Math.round(x), sprite.repeat?.[1] ?? 1] }, 'sprite-repeat')}/>
    <Amount label="Repeat up" min={1} max={64} step={1} value={sprite.repeat?.[1] ?? 1} onChange={y => set({ repeat: [sprite.repeat?.[0] ?? 1, Math.round(y)] }, 'sprite-repeat')}/>
    <ColorField label="Tint" color={node.color} change={color => patch({ color }, 'color')}/>
    <Slider label="Glow" max={5} step={.05} value={node.glow ?? 0} change={glow => patch({ glow: glow || undefined }, 'glow')}/>
  </>;
}

const touchNames: Record<string, string> = { solid: 'Solid', platform: 'Platform, open from below', hurt: 'Hurts', bounce: 'Bounces', ladder: 'Ladder', water: 'Water', goal: 'Goal', checkpoint: 'Checkpoint' };
const spare = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#=%-^~+*,_';

/** Tiles to paint with, and what each of them does. */
export function TileFields({ node, project, patch, brush, setBrush, openSheet, fail }: {
  node: GameNode; project: GameProject; patch: Patch; brush: TileBrush | null; setBrush: (brush: TileBrush | null) => void; openSheet: (name: string) => void; fail: (reason: string) => void;
}) {
  const tiles = node.tiles!, sheets = project.sprites ?? {}, [shown, show] = useState(Object.keys(tiles.key)[0]);
  const chosen = brush && brush.tile !== '.' ? brush.tile : shown, kind = tiles.key[chosen] as TileKind | undefined;
  const put = (fields: Partial<TileKind>, group?: string) => patch({ tiles: { ...tiles, key: { ...tiles.key, [chosen]: { ...kind, ...fields } } } }, group);
  const pick = (tile: string) => { if (tile !== '.') show(tile); setBrush({ ...brush, tile }); };
  function add() {
    const char = [...spare].find(c => !(c in tiles.key));
    if (!char) return fail('This map has all the tiles it can have.');
    if (!patch({ tiles: { ...tiles, key: { ...tiles.key, [char]: kind ? { ...kind } : { color: '#8d99ae', touch: 'solid' } } } })) return;
    show(char);
    setBrush({ ...brush, tile: char });
  }
  const frames = kind?.sheet !== undefined && sheets[kind.sheet] ? sheetFrames(sheets[kind.sheet]) : 0;
  return <>
    <div className="tile-key" role="group" aria-label="Tiles">
      {Object.entries(tiles.key).map(([char, tile]) => <button key={char} aria-label={'Paint ' + char} title={(touchNames[tile.touch ?? ''] ?? 'Picture only') + ' (' + char + ')'}
        aria-pressed={brush?.tile === char} disabled={node.hidden} onClick={() => pick(char)}>
        {tile.sheet === undefined ? <i style={{ background: tile.color }}/> : <img className="pixels" src={tilePicture(tile, sheets)} alt=""/>}</button>)}
      <button className="erase" title="Erase tiles" aria-pressed={brush?.tile === '.'} disabled={node.hidden} onClick={() => pick('.')}><Eraser/></button>
      <button className="erase" title="Add a tile" onClick={add}><Plus/></button>
    </div>
    {brush ? <>
      <Check label="Paint blocks" value={!!brush.block} change={block => setBrush({ ...brush, block })}/>
      <p>Drag in the scene to paint. Shift-drag paints a block, right-drag moves the view, and the map grows where you paint outside it.</p>
      <div className="actions"><button onClick={() => setBrush(null)}>Done painting<X size={14}/></button></div>
    </> : <p>Pick a tile, then paint in the scene.</p>}
    {kind && <>
      <label className="field"><span>Tile {chosen}</span><select aria-label="What the tile does" value={kind.touch ?? ''} onChange={e => put({ touch: e.target.value as TileKind['touch'] || undefined })}>
        <option value="">Picture only</option>{tileTouches.map(t => <option key={t} value={t}>{touchNames[t]}</option>)}</select></label>
      <label className="field"><span>Picture</span><select value={kind.sheet ?? ''} onChange={e => patch({ tiles: { ...tiles, key: { ...tiles.key, [chosen]:
        { ...(e.target.value ? { sheet: e.target.value, frame: 0 } : { color: kind.color ?? '#8d99ae' }), ...(kind.touch && { touch: kind.touch }) } } } })}>
        <option value="">Plain colour</option>{Object.keys(sheets).map(name => <option key={name}>{name}</option>)}</select></label>
      {kind.sheet === undefined ? <ColorField color={kind.color} change={color => put({ color }, 'tile-color')}/> : <>
        {frames > 1 && <Slider label="Frame" max={frames - 1} step={1} value={kind.frame ?? 0} change={frame => put({ frame }, 'tile-frame')}/>}
        {frames > 1 && <Check label="Other top edge" value={kind.top !== undefined} change={on => put({ top: on ? kind.frame ?? 0 : undefined })}/>}
        {kind.top !== undefined && <Slider label="Top frame" max={frames - 1} step={1} value={kind.top} change={top => put({ top }, 'tile-top')}/>}
        <div className="actions"><button onClick={() => openSheet(kind.sheet!)}><Paintbrush/>Edit sprite</button></div>
      </>}
    </>}
    <Amount label="Tile size" min={.05} max={100} step={.25} value={tiles.size} onChange={size => patch({ tiles: { ...tiles, size } }, 'tile-size')}/>
  </>;
}

/** What an object does in a 2D game. */
export function FlatObjectFields({ node, project, patch }: { node: GameNode; project: GameProject; patch: Patch }) {
  const flat = node.flat ?? {}, { move } = flat;
  function set(fields: Partial<FlatNode>, group?: string) {
    const next = Object.fromEntries(Object.entries({ ...flat, ...fields }).filter(([, value]) => value !== undefined)) as FlatNode;
    return patch({ flat: Object.keys(next).length ? next : undefined }, group);
  }
  if (node.role === 'player') return <p>{project.flat!.view === 'side' ? 'Move with A and D or the arrow keys, jump with Space or W.' : 'Move with WASD or the arrow keys.'}
    {project.flat!.shot && ' Hold F to fire.'} Its rules are in the scene settings under 2D game.</p>;
  const levels = (project.levels ?? []).map(level => level.id);
  return <>
    <label className="field"><span>Touching it</span><select value={flat.touch ?? ''} onChange={e => set({ touch: e.target.value as FlatNode['touch'] || undefined })}>
      <option value="">Nothing</option>{flatTouches.map(t => <option key={t} value={t}>{touchNames[t]}</option>)}</select></label>
    {flat.touch === 'hurt' && <>
      <Check label="Jumping defeats it" value={!!flat.stomp} change={stomp => set({ stomp: stomp || undefined })}/>
      <Amount label="Health" min={1} max={1000} step={1} value={flat.health ?? 1} onChange={health => set({ health: Math.round(health) }, 'flat-health')}/>
    </>}
    {flat.touch === 'goal' && levels.length > 0 && <label className="field"><span>Opens level</span><select value={flat.level ?? ''} onChange={e => set({ level: e.target.value || undefined })}>
      <option value="">Win the game</option>{levels.map(name => <option key={name}>{name}</option>)}</select></label>}
    <label className="field"><span>Movement</span><select value={move?.kind ?? ''} onChange={e => {
      const kind = e.target.value as NonNullable<FlatNode['move']>['kind'] | '';
      set({ move: kind ? { kind, speed: move?.speed ?? 2, ...(kind === 'fly' && { by: move?.by ?? [4, 0] }) } : undefined });
    }}>
      <option value="">Stands still</option><option value="walk">Walks, turns at edges</option><option value="fly">There and back</option><option value="chase">Chases the player</option></select></label>
    {move && <Amount label="Its speed" min={0} max={60} value={move.speed} onChange={speed => set({ move: { ...move, speed } }, 'flat-speed')}/>}
    {move?.kind === 'fly' && <>
      <Amount label="Goes across" min={-1000} max={1000} value={move.by![0]} onChange={x => set({ move: { ...move, by: [x, move.by![1]] } }, 'flat-by')}/>
      <Amount label="Goes up" min={-1000} max={1000} value={move.by![1]} onChange={y => set({ move: { ...move, by: [move.by![0], y] } }, 'flat-by')}/>
    </>}
    {move?.kind === 'chase' && <Amount label="Sees within" min={0} max={1000} value={move.range ?? 7} onChange={range => set({ move: { ...move, range } }, 'flat-range')}/>}
    <Slider label="Moves with view" value={flat.parallax ?? 0} change={parallax => set({ parallax: parallax || undefined }, 'flat-parallax')}/>
    <p>Moves with view is for backgrounds: at 1 a picture stays on the screen, and in between it looks far away. The Z position decides what is in front.</p>
  </>;
}
