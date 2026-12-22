import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Mark } from '@softn/brand';
import { BookOpen, Box, CheckCheck, ChevronDown, Code2, Database, Download, FilePlus2, Focus, FolderOpen, Gamepad2, House, RotateCcw,
  Grid2x2, Keyboard, Magnet, Maximize, Minimize, MousePointer2, Move, Orbit, Pause, Pencil, Play, Plus,
  Redo2, Rotate3d, PanelLeft, PanelRight, Folder, Save, Scaling, Square, TriangleAlert, Undo2, Workflow, X } from 'lucide-react';
import { createAnimation, createProject, inspectModel, makeNode, parseOBJ, primitives, validateProject, removeMotionNode,
  unpackPrefab, type GameNode, type GameProject, type Primitive, type TerrainBrush } from '@softn/game';
import { PrefabLibrary } from './PrefabLibrary';
import { butterflySource } from './butterfly';
import { embedGltf } from './importModel';
import { Menu } from './Menu';
import { OpenIn } from './OpenIn';
import { ExamplesPanel, QuickExamples } from './ExamplesPanel';
import type { GameExample } from './examples';
import type { EditorHost } from './editorHost';
import { Shortcuts } from './Shortcuts';
import { GraphEditor } from './GraphEditor';
import { bundleGame, projectFile, starterCode } from './bundle';
import { parseGameProject, projectFromBundle } from './restore';
import { AddList, AssetLibrary, SceneTree, type assets } from './library';
import { download, PreviewId, useProject } from './projectState';
import { BackendEditor } from './BackendEditor';
import { SourceEditor } from './SourceEditor';
import { Viewport, type Tool, type View } from './Viewport';
import { initialGraphics, initialProfile, type GraphicsState } from './viewportGraphics';
import { Player } from './Player';
import type { LightHandle } from './LightingFields';
import { Inspector } from './Inspector';
import { ProjectImport, type ImportChoice } from './ProjectImport';

const AgentPreview = lazy(() => import('./AgentPreview'));
const StudioAgent = lazy(() => import('./StudioAgent'));

const tools = [
  ['select', MousePointer2, 'Select (Q)'], ['translate', Move, 'Move (W)'],
  ['rotate', Rotate3d, 'Rotate (E)'], ['scale', Scaling, 'Scale (R)'],
] as const;

function Script({ project, change }: { project: GameProject; change: (data: Partial<GameProject>, group?: string) => void }) {
  const code = project.code ?? starterCode;
  const reference = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const tall = matchMedia('(min-height: 620px)');
    const fit = () => { if (reference.current) reference.current.open = tall.matches; };
    fit();
    tall.addEventListener('change', fit);
    return () => tall.removeEventListener('change', fit);
  }, []);
  return <div className="script">
    <div className="bar">
      <h2><Code2/>game.{project.language ?? 'js'}</h2>
      <select aria-label="Script language" value={project.language ?? 'js'} onChange={e => change({ language: e.target.value as 'js' | 'ts' })}>
        <option value="js">JavaScript</option><option value="ts">TypeScript</option>
      </select>
    </div>
    <SourceEditor label="Game script" language={project.language ?? 'js'} value={code} onChange={code => change({ code }, 'code')}/>
    <details ref={reference} className="reference">
      <summary><Code2/>Game API<ChevronDown/></summary>
      {project.backend && <p><code>{"fetch('/api/scores').then(r => r.json())"}</code> calls the starter backend. Test your routes in Backend.</p>}
      <p><code>game.objects.get(id)</code> returns a Three.js object. Select an object to see its ID below.</p>
      <p><code>game.keys.has(&apos;a&apos;)</code> checks input. <code>game.jump()</code> and <code>game.restart()</code> control play.</p>
      <p><code>game.time</code> is in seconds. Read <code>game.score</code> and <code>game.won</code> for progress.</p>
      <p><code>game.physics.impulse(id, [0, 6, 0])</code> launches a dynamic body. Logic runs alongside these hooks.</p>
    </details>
  </div>;
}

const home = import.meta.env.DEV && !import.meta.env.VITE_GAME_URL ? 'http://localhost:1421/' : '/';

export function App({ initial, connection, example }: {
  initial?: GameProject; connection?: { host: EditorHost; port: MessagePort }; example?: string;
}) {
  const { project, previewId, commit, patch, saved, undo, redo, canUndo, canRedo, error, setError,
    behind, loadOther, unreadable, downloadUnreadable, removeUnreadable } = useProject(initial, example);
  useEffect(() => {
    if (!connection) return;
    const { port } = connection;
    port.onmessage = event => {
      if (event.data === 'collect') port.postMessage({ type: 'snapshot', project });
    };
    port.postMessage({ type: 'status', changed: project !== initial });
    return () => { port.onmessage = null; };
  }, [connection, initial, project]);
  const [id, setId] = useState<string | undefined>(() => project.nodes.find(n => n.role === 'player')?.id ?? project.nodes[0]?.id);
  const selected = project.nodes.find(node => node.id === id);
  const [tool, setTool] = useState<Tool>('select');
  const [grid, setGrid] = useState(true);
  const [handle,editLight] = useState<LightHandle>();
  const [snap, setSnap] = useState(false);
  const [tab, setTab] = useState<'Scene' | 'Script' | 'Logic' | 'Backend'>('Scene');
  const [brush, setBrush] = useState<TerrainBrush | null>(null);
  const [bone, selectBone] = useState(0);
  const activeBone = selected?.model?.bones[bone] !== undefined ? bone : 0;
  const [exampleQuery, setExampleQuery] = useState<string>();
  const [shortcuts, setShortcuts] = useState(false);
  const [loading, setLoading] = useState(false);
  const [hidden, hideNotice] = useState('');
  const [downloaded, setDownloaded] = useState('');
  const kept = unreadable[0];
  const [importing, setImporting] = useState<ImportChoice>();
  const [prefabs, showPrefabs] = useState(false);
  const [simulation, showSimulation] = useState(false);
  const [authoring, showAuthoring] = useState(() => !connection && window.top === window &&
    new URLSearchParams(location.search).get('agent') === '1');
  // A gallery preview is a temporary play session, outside the undo stack,
  // autosave and any Builder/Agent connection until the user chooses Edit.
  const [session, setSession] = useState<{ sample?: GameProject; paused: boolean }>();
  const playing = !!session;
  const [backend,setBackend]=useState('');
  // A browser block or user-selected software view survives tab and Play
  // changes. Only an explicit retry should request a new context then.
  const [graphics, setGraphics] = useState<GraphicsState>(initialGraphics);
  const software = graphics.mode === 'software';
  const [expanded, expand] = useState(false);
  const [faceId, setFace] = useState<number | null>(null);
  const cage = selected?.modifiers?.control;
  const face = faceId !== null && (cage ?? selected?.mesh)?.faces[faceId] ? faceId : null;
  // Isolate the source mesh for picking. Saves, OBJ and Play use the evaluated result.
  const editing = face !== null && selected && cage ? { ...selected, mesh: cage, modifiers: undefined } : undefined;
  const viewport = editing ? { ...project, nodes: project.nodes.map(n => n === selected ? editing : n) } : project;
  const view = useRef<((name: View) => void) | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [drawer, setDrawer] = useState<'tree' | 'inspector' | ''>('');
  const [angle, setAngle] = useState<View>('Perspective');
  function focus() {
    if (!selected) return;
    setDrawer('');
    if (tab === 'Scene') view.current?.('Focus');
    else {
      setTab('Scene');
      requestAnimationFrame(() => view.current?.('Focus'));
    }
  }
  function switchTab(next: typeof tab) {
    if (next === tab) return;
    setDrawer('');
    expand(false);
    if (next === 'Scene') setAngle('Perspective');
    setTab(next);
  }
  function openExample(item: GameExample) {
    setExampleQuery(undefined);
    void load(async () => replace(await item.load()));
  }

  function choose(newId?: string) {
    editLight(undefined);
    selectBone(0);
    setBrush(null);
    setId(newId);
    setFace(null);
    setDrawer('');
  }
  function selectTool(next: Tool) {
    editLight(undefined);
    setBrush(null);
    setFace(null);
    setTool(next);
  }
  function add(node: GameNode) {
    let number = 1;
    while (project.nodes.some(n => n.id === node.kind + number) ||
      project.graph?.nodes.some(n => 'target' in n && n.target === node.kind + number)) number++;
    const id = node.kind + number;
    const baseName = node.name.slice(0, 75);
    while (project.nodes.some(n => n.name === node.name)) node = { ...node, name: baseName + ' ' + ++number };
    if (node.role === 'player' && project.nodes.some(n => n.role === 'player')) node = { ...node, role: 'scenery' };
    if (commit({ nodes: [...project.nodes, { ...node, id }] })) {
      choose(id);
      setTab('Scene');
      setTool('translate');
    }
  }
  function addKind(kind: typeof assets[number]) {
    if (kind === 'gltf') return load(async () => add(await importedNode('Butterfly', butterflySource(), true)));
    const primitive = primitives.includes(kind as Primitive);
    const node = makeNode(kind, 'new', {
      position: [0, primitive ? 0.5 : kind === 'coin' ? 0.77 : 0, 0],
      role: kind === 'coin' ? 'pickup' : kind === 'fox' ? 'player' : 'scenery',
    });
    if (kind === 'box') node.name = 'Cube';
    add(node);
  }
  function duplicate() {
    if (!selected) return;
    const [x, y, z] = selected.position;
    const vehicle=selected.body?.vehicle;
    add({ ...selected, prefab:undefined, ragdoll:undefined, body: selected.body && { ...selected.body, joint: undefined,
      vehicle:vehicle && {...vehicle,wheels:vehicle.wheels.map(w=>({...w,visual:undefined}))} },
      name: selected.name.slice(0, 75) + ' copy', position: [x + 0.8, y, z + 0.3] });
  }
  function remove() {
    if (!selected) return;
    const nodes=selected.prefab ? unpackPrefab(project.nodes,selected.prefab.instance) : project.nodes;
    commit({ motion:removeMotionNode(project.motion,selected.id),
      motionLayers:project.motionLayers?.map(layer=>({...layer,graph:removeMotionNode(layer.graph,selected.id)!})),
      nodes: nodes.filter(node => node.id !== selected.id).map(node => {
      const collisions=node.particles?.collisions;
      if(collisions?.some(c=>c.type==='object' && c.target===selected.id)) {
        node={...node,particles:{...node.particles!,collisions:collisions.filter(c=>c.type!=='object'||c.target!==selected.id)}};
      }
      if((node.navigation?.type==='agent' || node.navigation?.type==='link') && node.navigation.target===selected.id)
        node={...node,navigation:{...node.navigation,target:undefined}};
      if(node.softBody?.pins?.some(pin=>pin.target===selected.id))
        node={...node,softBody:{...node.softBody,pins:node.softBody.pins.map(pin=>
          pin.target===selected.id ? {index:pin.index} : pin)}};
      if(node.ragdoll?.links.some(link=>link.body===selected.id)) {
        const links=node.ragdoll.links.filter(link=>link.body!==selected.id);
        node={...node,ragdoll:links.length ? {...node.ragdoll,links} : undefined};
      }
      const vehicle=node.body?.vehicle;
      if(vehicle?.wheels.some(w=>w.visual===selected.id)) node={...node,body:{...node.body!,vehicle:{
        ...vehicle,wheels:vehicle.wheels.map(w=>w.visual===selected.id ? {...w,visual:undefined} : w),
      }}};
      if (node.body?.joint?.target === selected.id) node = { ...node, body: { ...node.body, joint: undefined } };
      const rules = node.animation?.constraints;
      if (!rules?.some(c => c.target === selected.id || c.pole === selected.id)) return node;
      return { ...node, animation: { ...node.animation!, constraints: rules.filter(c => c.target !== selected.id)
        .map(c => c.pole === selected.id ? { ...c,pole:undefined } : c) } };
    }) });
    choose();
  }
  function patchSelected(fields: Partial<GameNode>, group?: string) {
    return selected ? patch(selected, fields, group) : false;
  }
  const previousPreview = useRef(previewId);
  useLayoutEffect(() => {
    // Loading, undoing and redoing a whole project all need a valid scene
    // selection and the new project's camera, even when IDs happen to match.
    if (previousPreview.current === previewId) return;
    previousPreview.current = previewId;
    expand(false);
    choose(project.nodes.find(n => n.role === 'player')?.id ?? project.nodes[0]?.id);
    setTab('Scene');
    setTool('select');
    setAngle('Perspective');
    view.current?.('Perspective');
  }, [previewId, project.nodes]);
  function replace(data: GameProject) {
    commit(data, undefined, true);
  }
  function sceneSettings() {
    choose();
    if (matchMedia('(max-width: 960px)').matches) setDrawer('inspector');
  }
  function open(accept: string) {
    const input = fileInput.current!;
    input.accept = accept;
    input.multiple = !accept.startsWith('.json');
    input.value = '';
    input.click();
  }
  async function load(task: () => Promise<void>) {
    setLoading(true);
    setError('');
    try {
      await task();
    } catch (e) { setError(String(e)); }
    finally { setLoading(false); }
  }
  async function importedNode(name: string, source: string, sample = false) {
    const model = await inspectModel(source);
    const scale = Math.min(100, Math.max(0.01, 1.8 / Math.max(...model.size)));
    const [x,y,z] = model.center!;
    return makeNode('gltf', 'new', { model, name, animation: createAnimation(model), scale: [scale, scale, scale],
      position: sample ? [0, 1.7, 0] : [-x * scale, (model.size[1] / 2 - y) * scale, -z * scale],
      rotation: sample ? [22, 18, 0] : [0, 0, 0] });
  }
  async function read(files: File[]) {
    if (!files.length) return;
    if (files.some(f => /\.(blend|zip|godot|[et]?scn)$/i.test(f.name))) {
      setImporting({ kind: files.some(f => /\.blend$/i.test(f.name)) ? 'Blender' : 'Godot', files });
      return;
    }
    const limit=files.length===1 && /\.(json|softn)$/i.test(files[0].name)?96:32;
    if (files.reduce((sum, f) => sum + f.size, 0) > limit * 1024 * 1024) throw new Error('Choose files under '+limit+' MB in total.');
    const primary = files.filter(f => /\.(obj|gltf|glb|json|softn)$/i.test(f.name));
    if (primary.length !== 1) throw new Error('Select one model, together with its buffers and textures.');
    const file = primary[0];
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Mesh';
    if (/\.obj$/i.test(file.name)) {
      add(makeNode('mesh', 'new', { mesh: parseOBJ(await file.text()), name, position: [0, 0.5, 0] }));
    } else if (/\.gl(tf|b)$/i.test(file.name)) {
      const data = new Map<string, Uint8Array>();
      for (const f of files) {
        if (data.has(f.name)) throw new Error('Duplicate asset name ' + f.name);
        data.set(f.name, new Uint8Array(await f.arrayBuffer()));
      }
      add(await importedNode(name, embedGltf(file.name, data.get(file.name)!, data)));
    } else {
      const data = /\.softn$/i.test(file.name)
        ? projectFromBundle(new Uint8Array(await file.arrayBuffer()))
        : parseGameProject(new Uint8Array(await file.arrayBuffer()));
      for (const n of data.nodes) if (n.model) {
        const inspected = await inspectModel(n.model.source);
        // The glTF stores joints but not authored tip vectors or Blender
        // constraint frames. Keep them when the skin hierarchy agrees.
        if (n.rig && n.model.joints) {
          const joints = inspected.joints;
          if (!joints || joints.length !== n.model.joints.length ||
              n.model.joints.some((j,i) => j.parent !== joints[i].parent)) {
            throw new Error('The saved armature does not match the imported skin on ' + n.name + '.');
          }
          inspected.joints = n.model.joints;
          inspected.bones = n.model.bones;
          inspected.armature = n.model.armature;
        }
        n.model = inspected;
      }
      replace(validateProject(data));
    }
  }
  function save() {
    try { download(project.name + '.game.json', projectFile(project)); }
    catch (e) { setError(String(e)); }
  }
  function exportGame() {
    try { download(project.name + '.softn', bundleGame(project)); }
    catch (e) { setError(String(e)); }
  }
  function startPlay(sample?: GameProject) {
    setBackend('');
    setDrawer('');
    setAngle('Perspective');
    setSession({ sample, paused: false });
  }
  function togglePlay() {
    if (session) setSession(undefined);
    else startPlay();
  }
  function togglePause() {
    setSession(current => current && { ...current, paused: !current.paused });
  }
  function editSample() {
    if (session?.sample && commit(session.sample, undefined, true)) {
      setSession(undefined);
      setExampleQuery(undefined);
    }
  }
  useEffect(() => {
    const keyDown = (e: KeyboardEvent) => {
      if (loading || document.querySelector('dialog[open]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && (playing || tab !== 'Backend') && !e.repeat) {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (playing) {
        if (e.key === 'Escape') setSession(undefined);
        if (e.key === 'Pause' && !e.repeat) togglePause();
        return;
      }
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && key === 's') { e.preventDefault(); save(); return; }
      if (e.target instanceof Element && e.target.matches('input,textarea,select')) return;
      if (mod && key === 'k') { e.preventDefault(); setExampleQuery(''); return; }
      if (key === '?' && !mod) { setShortcuts(true); return; }
      if (mod && ['z','y','d'].includes(key)) {
        e.preventDefault();
        if (key === 'd') { if (tab === 'Scene') duplicate(); }
        else if (key === 'y' || e.shiftKey) redo();
        else undo();
      } else if (!mod && !e.altKey) {
        if (key === 'escape') { if (drawer) { setDrawer(''); return; } setFace(null); setBrush(null); expand(false); setDrawer(''); }
        if (tab !== 'Scene') return;
        if (key === 'delete') remove();
        if (key === 'f') focus();
        if (key === 'g') setGrid(!grid);
        const index = 'qwer'.indexOf(key);
        if (index >= 0) selectTool(tools[index][0]);
      }
    };
    document.addEventListener('keydown', keyDown);
    return () => document.removeEventListener('keydown', keyDown);
  });

  return <PreviewId.Provider value={previewId}>
  <main className={(expanded && tab === 'Scene' && !playing ? 'expanded ' : '') + (playing ? 'playing' : '')} data-drawer={drawer} data-tab={tab}>
    <header>
      <div className="project-area">
      <div className="brand"><Mark size={30}/><strong>SoftN</strong><span>Game Studio</span></div>
      {!playing && <Menu className="file" title="Project menu" label={<><Folder/><span>{project.name}</span><ChevronDown/></>}>
        <div className="file-actions">
        <button onClick={() => replace(createProject())}><FilePlus2/>New scene</button>
        <button onClick={() => open('.json,.softn')}><FolderOpen/>Open project</button>
        <button onClick={save}><Save/>Save project<kbd>Ctrl S</kbd></button>
        {example && initial && <>
          <button onClick={() => replace(initial)} title="Restore the original scene. Undo to bring your edits back."><RotateCcw/>Reset example</button>
          <a href={location.pathname}><Folder/>My workspace</a>
        </>}
        <hr/>
        <button onClick={() => setImporting({ kind: 'Blender' })}><Box/>Import Blender</button>
        <button onClick={() => setImporting({ kind: 'Godot' })}><Gamepad2/>Import Godot</button>
        <button onClick={() => showPrefabs(true)}><Box/>Prefabs</button>
        <button onClick={() => showSimulation(true)}><Gamepad2/>Agent simulation</button>
        {!connection && <button onClick={() => showAuthoring(true)}><Code2/>Studio agent</button>}
        <hr/>
        <button onClick={() => setShortcuts(true)}><Keyboard/>Shortcuts<kbd>?</kbd></button>
        {!connection && <>
          <a href={home + 'docs/game-studio/'} target="_blank" rel="noreferrer"><BookOpen/>Game Studio guide</a>
          <a href={home + (example ? '#games' : '')}><House/>SoftN home</a>
        </>}
        </div>
        <QuickExamples load={openExample} browse={setExampleQuery}/>
      </Menu>}
      </div>
      <input type="file" hidden ref={fileInput} onChange={e => { const files = Array.from(e.target.files ?? []); void load(() => read(files)); }}/>
      {!playing ? <nav aria-label="Workspace">
        <button aria-pressed={tab === 'Scene'} onClick={() => switchTab('Scene')}><Box/>Scene</button>
        <button aria-pressed={tab === 'Logic'} onClick={() => switchTab('Logic')}><Workflow/>Logic</button>
        <button aria-pressed={tab === 'Script'} onClick={() => switchTab('Script')}><Code2/>Script</button>
        <button aria-label="Backend" title="Backend" aria-pressed={tab === 'Backend'} onClick={() => switchTab('Backend')}><Database/><span>Backend</span></button>
      </nav> : <span className="now-playing"><Gamepad2/>{session.sample?.name ?? project.name}</span>}
      <div className="commands">
        {!playing && <div className="tools">
          <button className="icon" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}><Undo2/></button>
          <button className="icon" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={redo}><Redo2/></button>
        </div>}
        {session?.sample && <button className="edit-example" onClick={editSample} aria-label="Edit example" title="Open this example in the editor">
          <Pencil/>Edit
        </button>}
        {session && <button className="pause-game" onClick={togglePause} aria-label={session.paused ? 'Resume game' : 'Pause game'}
          title={session.paused ? 'Resume game' : 'Pause game'}>
          {session.paused ? <Play fill="currentColor"/> : <Pause fill="currentColor"/>}
          <span>{session.paused ? 'Resume' : 'Pause'}</span>
        </button>}
        <button className={playing ? 'stop' : 'play'} onClick={togglePlay} title={playing ? 'Stop (Esc)' : 'Play game'}>
          {playing ? <><Square fill="currentColor"/>Stop</> : <><Play fill="currentColor"/>Play</>}
        </button>
        {!playing && <button className="export" aria-label="Export" title="Download .softn game" onClick={exportGame}><Download/><span>Export</span></button>}
        {!playing && !connection && <OpenIn project={project} exportGame={exportGame}/>}
      </div>
    </header>
    {session ? <Player project={session.sample ?? project} temporary={!!session.sample} onRenderer={setBackend}
      paused={session.paused} resume={togglePause}/> : tab === 'Backend' ?
      <BackendEditor key={previewId} project={project} change={commit} showScript={() => setTab('Script')}/> : <>
      <div className="mobile">
        <button aria-label="Scene tree" aria-expanded={drawer === 'tree'} onClick={() => setDrawer(drawer === 'tree' ? '' : 'tree')}><PanelLeft/>Scene tree</button>
        <span>{selected?.name ?? project.name}</span>
        <button aria-expanded={drawer === 'inspector'} onClick={() => setDrawer(drawer === 'inspector' ? '' : 'inspector')}><PanelRight/>Inspector</button>
      </div>
      {drawer && <button className="drawer-shade" aria-label="Close panel" onClick={() => setDrawer('')}/>}
      <SceneTree key={previewId} browse={() => setExampleQuery('')} settings={sceneSettings} project={project}
        selected={selected} choose={choose} toggle={n => patch(n, { hidden: !n.hidden })} focus={focus}>
        <Menu className="add" title="Add object" label={<Plus/>}><AddList add={addKind}/></Menu>
      </SceneTree>
      <section className="stage">
        {tab === 'Script' ? <Script project={project} change={commit}/> : tab === 'Logic' ? <GraphEditor key={previewId} project={project} change={commit}/> : <>
          <div className="canvas-frame">
            <Viewport graphics={graphics} setGraphics={setGraphics} project={software ? project : viewport} selected={software ? selected : editing ?? selected}
              tool={software ? 'select' : tool} grid={!software && grid} snap={snap} brush={software ? null : brush} onSelect={choose} onCamera={camera => commit({ camera })}
              handle={software ? undefined : handle} moveLight={(lamp,v) => commit({lights:project.lights?.map(l => l.id === lamp.id ? {...l,[lamp.part]:v} : l)})}
              onViewCamera={() => setAngle('Game camera')}
              onTransform={patchSelected} view={view} face={software ? null : face} setFace={setFace}/>
            <div className="view-bar">
              <Menu className="camera" title="Camera view" label={<><Orbit/>{angle}<ChevronDown/></>}>
                {(['Perspective', 'Top', 'Front', 'Right'] as const).map(name =>
                  <button key={name} onClick={() => { setAngle(name); view.current?.(name); }}>{name}</button>)}
                <hr/>
                <button disabled={face !== null} onClick={() => { view.current?.('Save camera'); setAngle('Game camera'); }}>Use view for play</button>
                {project.camera && <>
                  <button onClick={() => { setAngle('Game camera'); view.current?.('Game camera'); }}>Show game camera</button>
                  <button onClick={() => { commit({ camera: undefined }); setAngle('Perspective'); view.current?.('Perspective'); }}>Reset game camera</button>
                </>}
                {graphics.mode === 'webgl' && <>
                  <hr/>
                  <button onClick={() => setGraphics({ mode: 'software' })}>Software 3D</button>
                </>}
              </Menu>
              {graphics.mode === 'software' ?
                <button className="glass map-toggle" onClick={() => setGraphics(graphics.failure ?
                  { mode: 'map', failure: graphics.failure } : { mode: 'webgl', profile: initialProfile() })}>
                  {graphics.failure ? '2D map' : 'WebGL 2'}
                </button> :
                <div className="tools glass">
                  <button className="icon" title="Grid (G)" aria-pressed={grid} onClick={() => setGrid(!grid)}><Grid2x2/></button>
                  <button className="icon" title="Snap transforms" aria-pressed={snap} onClick={() => setSnap(!snap)}><Magnet/></button>
                </div>}
            </div>
            <div className="toolbox glass">
              {software ? <span className="software-label">Software 3D</span> : tools.map(([name, Icon, title]) => <button key={name} className="icon" title={title} aria-pressed={tool === name && face === null && !brush}
                onClick={() => selectTool(name)}><Icon /></button>)}
              <hr/><button className="icon" title="Frame selection (F)" onClick={focus}><Focus/></button>
            </div>
            <button className="icon glass expand" title={expanded ? 'Restore panels' : 'Maximize viewport'} onClick={() => expand(!expanded)}>
              {expanded ? <Minimize/> : <Maximize/>}
            </button>
            {!software && face !== null && <span className="edit-mode">{editing ? 'Control mesh · Face ' : 'Editing face '}{face + 1}</span>}
            {!software && brush && selected?.terrain && <span className="edit-mode">Sculpt · {brush.mode}</span>}
          </div>
          <AssetLibrary add={addKind} importFile={() => open('.obj,.gltf,.glb,.bin,.jpg,.jpeg,.webp,.png,.blend,.zip,.godot,.tscn,.escn,.scn,.res,.tres,.gd,.gdshader,.shader')}
            selected={selected} patch={patchSelected} bone={activeBone} selectBone={selectBone}/>
        </>}
      </section>
      <Inspector key={'inspector-' + previewId} project={project} selected={selected} duplicate={duplicate} remove={remove} change={commit} patch={patchSelected}
        handle={handle} editLight={next => { editLight(next); if (next) { setTool('translate'); setTab('Scene'); } }}
        moveTarget={id => { choose(id); selectTool('translate'); }}
        bone={activeBone} selectBone={selectBone} brush={brush} setBrush={setBrush} face={face} setFace={setFace} focus={focus} fail={setError}/>
    </>}
    <footer>
      <div className="save-state">{session?.sample ? 'Example preview' : connection ? 'Apply changes to save in ' + connection.host : saved === undefined ? 'Saving…' :
        saved ? <><CheckCheck/>{example ? 'Example draft saved' : 'Saved locally'}</> :
        behind ? <button onClick={() => hideNotice('')}><TriangleAlert/>Changed in another tab</button> : <button onClick={save}><Download/>Save a copy to keep edits</button>}</div>
      {playing ? <span>F3 for performance · Esc to stop</span> : tab === 'Backend' ? <span>Web Container</span> : tab !== 'Scene' ? <span>{selected ? 'Selected ID    ' + selected.id : 'Choose an object to see its ID'}</span> :
        graphics.mode === 'map' ? <span>Select objects on the map and edit in Inspector</span> :
        software ? <span>Orbit, select a model and edit in Inspector</span> :
        <button className="hints" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setShortcuts(true)}><Keyboard/><span>Drag <b>Orbit</b></span><span>Right drag <b>Pan</b></span><span>Scroll <b>Zoom</b></span><span>F <b>Focus</b></span></button>}
      <span className="engine"><i/>{session?.paused ? 'Paused' : playing ? 'Running in ZIPP' : 'ZIPP'}<b>{playing ? backend || 'Starting…' : tab === 'Backend' ? 'XDB SQLite' : graphics.mode === 'map' && tab === 'Scene' ? '2D map' : software && tab === 'Scene' ? 'Software 3D' : 'WebGL 2'}</b></span>
    </footer>
    {exampleQuery !== undefined && <ExamplesPanel initialSearch={exampleQuery} load={openExample} preview={startPlay}
      playing={playing} cancel={() => setExampleQuery(undefined)}/>}
    {shortcuts && <Shortcuts cancel={() => setShortcuts(false)}/>}
    {authoring && <Suspense fallback={<div className="asset-loading">Opening Studio agent…</div>}>
      <StudioAgent cancel={() => showAuthoring(false)} open={draft => {
        replace(draft);
        choose(draft.nodes.find(node => node.role === 'player')?.id);
        switchTab('Scene');
        showAuthoring(false);
      }}/>
    </Suspense>}
    {simulation && <Suspense fallback={<div className="asset-loading">Opening simulation…</div>}>
      <AgentPreview project={project} change={commit} cancel={() => showSimulation(false)}/>
    </Suspense>}
    {prefabs && <PrefabLibrary project={project} selected={selected} change={commit}
      choose={id=>{choose(id);setTab('Scene');}} cancel={()=>showPrefabs(false)}/>}
    {importing && <ProjectImport choice={importing} cancel={() => setImporting(undefined)}
      apply={data => {
        replace(data);
        setImporting(undefined);
      }}/>}
    {loading && <div className="asset-loading"><span className="loading">Loading scene…</span></div>}
    {error ? <div className="toast" role="alert">{error}<button title="Dismiss" className="icon" onClick={() => setError('')}><X/></button></div> :
      behind && hidden !== 'behind' ? <div className="toast draft-notice" role="alert">
        <span>This project was changed in another tab. This tab no longer saves, so neither version is lost.</span>
        <div className="actions"><button onClick={loadOther}>Load the other version</button><button onClick={save}>Save this version</button></div>
        <button title="Dismiss" className="icon" onClick={() => hideNotice('behind')}><X/></button>
      </div> : kept && hidden !== kept.key && <div className="toast draft-notice" role="alert">
        <span>A draft saved in this browser could not be opened. {kept.reason} It is kept here until you remove it.</span>
        <div className="actions"><button onClick={() => { if (downloadUnreadable(kept.key)) setDownloaded(kept.key); }}>Download it</button>
          {downloaded === kept.key && <button onClick={() => removeUnreadable(kept.key)}>Remove it</button>}</div>
        <button title="Dismiss" className="icon" onClick={() => hideNotice(kept.key)}><X/></button>
      </div>}
  </main>
  </PreviewId.Provider>;
}
