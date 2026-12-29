import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactNode } from 'react';
import { BrowseExamples } from './ExamplesPanel';
import { Menu } from './Menu';
import { createFlatPiece, flatPieces, models, primitives, type FlatPiece, type GameNode, type GameProject, type NodeKind } from '@softn/game';
import { framePicture, tilePicture } from './flatEdit';
import { hasAssets, type OwnAsset } from './gameAssets';
import { GameCards } from './GameCards';
import type { Spot, Stage } from './Viewport';
import { Timeline, type TimelineProps } from './Timeline';
import { Box, Cat, ChevronDown, ChevronRight, Circle, CircleDollarSign, Cone, Cylinder, Eye, EyeOff, Globe2,
  Check, ChevronUp, Filter, Image as ImageIcon, LayoutGrid, Paintbrush, Folder, FolderOpen, Lamp, Landmark, Layers, Leaf, Mountain, Plus, Search, Settings2, Shapes, Upload, Waypoints } from 'lucide-react';

const icons = {
  maple: Leaf, gate: Landmark, fox: Cat, lantern: Lamp, coin: CircleDollarSign, island: Mountain,
  box: Box, sphere: Circle, cone: Cone, cylinder: Cylinder, mesh: Waypoints, terrain: Mountain, gltf: Box,
  sprite: ImageIcon, tiles: LayoutGrid,
} satisfies Record<NodeKind, unknown>;
const names = {
  maple: 'Maple', gate: 'Torii gate', fox: 'Fox', lantern: 'Lantern', coin: 'Coin', island: 'Island',
  box: 'Cube', sphere: 'Sphere', cone: 'Cone', cylinder: 'Cylinder', mesh: 'Mesh', terrain: 'Terrain', gltf: 'Butterfly',
};

export function NodeIcon({ kind }: { kind: NodeKind }) {
  const Icon = icons[kind];
  return <Icon className={'icon-' + kind} size={16} />;
}

export type FlatAsset = `2d-${FlatPiece}`;
/** What comes with the editor, for any game. */
export type KitAsset = Exclude<NodeKind, 'mesh' | 'sprite' | 'tiles'> | FlatAsset;
export type Asset = KitAsset | OwnAsset;
const gallery = [models[0], 'gltf', ...models.slice(1)] as const;
const shapes = [...primitives, 'terrain'] as const;
export const assets = [...gallery, ...shapes];
const flatAssets = flatPieces.map(piece => `2d-${piece}` as const);
/** The piece of the 2D kit that an asset stands for. */
export const flatPieceOf = (kind: KitAsset) => kind.startsWith('2d-') ? kind.slice(3) as FlatPiece : undefined;
export const assetName = (kind: KitAsset) => {
  const piece = flatPieceOf(kind);
  return piece ? piece[0].toUpperCase() + piece.slice(1) : names[kind as keyof typeof names];
};

// Drawn from the same models as the game by scripts/draw-asset-pictures.mjs.
const pictures: Record<string, string> = import.meta.glob('./assets/*.webp', { eager: true, query: '?url&no-inline', import: 'default' });
/** The kit's pictures are drawn from its own pixels. */
function picture(kind: KitAsset) {
  const piece = flatPieceOf(kind);
  if (!piece) return pictures['./assets/' + kind + '.webp'];
  const { node: { sprite, tiles }, sprites } = createFlatPiece(piece);
  if (tiles) return tilePicture(tiles.key['#'], sprites);
  const sheet = sprites[sprite!.sheet];
  return framePicture(sheet, sprite!.frame ?? sheet.clips?.[sprite!.clip ?? '']?.frames[0] ?? 0);
}

/** Drag a card out over the scene. The browser's own drag and drop hides where the
 * pointer is until it is released, so follow the pointer instead. */
function useCardDrag(add: (kind: Asset, at?: Spot) => void, drag: (kind?: Asset, at?: Spot) => void) {
  const [ghost, setGhost] = useState<Spot & { picture?: string }>();
  const end = useRef<() => void>();
  // The browser also reports a click when the card is dropped back on itself.
  const dragged = useRef(false);
  useEffect(() => () => end.current?.(), []);
  function down(e: PointerEvent, kind: Asset, picture?: string) {
    dragged.current = false;
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const from = { x: e.clientX, y: e.clientY };
    let over: Spot | undefined;
    const move = (event: globalThis.PointerEvent) => {
      const at = { x: event.clientX, y: event.clientY };
      if (!dragged.current && Math.hypot(at.x - from.x, at.y - from.y) < 6) return;
      dragged.current = true;
      over = document.elementFromPoint(at.x, at.y)?.matches('canvas.viewport') ? at : undefined;
      drag(kind, over);
      setGhost(over ? undefined : { ...at, picture });
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      document.removeEventListener('keydown', key, true);
      end.current = undefined;
      setGhost(undefined);
      drag();
    };
    const up = () => {
      const at = over;
      stop();
      if (at) add(kind, at);
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !dragged.current) return;
      event.stopPropagation();
      stop();
    };
    end.current?.();
    end.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    document.addEventListener('keydown', key, true);
  }
  return { ghost, down, dragged };
}

export function AssetLibrary({ project, previewId, stage, openFile, add, drag, arm, importFile, sprites, flat, selected, patch, bone, selectBone }: TimelineProps & {
  project: GameProject;
  /** Another one for another game. */
  previewId: string;
  /** The view that draws the things of this game. Left out when there is no 3D view. */
  stage?: MutableRefObject<Stage | null>;
  openFile: (name?: string) => void;
  /** The scene is a 2D game. */
  flat: boolean;
  /** Open the sprite sheets of the project. */
  sprites: () => void;
  add: (kind: Asset, at?: Spot) => void;
  /** Follow an asset over the scene. Without a kind the drag has ended. */
  drag: (kind?: Asset, at?: Spot) => void;
  /** Wait for a tap on the scene. Left out when there is no 3D view to tap. */
  arm?: (kind: Asset) => void;
  importFile: () => void;
}) {
  const animated = selected?.model && (selected.model.bones.length || selected.model.clips.length) ? selected : undefined;
  const animatedId = animated?.id;
  // An empty scene starts with what is ready-made. Any other one is about its own things.
  const kit = flat ? '2D' as const : 'Ready-made' as const, own = hasAssets(project);
  const [shelf, setShelf] = useState<'This game' | '2D' | 'Ready-made' | 'Primitives'>(own ? 'This game' : kit);
  const [timeline, setTimeline] = useState(!!animated);
  const tab = animated && timeline ? 'Timeline' : shelf === '2D' && !flat ? kit : shelf;
  const opened = useRef(previewId);
  useEffect(() => {
    if (opened.current === previewId) return;
    opened.current = previewId;
    setShelf(now => own ? 'This game' : now === 'This game' ? kit : now);
  }, [previewId, own, kit]);
  const [folded, setFolded] = useState(() => matchMedia('(max-height: 490px)').matches);
  useEffect(() => {
    const short = matchMedia('(max-height: 490px)');
    const fit = () => setFolded(short.matches);
    short.addEventListener('change', fit);
    return () => short.removeEventListener('change', fit);
  }, []);
  useEffect(() => {
    setTimeline(!!animatedId);
    if (animatedId && !matchMedia('(max-height: 490px)').matches) setFolded(false);
  }, [animatedId]);
  function select(next: typeof tab) {
    setTimeline(next === 'Timeline');
    if (next !== 'Timeline') setShelf(next);
    setFolded(false);
  }
  const { ghost, down, dragged } = useCardDrag(add, drag);
  function pick(e: { nativeEvent: Event }, kind: Asset) {
    if (dragged.current) return;
    if (arm && (e.nativeEvent as globalThis.PointerEvent).pointerType === 'touch') arm(kind);
    else add(kind);
  }
  return <section className={'library' + (tab === 'Timeline' ? ' timeline-active' : '')} data-folded={folded}>
    <div className="bar">
      <h2><Shapes />Assets</h2>
      {([['This game', 'What this game is made of'], ...flat ? [['2D', 'Ready-made parts of a 2D game']] as const : [],
        ['Ready-made', 'Models that come with Game Studio, for any game'], ['Primitives', 'Simple shapes to build with']] as const).map(([t, title]) =>
        <button key={t} title={title} aria-pressed={tab === t} onClick={() => select(t)}>{t}</button>)}
      {animated && <button aria-pressed={tab === 'Timeline'} onClick={() => select('Timeline')}>Timeline</button>}
      {flat && <button className="edit-sprites" onClick={sprites} title="Draw pictures, cut up images and make animations"><Paintbrush/><span>Edit sprites</span></button>}
      <button className="import" aria-label="Import 3D" onClick={importFile} title="Select Blender, Godot, OBJ, GLB or glTF with its textures and buffers"><Upload /><span>Import 3D</span></button>
      <button className="fold-assets" title={folded ? 'Show assets' : 'Collapse assets'} aria-expanded={!folded}
        onClick={() => setFolded(!folded)}>{folded ? <ChevronUp/> : <ChevronDown/>}</button>
    </div>
    {animated && tab === 'Timeline' ?
      <Timeline selected={animated} patch={patch} bone={bone} selectBone={selectBone}/> :
      <div className={'cards' + (tab === 'This game' ? ' own' : '')} key={tab} onWheel={e => {
        // A wheel that only turns up and down moves along the row.
        if (!e.deltaX && !e.shiftKey && !e.ctrlKey) e.currentTarget.scrollLeft += e.deltaY;
      }}>
        {tab === 'This game' ? <GameCards project={project} stage={stage} openFile={openFile} hold={down} pick={pick}/> :
          (tab === '2D' ? flatAssets : tab === 'Primitives' ? flat ? primitives : shapes : gallery).map(kind =>
          <button key={kind} title={'Add ' + assetName(kind)} onPointerDown={e => down(e, kind, picture(kind))} onClick={e => pick(e, kind)}>
            <span aria-hidden="true"><img className={flatPieceOf(kind) && 'pixels'} src={picture(kind)} alt="" width="192" height="152" draggable={false}/></span>
            {assetName(kind)}
          </button>)}
      </div>}
    {ghost && (ghost.picture ? <img className="card-ghost" src={ghost.picture} alt="" style={{ left: ghost.x, top: ghost.y }}/> :
      <Box className="card-ghost" style={{ left: ghost.x, top: ghost.y }}/>)}
  </section>;
}

export function AddList({ add, flat }: { add: (kind: KitAsset) => void; flat: boolean }) {
  return <>{[...flat ? flatAssets : [], ...flat ? primitives : shapes, ...gallery].map(kind =>
    <button key={kind} onClick={() => add(kind)}><NodeIcon kind={kind === '2d-level' ? 'tiles' : flatPieceOf(kind) ? 'sprite' : kind as NodeKind} />{assetName(kind)}</button>)}</>;
}

interface TreeProps {
  browse: () => void;
  settings: () => void;
  project: GameProject;
  selected?: GameNode;
  group: GameNode[];
  choose: (id?: string, add?: boolean) => void;
  chooseMany: (ids: string[]) => void;
  toggle: (nodes: GameNode[]) => void;
  focus: () => void;
  children: ReactNode;
}

const filters = ['All objects', 'Player', 'Pickup', 'Solid', 'Scenery', 'Hidden'] as const;

export function SceneTree({ project, selected, group, choose, chooseMany, toggle, focus, children, browse, settings }: TreeProps) {
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [role, setRole] = useState<typeof filters[number]>('All objects');
  const list = useRef<HTMLDivElement>(null);
  const query = filter.trim().toLowerCase();
  const filtered = !!query || role !== 'All objects';
  const matches = project.nodes.filter(n => (role === 'All objects' || (role === 'Hidden' ? n.hidden : n.role === role.toLowerCase())) &&
    (!query || [n.name, n.id, n.kind, n.role].some(s => s.toLowerCase().includes(query))));
  const [closed, setClosed] = useState<readonly string[]>([]);
  // Members of a group stand together where the first of them is.
  const rows: ({ group: string; nodes: GameNode[] } | GameNode)[] = [];
  const folders = new Map<string, GameNode[]>();
  for (const node of matches) {
    if (filtered || node.group === undefined) { rows.push(node); continue; }
    let nodes = folders.get(node.group);
    if (!nodes) {
      folders.set(node.group, nodes = []);
      rows.push({ group: node.group, nodes });
    }
    nodes.push(node);
  }
  const order = rows.flatMap(row => 'nodes' in row ? closed.includes(row.group) ? [] : row.nodes : [row]);
  const anchor = useRef<string>();
  function pick(e: MouseEvent, node: GameNode) {
    const from = order.findIndex(n => n.id === (anchor.current ?? selected?.id)), to = order.indexOf(node);
    if (!e.shiftKey || from < 0) {
      anchor.current = node.id;
      return choose(node.id, e.ctrlKey || e.metaKey);
    }
    const range = order.slice(Math.min(from, to), Math.max(from, to) + 1).map(n => n.id);
    if (from > to) range.reverse();
    chooseMany(range);
  }
  function move(e: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || !(e.target as Element).matches('.node')) return;
    e.preventDefault();
    const names = Array.from(list.current!.querySelectorAll<HTMLElement>('.node'));
    names[names.indexOf(e.target as HTMLElement) + step]?.focus();
  }
  useEffect(() => {
    // Only the list may move. Scrolling the row itself into view would also decide
    // where the Tab key starts, before anybody has pressed a key.
    const row = list.current?.querySelector('.selected.lead')?.getBoundingClientRect(), box = list.current?.getBoundingClientRect();
    if (!row?.height || !box) return;
    list.current!.scrollTop += Math.min(0, row.top - box.top) || Math.max(0, row.bottom - box.bottom);
  }, [selected?.id, collapsed]);
  const line = (node: GameNode, inside = false) =>
    <div key={node.id} className={'row child' + (inside ? ' inside' : '') + (node.hidden ? ' hidden' : '') +
      (group.includes(node) ? ' selected' : '') + (selected === node ? ' lead' : '')}>
      <button className="node" title={node.id} aria-pressed={group.includes(node)} onClick={e => pick(e, node)} onDoubleClick={focus}>
        <NodeIcon kind={node.kind}/><span>{node.name}</span>
      </button>
      <button className="icon eye" title={(node.hidden ? 'Show ' : 'Hide ') + node.name} onClick={() => toggle([node])}>
        {node.hidden ? <EyeOff /> : <Eye />}
      </button>
    </div>;
  return <aside className="tree panel">
    <div className="bar"><h2><Layers />Scene <small aria-label="Object count">{filtered ? matches.length + '/' : ''}{project.nodes.length}</small></h2>{children}</div>
    <div className="tree-search"><label className="search"><Search size={15}/><input aria-label="Search objects" type="search" placeholder="Search objects" value={filter}
      onChange={e => setFilter(e.target.value)} onKeyDown={e => {
        if (e.key === 'Escape') { setFilter(''); e.currentTarget.blur(); }
        if (e.key === 'Enter' && matches.length) choose(matches[0].id);
      }}/></label>
      <Menu className="object-filter" title="Filter objects" label={<Filter/>}>
        {filters.map(label => <button key={label} aria-pressed={role === label} onClick={() => setRole(label)}>
          {label}{role === label && <Check/>}
        </button>)}
      </Menu>
    </div>
    {role !== 'All objects' && <button className="filter-clear" onClick={() => setRole('All objects')}>{role} · Clear filter</button>}
    <div className="tree-list" ref={list} onKeyDown={move}>
      <div className="row root-row">
        <button className="icon" title={collapsed ? 'Expand scene' : 'Collapse scene'} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <ChevronRight/> : <ChevronDown/>}
        </button>
        <button className="node" onClick={settings} aria-pressed={!selected}>
          <Globe2 size={16}/><span>{project.name}</span>
        </button>
      </div>
      {(!collapsed || filtered) && rows.map(row => {
        if (!('nodes' in row)) return line(row);
        const shut = closed.includes(row.group), hidden = row.nodes.every(n => n.hidden);
        const chosen = row.nodes.every(n => group.includes(n));
        return <div key={'group ' + row.group} role="group" aria-label={row.group}>
          <div className={'row child folder' + (hidden ? ' hidden' : '')}>
            <button className="icon" title={(shut ? 'Expand ' : 'Collapse ') + row.group} aria-expanded={!shut}
              onClick={() => setClosed(shut ? closed.filter(name => name !== row.group) : [...closed, row.group])}>
              {shut ? <ChevronRight/> : <ChevronDown/>}
            </button>
            <button className="node" aria-pressed={chosen} title={'Select everything in ' + row.group}
              onClick={() => chooseMany(row.nodes.map(n => n.id))}>
              {shut ? <Folder size={16}/> : <FolderOpen size={16}/>}<span>{row.group}</span><small>{row.nodes.length}</small>
            </button>
            <button className="icon eye" title={(hidden ? 'Show ' : 'Hide ') + row.group} onClick={() => toggle(row.nodes)}>
              {hidden ? <EyeOff/> : <Eye/>}
            </button>
          </div>
          {!shut && row.nodes.map(node => line(node, true))}
        </div>;
      })}
      {!matches.length && (filtered ? <p>No matching objects</p> : <p><Plus size={14}/> Add a model or primitive to get started.</p>)}
    </div>
    <BrowseExamples open={browse}/>
    <button className="settings" aria-pressed={!selected} onClick={settings}><Settings2/>Scene settings<ChevronRight/></button>
  </aside>;
}
