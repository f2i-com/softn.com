import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BrowseExamples } from './ExamplesPanel';
import { Menu } from './Menu';
import * as THREE from 'three';
import { createModel, disposeModel, disposeObject, makeNode, models, parseModel, primitives, type GameNode, type GameProject, type NodeKind } from '@softn/game';
import { butterflySource } from './butterfly';
import { initialGraphics } from './viewportGraphics';
import { Timeline, type TimelineProps } from './Timeline';
import { Box, Cat, ChevronDown, ChevronRight, Circle, CircleDollarSign, Cone, Cylinder, Eye, EyeOff, Globe2,
  Check, ChevronUp, Filter, Lamp, Landmark, Layers, Leaf, Mountain, Plus, Search, Settings2, Shapes, Upload, Waypoints } from 'lucide-react';

const icons = {
  maple: Leaf, gate: Landmark, fox: Cat, lantern: Lamp, coin: CircleDollarSign, island: Mountain,
  box: Box, sphere: Circle, cone: Cone, cylinder: Cylinder, mesh: Waypoints, terrain: Mountain, gltf: Box,
};
const names = {
  maple: 'Maple', gate: 'Torii gate', fox: 'Fox', lantern: 'Lantern', coin: 'Coin', island: 'Island',
  box: 'Cube', sphere: 'Sphere', cone: 'Cone', cylinder: 'Cylinder', mesh: 'Mesh', terrain: 'Terrain', gltf: 'Butterfly',
};

export function NodeIcon({ kind }: { kind: NodeKind }) {
  const Icon = icons[kind];
  return <Icon className={'icon-' + kind} size={16} />;
}

type Asset = Exclude<NodeKind, 'mesh'>;
const gallery = [models[0], 'gltf', ...models.slice(1)] as const;
const shapes = [...primitives, 'terrain'] as const;
export const assets: Asset[] = [...gallery, ...shapes];

// One short-lived renderer for the whole catalogue, using the same models as the game.
let thumbnails: ReturnType<typeof makeThumbnails> | undefined;
async function makeThumbnails() {
  const images: Partial<Record<Asset, string>> = {};
  // The built-in icons already identify every model. Avoid competing with
  // the scene for a second GPU context when opening Studio on a phone.
  const graphics = initialGraphics();
  if (graphics.mode !== 'webgl' || graphics.profile !== 'standard') return images;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!context) return images;
  let renderer: THREE.WebGLRenderer | undefined;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, context });
    await drawThumbnails(renderer, images);
    return images;
  } finally {
    renderer?.dispose();
    context.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

async function drawThumbnails(renderer: THREE.WebGLRenderer, images: Partial<Record<Asset, string>>) {
  renderer.setSize(192, 152);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 192 / 152, 0.01, 200);
  const sun = new THREE.DirectionalLight(0xfff0df, 2.6);
  sun.position.set(-2, 5, 4);
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0xd4d2ff, 1.9));
  for (const kind of assets) {
    const model = kind === 'gltf' ? (await parseModel(butterflySource())).scene : createModel(makeNode(kind, kind));
    if (kind === 'gltf') model.rotation.x = 0.8;
    scene.add(model);
    const bounds = new THREE.Box3().setFromObject(model);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const extent = Math.max(size.x * 0.92, size.y + size.z * 0.24);
    camera.position.set(kind === 'gate' || kind === 'gltf' ? 0.18 : 0.57,
      kind === 'island' || kind === 'terrain' ? 0.85 : 0.4, 1).setLength(extent * 2.62).add(center);
    camera.lookAt(center);
    try {
      renderer.render(scene, camera);
      images[kind] = renderer.domElement.toDataURL();
    } finally {
      if (kind === 'gltf') { scene.remove(model); disposeModel(model); }
      else disposeObject(model);
    }
  }
}

export function AssetLibrary({ add, importFile, selected, patch, bone, selectBone }: TimelineProps & {
  add: (kind: Asset) => void;
  importFile: () => void;
}) {
  const animated = selected?.model && (selected.model.bones.length || selected.model.clips.length) ? selected : undefined;
  const animatedId = animated?.id;
  const [tab, setTab] = useState<'Models' | 'Primitives' | 'Timeline'>(animated ? 'Timeline' : 'Models');
  const [folded, setFolded] = useState(() => matchMedia('(max-height: 490px)').matches);
  useEffect(() => {
    const short = matchMedia('(max-height: 490px)');
    const fit = () => setFolded(short.matches);
    short.addEventListener('change', fit);
    return () => short.removeEventListener('change', fit);
  }, []);
  useEffect(() => {
    setTab(animatedId ? 'Timeline' : 'Models');
    if (animatedId && !matchMedia('(max-height: 490px)').matches) setFolded(false);
  }, [animatedId]);
  function select(next: typeof tab) {
    setTab(next);
    setFolded(false);
  }
  const [pictures, setPictures] = useState<Partial<Record<Asset, string>>>({});
  useEffect(() => { void (thumbnails ??= makeThumbnails()).then(setPictures).catch(console.error); }, []);
  return <section className={'library' + (animated && tab === 'Timeline' ? ' timeline-active' : '')} data-folded={folded}>
    <div className="bar">
      <h2><Shapes />Assets</h2>
      {(['Models', 'Primitives'] as const).map(t =>
        <button key={t} aria-pressed={tab === t} onClick={() => select(t)}>{t}</button>)}
      {animated && <button aria-pressed={tab === 'Timeline'} onClick={() => select('Timeline')}>Timeline</button>}
      <button className="import" aria-label="Import 3D" onClick={importFile} title="Select Blender, Godot, OBJ, GLB or glTF with its textures and buffers"><Upload /><span>Import 3D</span></button>
      <button className="fold-assets" title={folded ? 'Show assets' : 'Collapse assets'} aria-expanded={!folded}
        onClick={() => setFolded(!folded)}>{folded ? <ChevronUp/> : <ChevronDown/>}</button>
    </div>
    {animated && tab === 'Timeline' ?
      <Timeline selected={animated} patch={patch} bone={bone} selectBone={selectBone}/> :
      <div className="cards">
        {(tab === 'Primitives' ? shapes : gallery).map(kind =>
          <button key={kind} title={'Add ' + names[kind]} onClick={() => add(kind)}>
            <span aria-hidden="true">{pictures[kind] ? <img src={pictures[kind]} alt="" /> : <NodeIcon kind={kind} />}</span>
            {names[kind]}
          </button>)}
      </div>}
  </section>;
}

export function AddList({ add }: { add: (kind: Asset) => void }) {
  return <>{[...shapes, ...gallery].map(kind =>
    <button key={kind} onClick={() => add(kind)}><NodeIcon kind={kind} />{names[kind]}</button>)}</>;
}

interface TreeProps {
  browse: () => void;
  settings: () => void;
  project: GameProject;
  selected?: GameNode;
  choose: (id?: string) => void;
  toggle: (node: GameNode) => void;
  focus: () => void;
  children: ReactNode;
}

const filters = ['All objects', 'Player', 'Pickup', 'Solid', 'Scenery', 'Hidden'] as const;

export function SceneTree({ project, selected, choose, toggle, focus, children, browse, settings }: TreeProps) {
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [role, setRole] = useState<typeof filters[number]>('All objects');
  const list = useRef<HTMLDivElement>(null);
  const query = filter.trim().toLowerCase();
  const filtered = !!query || role !== 'All objects';
  const matches = project.nodes.filter(n => (role === 'All objects' || (role === 'Hidden' ? n.hidden : n.role === role.toLowerCase())) &&
    (!query || [n.name, n.id, n.kind, n.role].some(s => s.toLowerCase().includes(query))));
  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('.selected');
    if (el && el.clientHeight) el.scrollIntoView({ block: 'nearest' });
  }, [selected?.id, collapsed]);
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
    <div className="tree-list" ref={list}>
      <div className="row root-row">
        <button className="icon" title={collapsed ? 'Expand scene' : 'Collapse scene'} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <ChevronRight/> : <ChevronDown/>}
        </button>
        <button className="node" onClick={settings} aria-pressed={!selected}>
          <Globe2 size={16}/><span>{project.name}</span>
        </button>
      </div>
      {(!collapsed || filtered) && matches.map(node =>
        <div key={node.id} className={'row child' + (node.hidden ? ' hidden' : '') + (selected === node ? ' selected' : '')}>
          <button className="node" title={node.id} aria-pressed={selected === node} onClick={() => choose(node.id)} onDoubleClick={focus}>
            <NodeIcon kind={node.kind}/><span>{node.name}</span>
          </button>
          <button className="icon eye" title={(node.hidden ? 'Show ' : 'Hide ') + node.name} onClick={() => toggle(node)}>
            {node.hidden ? <EyeOff /> : <Eye />}
          </button>
        </div>)}
      {!matches.length && (filtered ? <p>No matching objects</p> : <p><Plus size={14}/> Add a model or primitive to get started.</p>)}
    </div>
    <BrowseExamples open={browse}/>
    <button className="settings" aria-pressed={!selected} onClick={settings}><Settings2/>Scene settings<ChevronRight/></button>
  </aside>;
}
