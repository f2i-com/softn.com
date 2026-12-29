import { useCallback, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Mark } from '@softn/brand';
import { BookOpen, Box, CheckCheck, ChevronDown, Code2, Database, Download, FilePlus2, Focus, FolderOpen, Gamepad2, House, RotateCcw,
  ArrowDownToLine, Axis3d, Check, Grid2x2, Keyboard, Magnet, Maximize, Minimize, MousePointer2, Move, Orbit, Pause, Pencil, Play, Plus,
  Redo2, Rotate3d, PanelLeft, PanelRight, Folder, Save, Scaling, Square, TriangleAlert, Undo2, Workflow, X } from 'lucide-react';
import { carryAttached, copyNodes, createAnimation, createFlatPiece, dropLinks, freeName, inspectModel, instantiatePrefab, makeNode, parseOBJ, primitives, validateProject,
  removeMotionNode, unpackPrefab, type GameNode, type GameProject, type Primitive, type TerrainBrush, type Vec3 } from '@softn/game';
import { butterflySource } from './butterfly';
import { embedGltf } from './importModel';
import { Menu } from './Menu';
import { home, SiteBar, useLowWindow } from './SiteBar';
import { OpenIn } from './OpenIn';
import { ExamplesPanel, QuickExamples } from './ExamplesPanel';
import type { GameExample } from './examples';
import type { EditorHost } from './editorHost';
import { Shortcuts } from './Shortcuts';
import { projectFile } from './projectFile';
import { gameBuilder, prepareGameBuilder, prepareWhenIdle } from './gameBuilder';
import { parseGameProject, projectFromBundle } from './restore';
import { AddList, assetName, AssetLibrary, flatPieceOf, SceneTree, type Asset, type KitAsset } from './library';
import { isOwn, ownObject, type OwnAsset } from './gameAssets';
import { align, distribute } from './arrange';
import { copyText, pasteText } from './clipboard';
import { moveSteps, turnSteps, useEditorSettings } from './editorSettings';
import { besideOthers } from './placement';
import type { TileBrush } from './tilePaint';
import { download, PreviewId, useProject } from './projectState';
import { projectWithScreens } from './screens';
import { firstFile, gameScript, gameSettings, madeInScripts, Script, scriptText, type Fault } from './Script';
import { SeveralFields } from './SeveralFields';
import { playProblems } from './projectChecks';
import { PlayWarnings } from './PlayWarnings';
import { useUndoKeys } from './undoKeys';
import { Viewport, type KeptView, type Spot, type Stage, type Tool, type View } from './Viewport';
import { initialGraphics, initialProfile, type GraphicsState } from './viewportGraphics';
import { Player, type GameState } from './Player';
import type { LightHandle } from './LightingFields';
import { Inspector } from './Inspector';
import { HudOverlay, setHudPreview } from './HudOverlay';
import type { ImportChoice } from './ProjectImport';
import './prefabs.css';
import './graph.css';
import './spriteEditor.css';
import './backend.css';
import './newScene.css';
import './import.css';
import { laterPart } from './laterPart';

const AgentPreview = lazy(() => import('./AgentPreview'));
const StudioAgent = lazy(() => import('./StudioAgent'));
// What is behind a tab or a menu. The page opens on the scene, with none of these on it.
// Their styles are imported above, and by none of them: the editor's own come after (main.tsx), and are meant to win.
const GraphEditor = laterPart('Logic', async () => (await import('./GraphEditor')).GraphEditor);
const BackendEditor = laterPart('Backend', async () => (await import('./BackendEditor')).BackendEditor);
const SpriteEditor = laterPart('the sprite editor', async () => (await import('./SpriteEditor')).SpriteEditor, true);
const PrefabLibrary = laterPart('Prefabs', async () => (await import('./PrefabLibrary')).PrefabLibrary, true);
const NewScene = laterPart('the starters', async () => (await import('./NewScene')).NewScene, true);
const ProjectImport = laterPart('Import', async () => (await import('./ProjectImport')).ProjectImport, true);

const tools = [
  ['select', MousePointer2, 'Select (Q)'], ['translate', Move, 'Move (W)'],
  ['rotate', Rotate3d, 'Rotate (E)'], ['scale', Scaling, 'Scale (R)'],
] as const;

/** Tells objects copied in this project from those of another, for as long as the page is open. */
const origins = new Map<string, string>();
function originOf(previewId: string) {
  let origin = origins.get(previewId);
  if (!origin) origins.set(previewId, origin = Math.random().toString(36).slice(2));
  return origin;
}
const editable = (target: EventTarget | null) => target instanceof Element && target.matches('input,textarea,select,[contenteditable]');


export function App({ initial, connection, example, open: sent }: {
  initial?: GameProject; connection?: { host: EditorHost; port: MessagePort }; example?: string;
  /** A game to start with, opened as "Open project" does: Undo brings back what was here. */
  open?: File;
}) {
  const { project, previewId, commit, patch, patchAll: patchNodes, saved, undo, redo, canUndo, canRedo, error, setError,
    behind, loadOther, unreadable, downloadUnreadable, removeUnreadable } = useProject(initial, example);
  useEffect(() => {
    if (!connection) return;
    const { port } = connection;
    port.onmessage = event => {
      if (event.data === 'collect') projectWithScreens(project).then(project => port.postMessage({ type: 'snapshot', project }), error => port.postMessage({ type: 'error', message: String(error) }));
    };
    port.postMessage({ type: 'status', changed: project !== initial });
    return () => { port.onmessage = null; };
  }, [connection, initial, project]);
  // In the order they were selected. The last one leads: the inspector shows it alone,
  // and the others follow its gizmo.
  const [ids, setIds] = useState<string[]>(() => project.nodes.filter(n => n.role === 'player').concat(project.nodes).slice(0, 1).map(n => n.id));
  const group = useMemo(() => ids.flatMap(id => project.nodes.find(node => node.id === id) ?? []), [ids, project.nodes]);
  const selected: GameNode | undefined = group[group.length - 1];
  const several = group.length > 1;
  const [tool, setTool] = useState<Tool>('select');
  const [grid, setGrid] = useState(true);
  const [handle,editLight] = useState<LightHandle>();
  const [snap, setSnap] = useState(false);
  const [{ snap: steps, space }, setSettings] = useEditorSettings();
  // A finger cannot drag a card out of a list that scrolls. Tap the card, then the scene.
  const [placing, setPlacing] = useState<Asset>();
  const carried = useRef<{ kind: Asset; node?: GameNode }>();
  const [tab, setTab] = useState<'Scene' | 'Script' | 'Logic' | 'Backend'>(() => madeInScripts(project) ? 'Script' : 'Scene');
  const [brush, setBrush] = useState<TerrainBrush | null>(null);
  const [tileBrush, setTileBrush] = useState<TileBrush | null>(null);
  /** The sprite sheet being edited. An empty name opens the first one. */
  const [sheet, openSheet] = useState<string>();
  const flat = !!project.flat;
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
  const [starting, showStarters] = useState(false);
  const problems = useMemo(() => playProblems(project), [project]);
  const low = useLowWindow();
  const [simulation, showSimulation] = useState(false);
  const [authoring, showAuthoring] = useState(() => !connection && window.top === window &&
    new URLSearchParams(location.search).get('agent') === '1');
  // A gallery preview is a temporary play session, outside the undo stack,
  // autosave and any Builder/Agent connection until the user chooses Edit.
  const [session, setSession] = useState<{ sample?: GameProject; paused: boolean; started?: boolean }>();
  /** Escape was the last thing pressed in Play. Another one leaves it, whatever the game did with the first. */
  const escaped = useRef(false), escapeGame = useRef<() => void>();
  const playing = !!session;
  const [backend,setBackend]=useState('');
  const [fault, setFault] = useState<Fault>();
  // Which script or file the Script tab shows.
  const [file, showFile] = useState(() => firstFile(project));
  // A browser block or user-selected software view survives tab and Play
  // changes. Only an explicit retry should request a new context then.
  const [graphics, setGraphics] = useState<GraphicsState>(initialGraphics);
  const software = graphics.mode === 'software';
  const scripted = useMemo(() => madeInScripts(project), [project]);
  const [expanded, expand] = useState(false);
  const [faceId, setFace] = useState<number | null>(null);
  const cage = selected?.modifiers?.control;
  const face = faceId !== null && (cage ?? selected?.mesh)?.faces[faceId] ? faceId : null;
  // Isolate the source mesh for picking. Saves, OBJ and Play use the evaluated result.
  const editing = useMemo(() => face !== null && selected && cage ? { ...selected, mesh: cage, modifiers: undefined } : undefined, [face, selected, cage]);
  const viewport = useMemo(() => editing ? { ...project, nodes: project.nodes.map(n => n === selected ? editing : n) } : project, [editing, project, selected]);
  const view = useRef<((name: View) => void) | null>(null);
  const stage = useRef<Stage | null>(null);
  const keptView = useRef<KeptView>();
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
    setTab(next);
  }
  function openExample(item: GameExample) {
    setExampleQuery(undefined);
    void load(async () => replace(await item.load()));
  }

  function chooseMany(next: string[]) {
    editLight(undefined);
    selectBone(0);
    setBrush(null);
    setTileBrush(null);
    setIds(next);
    setFace(null);
    setDrawer('');
  }
  /** Select one object. With `add`, take it into the selection or out of it again. */
  function choose(newId?: string, add = false) {
    if (add && !newId) return;
    chooseMany(!newId ? [] : !add ? [newId] : ids.includes(newId) ? ids.filter(id => id !== newId) : [...ids, newId]);
  }
  function selectTool(next: Tool) {
    editLight(undefined);
    setBrush(null);
    setTileBrush(null);
    setFace(null);
    setTool(next);
  }
  function add(node: GameNode, at?: Spot, sprites?: GameProject['sprites']) {
    let number = 1;
    while (project.nodes.some(n => n.id === node.kind + number) ||
      project.graph?.nodes.some(n => 'target' in n && n.target === node.kind + number)) number++;
    const id = node.kind + number;
    node = { ...node, name: freeName(node.name, new Set(project.nodes.map(n => n.name))) };
    if (node.role === 'player' && project.nodes.some(n => n.role === 'player')) node.role = 'scenery';
    const position = stage.current ? stage.current.place(node, at) : besideOthers(node.position, project.nodes);
    // Dropped on the sky.
    if (!position) return;
    if (commit({ nodes: [...project.nodes, { ...node, id, position }], ...sprites && { sprites } })) {
      choose(id);
      setTab('Scene');
      setTool('translate');
    }
  }
  /** What is seen of an asset while it is carried over the scene. */
  function carriedNode(kind: Asset) {
    if (isOwn(kind)) return ownObject(project, kind)?.nodes[0] ?? Promise.reject(new Error('That is no longer in this game.'));
    return assetNode(kind);
  }
  function assetNode(kind: KitAsset): GameNode | Promise<GameNode> {
    const piece = flatPieceOf(kind);
    if (piece) return createFlatPiece(piece, project.flat?.view).node;
    if (kind === 'gltf') return importedNode('Butterfly', butterflySource(), true);
    const primitive = primitives.includes(kind as Primitive);
    const node = makeNode(kind as GameNode['kind'], 'new', {
      position: [0, primitive ? 0.5 : kind === 'coin' ? 0.77 : 0, 0],
      role: kind === 'coin' ? 'pickup' : kind === 'fox' ? 'player' : 'scenery',
    });
    if (kind === 'box') node.name = 'Cube';
    return node;
  }
  /** Another copy of something that this game has, with what is attached to it. */
  function addOwn(asset: OwnAsset, at?: Spot) {
    const own = ownObject(project, asset);
    if (!own) return;
    const [first] = own.nodes;
    const position = stage.current ? stage.current.place(first, at) : besideOthers(first.position, project.nodes);
    if (!position) return;
    if (own.prefab) return insert(instantiatePrefab(project, own.prefab, position));
    const [copy, ...parts] = copyNodes(project, own.nodes, position.map((v, i) => v - first.position[i]) as Vec3);
    // Some games hide the one that their scripts make copies of.
    insert([{ ...copy, hidden: undefined }, ...parts]);
  }
  function addKind(kind: Asset, at?: Spot) {
    setPlacing(undefined);
    if (isOwn(kind)) return addOwn(kind, at);
    const node = assetNode(kind);
    const piece = flatPieceOf(kind);
    if (node instanceof Promise) void load(async () => add(await node, at));
    else add(node, at, piece && createFlatPiece(piece, project.flat?.view, project.sprites).sprites);
  }
  /** Outline an asset under the pointer while it is dragged over the scene. */
  function dragAsset(kind?: Asset, at?: Spot) {
    if (!kind || !at) {
      if (!kind) carried.current = undefined;
      return stage.current?.outline();
    }
    let item = carried.current;
    if (item?.kind !== kind) {
      item = carried.current = { kind };
      const started = item;
      void Promise.resolve(carriedNode(kind)).then(node => { started.node = node; }, () => {});
    }
    if (item.node) stage.current?.outline(item.node, at);
  }
  function duplicate() {
    if (group.length) insert(copyNodes(project, group, [0.8, 0, 0.3]));
  }
  function insert(copies: GameNode[]) {
    if (!commit({ nodes: [...project.nodes, ...copies] })) return;
    chooseMany(copies.map(node => node.id));
    setTab('Scene');
    setTool('translate');
  }
  function remove() {
    if (!group.length) return;
    const gone = new Set(ids);
    let { nodes } = project, { motion, motionLayers } = project;
    for (const node of group) {
      if (node.prefab) nodes = unpackPrefab(nodes, node.prefab.instance);
      motion = removeMotionNode(motion, node.id);
      motionLayers = motionLayers?.map(layer => ({ ...layer, graph: removeMotionNode(layer.graph, node.id)! }));
    }
    commit({ motion, motionLayers, nodes: nodes.filter(node => !gone.has(node.id)).map(node => dropLinks(node, id => !gone.has(id))) });
    choose();
  }
  /** What is attached to an object goes along with it. */
  function patchAll(changes: ReadonlyMap<string, Partial<GameNode>>, merge?: string) {
    return patchNodes(project.nodes.some(n => n.attach) ? carryAttached(project.nodes, changes) : changes, merge && merge + ids.join());
  }
  const each = (fields: Partial<GameNode>) => new Map(ids.map(id => [id, fields]));
  function drop() {
    if (!group.length || !stage.current) return;
    patchAll(new Map(Array.from(stage.current.drop(ids), ([id, position]) => [id, { position }])));
  }
  function arrange(move: typeof distribute) {
    const boxes = new Map(ids.flatMap(id => { const box = stage.current?.bounds(id); return box ? [[id, box] as const] : []; }));
    return (axis: 0 | 1 | 2) => patchAll(move(group, boxes, axis));
  }
  function nudge(direction: Vec3) {
    patchAll(new Map(group.map(node => [node.id, { position: node.position.map((v, i) => Math.round((v + direction[i] * steps.move) * 1000) / 1000) as Vec3 }])), 'nudge');
  }
  function makeGroup() {
    if (several) patchAll(each({ group: freeName('Group', new Set(project.nodes.flatMap(n => n.group ?? []))) }));
  }
  function patchSelected(fields: Partial<GameNode>, group?: string) {
    if (!selected) return false;
    if (('position' in fields || 'rotation' in fields) && project.nodes.some(n => n.attach)) return patchAll(new Map([[selected.id, fields]]), group);
    return patch(selected, fields, group);
  }
  /** Bring what is left of other objects into the first one, and take them away. */
  function combine(fields: Partial<GameNode>) {
    const [first, ...others] = group, gone = new Set(others.map(n => n.id));
    let { nodes } = project;
    for (const node of group) if (node.prefab) nodes = unpackPrefab(nodes, node.prefab.instance);
    if (commit({ nodes: nodes.filter(n => !gone.has(n.id)).map(n => dropLinks(n.id === first.id ? { ...n, ...fields } : n, id => !gone.has(id))) })) choose(first.id);
  }
  // A win screen is looked at from Scene settings. It would stay over the work after that.
  const settingsOpen = !selected && !playing;
  useEffect(() => () => setHudPreview({ screen: undefined }), [settingsOpen, tab, previewId]);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const previousPreview = useRef(previewId);
  useLayoutEffect(() => {
    // Loading, undoing and redoing a whole project all need a valid scene
    // selection and the new project's camera, even when IDs happen to match.
    if (previousPreview.current === previewId) return;
    previousPreview.current = previewId;
    expand(false);
    const first = project.nodes.find(n => n.role === 'player') ?? project.nodes[0];
    chooseMany(first ? [first.id] : []);
    setPlacing(undefined);
    showFile(firstFile(project));
    setTab(madeInScripts(project) ? 'Script' : 'Scene');
    setTool('select');
    const name = project.flat ? 'Front' : 'Perspective';
    setAngle(name);
    view.current?.(name);
  }, [previewId, project]);
  function replace(data: GameProject) {
    // Inside Builder or Agent this is one part of a larger project. Another scene takes none of its files away.
    commit(connection ? { ...data, files: project.files || data.files ? { ...project.files, ...data.files } : undefined, manifest: project.manifest } : data, undefined, true);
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
    setError('');
    try { setNotice('Saved ' + download(project.name + '.game.json', projectFile(project)) + '.'); }
    catch (e) { setError(String(e)); }
  }
  async function downloadGame() {
    setError('');
    try {
      const { bundleGame } = await gameBuilder();
      setNotice('Saved ' + download(project.name + '.softn', bundleGame(await projectWithScreens(project))) + '.');
    } catch (e) { setError(String(e)); }
  }
  useEffect(prepareWhenIdle, []);
  const opening = useRef(sent);
  useEffect(() => {
    const file = opening.current;
    opening.current = undefined;
    if (file) void load(() => read([file]));
  // Once, for the file it starts with.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function openScript(line: number, text: string, name?: string) {
    setSession(undefined);
    setFault({ line, text, file: name, code: scriptText(project, name) });
    showFile(name ?? gameScript);
    setTab('Script');
  }
  async function takePicture() {
    if (!stage.current) switchTab('Scene');
    for (let i = 0; i < 40 && !stage.current; i++) await new Promise(resolve => setTimeout(resolve, 50));
    return stage.current?.picture(1280, 800);
  }
  function startPlay(sample?: GameProject) {
    setBackend('');
    setFault(undefined);
    setDrawer('');
    escaped.current = false;
    setSession({ sample, paused: false });
  }
  function togglePlay() {
    if (session) setSession(undefined);
    else startPlay();
  }
  function togglePause() {
    setSession(current => current && { ...current, paused: !current.paused });
  }
  const gameState = useCallback((state: GameState) => {
    // Gone on with, perhaps from a gamepad.
    if (state === 'playing') escaped.current = false;
    setSession(current => current && { ...current, paused: state === 'paused', started: !!state });
  }, []);
  function editSample() {
    if (session?.sample && commit(session.sample, undefined, true)) {
      setSession(undefined);
      setExampleQuery(undefined);
    }
  }
  const undoKeys = useUndoKeys(project, undo, redo);
  useEffect(() => {
    const keyDown = (e: KeyboardEvent) => {
      if (loading || document.querySelector('dialog[open]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && (playing || tab !== 'Backend') && !e.repeat) {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (playing) {
        if (e.repeat) return;
        if (e.key === 'Escape') {
          if (session.paused || !session.started || escaped.current) setSession(undefined);
          else {
            escaped.current = true;
            escapeGame.current?.();
          }
          return;
        }
        escaped.current = false;
        if (e.key === 'Pause') togglePause();
        return;
      }
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && key === 's') { e.preventDefault(); save(); return; }
      if (undoKeys(e) || editable(e.target)) return;
      if (mod && key === 'k') { e.preventDefault(); setExampleQuery(''); return; }
      if (key === '?' && !mod) { setShortcuts(true); return; }
      if (mod && tab === 'Scene' && (key === 'a' || key === 'g')) {
        e.preventDefault();
        if (key === 'a') chooseMany(project.nodes.map(n => n.id));
        else if (e.shiftKey) patchAll(each({ group: undefined }));
        else makeGroup();
        return;
      }
      if (mod && key === 'd') {
        e.preventDefault();
        if (tab === 'Scene') duplicate();
      } else if (!mod && !e.altKey) {
        if (key === 'escape') { if (placing) { setPlacing(undefined); return; } if (drawer) { setDrawer(''); return; } setFace(null); setBrush(null); setTileBrush(null); expand(false); setDrawer(''); }
        if (tab !== 'Scene') return;
        if (key === 'delete') remove();
        if (key === 'end' && group.length) { e.preventDefault(); drop(); }
        // Elsewhere the arrow keys belong to the list or menu that has the focus.
        if (group.length && stage.current && e.target instanceof Element && e.target.matches('body,canvas.viewport')) {
          const { right, up } = stage.current.axes();
          const direction = { arrowright: right, arrowleft: right.map(v => -v), arrowup: up, arrowdown: up.map(v => -v),
            pageup: [0, 1, 0], pagedown: [0, -1, 0] }[key];
          if (direction) { e.preventDefault(); nudge(direction as Vec3); }
        }
        if (key === 'f') focus();
        if (key === 'g') setGrid(!grid);
        const index = 'qwer'.indexOf(key);
        if (index >= 0) selectTool(tools[index][0]);
      }
    };
    // Text in a field, and text the reader has marked, still copy as usual.
    const ours = (e: ClipboardEvent) => tab === 'Scene' && !playing && !loading && !editable(e.target) && !document.querySelector('dialog[open]');
    const copy = (e: ClipboardEvent) => {
      if (!group.length || !ours(e) || !(getSelection()?.isCollapsed ?? true)) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', copyText(group, originOf(previewId)));
      if (e.type === 'cut') remove();
    };
    const paste = (e: ClipboardEvent) => {
      if (!ours(e)) return;
      try {
        const copies = pasteText(e.clipboardData?.getData('text/plain') ?? '', project, originOf(previewId), [0.8, 0, 0.3]);
        if (!copies) return;
        e.preventDefault();
        insert(copies);
      } catch (error) { setError(String(error)); }
    };
    const pressed = () => { escaped.current = false; };
    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('keydown', keyDown);
    document.addEventListener('copy', copy);
    document.addEventListener('cut', copy);
    document.addEventListener('paste', paste);
    return () => {
      document.removeEventListener('pointerdown', pressed, true);
      document.removeEventListener('keydown', keyDown);
      document.removeEventListener('copy', copy);
      document.removeEventListener('cut', copy);
      document.removeEventListener('paste', paste);
    };
  });

  return <PreviewId.Provider value={previewId}>
  {!playing && tab !== 'Backend' && <a className="skip" href="#scene" onClick={e => {
    e.preventDefault();
    (document.getElementById('scene') ?? document.getElementById('stage'))?.focus();
  }}>Skip to the {tab.toLowerCase()}</a>}
  {/* A game that plays has the whole page. */}
  {!connection && !playing && <SiteBar/>}
  <main className={(expanded && tab === 'Scene' && !playing ? 'expanded ' : '') + (playing ? 'playing' : '')} data-drawer={drawer} data-tab={tab}>
    <h1 className="sr-only">{project.name}, Game Studio</h1>
    <header>
      <div className="project-area">
      {(connection || playing) && <span className="brand"><Mark size={24}/><strong>SoftN</strong><span>Game Studio</span></span>}
      {!playing && <Menu className="file" title="Project menu" label={<><Folder/><span>{project.name}</span><ChevronDown/></>}>
        <div className="file-actions">
        <button onClick={() => showStarters(true)}><FilePlus2/>New scene</button>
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
          {/* Where the window is too low for the bar at the top. */}
          {low && <a href={home}><House/>SoftN home</a>}
        </>}
        </div>
        <QuickExamples load={openExample} browse={setExampleQuery}/>
      </Menu>}
      </div>
      <input type="file" hidden ref={fileInput} onChange={e => { const files = Array.from(e.target.files ?? []); void load(() => read(files)); }}/>
      {!playing ? <div className="workspace">
        {tab !== 'Backend' && <button className="panel-toggle" title="Scene tree" aria-label="Scene tree" aria-expanded={drawer === 'tree'}
          onClick={() => setDrawer(drawer === 'tree' ? '' : 'tree')}><PanelLeft/></button>}
        <nav aria-label="Workspace">
          <button aria-pressed={tab === 'Scene'} onClick={() => switchTab('Scene')}><Box/>Scene</button>
          <button aria-pressed={tab === 'Logic'} onClick={() => switchTab('Logic')}><Workflow/>Logic</button>
          <button aria-pressed={tab === 'Script'} onClick={() => switchTab('Script')}><Code2/>Script</button>
          <button aria-label="Backend" title="Backend" aria-pressed={tab === 'Backend'} onClick={() => switchTab('Backend')}><Database/><span>Backend</span></button>
        </nav>
        {tab !== 'Backend' && <button className="panel-toggle" title="Inspector" aria-label="Inspector" aria-expanded={drawer === 'inspector'}
          onClick={() => setDrawer(drawer === 'inspector' ? '' : 'inspector')}><PanelRight/></button>}
      </div> : <span className="now-playing"><Gamepad2/>{session.sample?.name ?? project.name}</span>}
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
        {!playing && <PlayWarnings problems={problems} project={project} change={commit} addPlayer={() => addKind('fox')}
          select={next => { setTab('Scene'); chooseMany(next); }}/>}
        <button className={playing ? 'stop' : 'play'} onClick={togglePlay} onPointerEnter={prepareGameBuilder} onFocus={prepareGameBuilder} title={playing ? 'Stop (Ctrl+Enter)' : 'Play game'}>
          {playing ? <><Square fill="currentColor"/>Stop</> : <><Play fill="currentColor"/>Play</>}
        </button>
        {!playing && (connection ?
          <button className="export" aria-label="Download .softn" title="Download .softn" onClick={() => void downloadGame()}><Download/><span>Download</span></button> :
          <OpenIn project={project} download={() => void downloadGame()} picture={takePicture}/>)}
      </div>
    </header>
    {session ? <Player project={session.sample ?? project} temporary={!!session.sample} onRenderer={setBackend}
      paused={session.paused} resume={togglePause} onState={gameState} escape={escapeGame} openScript={session.sample ? undefined : openScript}/> : tab === 'Backend' ?
      <BackendEditor key={previewId} project={project} change={commit} showScript={() => setTab('Script')}/> : <>
      {drawer && <button className="drawer-shade" aria-label="Close panel" onClick={() => setDrawer('')}/>}
      <SceneTree key={previewId} browse={() => setExampleQuery('')} settings={sceneSettings} project={project}
        selected={selected} group={group} choose={choose} chooseMany={chooseMany} focus={focus}
        toggle={nodes => patchAll(new Map(nodes.map(n => [n.id, { hidden: !nodes.every(o => o.hidden) }])))}>
        <Menu className="add" title="Add object" label={<Plus/>}><AddList add={addKind} flat={flat}/></Menu>
      </SceneTree>
      <section className="stage" id="stage" tabIndex={-1}>
        {tab === 'Script' ? <Script project={project} open={file} show={showFile} change={commit} fault={fault && fault.code === scriptText(project, fault.file) ? fault : undefined}
          clear={() => setFault(undefined)} fail={setError} addModel={(name, data) => void load(async () => add(await importedNode(name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Model', embedGltf(name, data.get(name)!, data))))}/> : tab === 'Logic' ? <GraphEditor key={previewId} project={project} change={commit}/> : <>
          <div className="canvas-frame">
            <Viewport graphics={graphics} setGraphics={setGraphics} project={software ? project : viewport} selected={software ? selected : editing ?? selected}
              group={software || editing ? selected ? [selected] : [] : group} onSelectBox={chooseMany} onMove={patchAll} stage={stage} space={space}
              playArea={!software} onPlayArea={radius => commit({ radius })}
              placing={!!placing} onPlace={at => { if (placing) addKind(placing, at); }}
              tool={software ? 'select' : tool} grid={!software && grid} snap={snap ? steps : undefined} brush={software ? null : brush} tileBrush={software ? null : tileBrush} fail={setError} onSelect={choose} onCamera={camera => commit({ camera })}
              handle={software ? undefined : handle} moveLight={(lamp,v) => commit({lights:project.lights?.map(l => l.id === lamp.id ? {...l,[lamp.part]:v} : l)})}
              onView={setAngle} previewId={previewId} kept={keptView}
              onTransform={patchSelected} view={view} face={software ? null : face} setFace={setFace}/>
            {project.hud && !software && <HudOverlay project={project}/>}
            <div className="view-bar">
              <Menu className="camera" title="Camera view" label={<><Orbit/>{angle}<ChevronDown/></>}>
                {(flat ? ['Front', 'Perspective', 'Right'] as const : ['Perspective', 'Top', 'Front', 'Right'] as const).map(name =>
                  <button key={name} onClick={() => { setAngle(name); view.current?.(name); }}>{name}</button>)}
                <hr/>
                <button disabled={face !== null} onClick={() => { view.current?.('Save camera'); setAngle('Game camera'); }}>Use view for play</button>
                {project.camera && <>
                  <button onClick={() => { setAngle('Game camera'); view.current?.('Game camera'); }}>Show game camera</button>
                  <button onClick={() => { const name = flat ? 'Front' : 'Perspective'; commit({ camera: undefined }); setAngle(name); view.current?.(name); }}>Reset game camera</button>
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
                  <Menu className="snap-steps" title="Snap steps" label={<ChevronDown/>}>
                    <h2>Move by</h2>
                    {moveSteps.map(move => <button key={move} aria-pressed={steps.move === move}
                      onClick={() => { setSettings(s => ({ ...s, snap: { ...s.snap, move } })); setSnap(true); }}>{move}{steps.move === move && <Check/>}</button>)}
                    <h2>Rotate by</h2>
                    {turnSteps.map(turn => <button key={turn} aria-pressed={steps.turn === turn}
                      onClick={() => { setSettings(s => ({ ...s, snap: { ...s.snap, turn } })); setSnap(true); }}>{turn}°{steps.turn === turn && <Check/>}</button>)}
                  </Menu>
                  <button className="icon" title="Local axes" aria-pressed={space === 'local'}
                    onClick={() => setSettings(s => ({ ...s, space: space === 'local' ? 'world' : 'local' }))}><Axis3d/></button>
                </div>}
            </div>
            <div className="toolbox glass">
              {software ? <span className="software-label">Software 3D</span> : tools.map(([name, Icon, title]) => <button key={name} className="icon" title={title} aria-pressed={tool === name && face === null && !brush && !tileBrush}
                onClick={() => selectTool(name)}><Icon /></button>)}
              <hr/><button className="icon" title="Frame selection (F)" onClick={focus}><Focus/></button>
              {!software && <button className="icon" title="Drop to surface (End)" disabled={!group.length} onClick={drop}><ArrowDownToLine/></button>}
            </div>
            <button className="icon glass expand" title={expanded ? 'Restore panels' : 'Maximize viewport'} onClick={() => expand(!expanded)}>
              {expanded ? <Minimize/> : <Maximize/>}
            </button>
            {scripted && !placing && !tileBrush && !brush && face === null && <span className="edit-mode placing">The scripts of this game build its world when it plays
              <button onClick={() => { showFile(firstFile(project)); switchTab('Script'); }}>{project.settings?.length ? 'Open its settings' : 'Open its scripts'}</button></span>}
            {placing && <span className="edit-mode placing" role="status">Tap the scene to place {isOwn(placing) ? ownObject(project, placing)?.name : assetName(placing)}
              <button onClick={() => setPlacing(undefined)}>Cancel</button></span>}
            {!software && face !== null && <span className="edit-mode">{editing ? 'Control mesh · Face ' : 'Editing face '}{face + 1}</span>}
            {!software && brush && selected?.terrain && <span className="edit-mode">Sculpt · {brush.mode}</span>}
            {!software && tileBrush && selected?.tiles && <span className="edit-mode">{tileBrush.tile === '.' ? 'Erase tiles' : 'Paint tiles'}
              <button onClick={() => setTileBrush(null)}>Done</button></span>}
          </div>
          <AssetLibrary project={project} previewId={previewId} stage={graphics.mode === 'map' ? undefined : stage}
            openFile={name => { showFile(name ?? firstFile(project)); switchTab('Script'); }} flat={flat} sprites={() => openSheet('')} add={addKind} drag={dragAsset} arm={graphics.mode === 'map' ? undefined : setPlacing} importFile={() => open('.obj,.gltf,.glb,.bin,.jpg,.jpeg,.webp,.png,.blend,.zip,.godot,.tscn,.escn,.scn,.res,.tres,.gd,.gdshader,.shader')}
            selected={several ? undefined : selected} patch={patchSelected} bone={activeBone} selectBone={selectBone}/>
        </>}
      </section>
      <Inspector key={'inspector-' + previewId} project={project} selected={selected} several={several ? <SeveralFields nodes={group} project={project} patch={patchAll}
          align={(axis, edge) => arrange((nodes, boxes, at) => align(nodes, boxes, at, edge))(axis)} distribute={arrange(distribute)} drop={drop}
          group={makeGroup} ungroup={() => patchAll(each({ group: undefined }))} rename={name => patchAll(each({ group: name }), 'group')}
          combine={combine} fail={setError} prefab={() => showPrefabs(true)}/> : undefined} duplicate={duplicate} remove={remove} change={commit} patch={patchSelected}
        handle={handle} editLight={next => { editLight(next); if (next) { setTool('translate'); setTab('Scene'); } }}
        moveTarget={id => { choose(id); selectTool('translate'); }}
        bone={activeBone} selectBone={selectBone} brush={brush} setBrush={setBrush} tileBrush={tileBrush} setTileBrush={setTileBrush} openSheet={openSheet}
        face={face} setFace={setFace} focus={focus} fail={setError}
        editSettings={() => { showFile(gameSettings); switchTab('Script'); }}
        showCamera={tab === 'Scene' ? () => { setAngle('Game camera'); view.current?.('Game camera'); } : undefined}/>
    </>}
    <footer>
      <div className="save-state">{session?.sample ? 'Example preview' : connection ? 'Apply changes to save in ' + connection.host : saved === undefined ? 'Saving…' :
        saved ? <><CheckCheck/>{example ? 'Example draft saved' : 'Saved locally'}</> :
        behind ? <button onClick={() => hideNotice('')}><TriangleAlert/>Changed in another tab</button> : <button onClick={save}><Download/>Save a copy to keep edits</button>}</div>
      {playing ? <span>F3 for performance · {session.started && !session.paused ? 'Esc to pause, again to stop' : 'Esc to stop'}</span> : tab === 'Backend' ? <span>Web Container</span> : tab !== 'Scene' ? <span>{selected ? 'Selected ID    ' + selected.id : 'Choose an object to see its ID'}</span> :
        graphics.mode === 'map' ? <span>Select objects on the map and edit in Inspector</span> :
        software ? <span>Orbit, select a model and edit in Inspector</span> :
        <button className="hints" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setShortcuts(true)}><Keyboard/><span>Drag <b>{flat ? 'Pan' : 'Orbit'}</b></span>{!flat && <span>Right drag <b>Pan</b></span>}<span>Scroll <b>Zoom</b></span><span>F <b>Focus</b></span></button>}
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
    {starting && <NewScene cancel={() => showStarters(false)} open={data => { showStarters(false); replace(data); }}/>}
    {sheet !== undefined && <SpriteEditor project={project} open={sheet} change={commit} cancel={() => openSheet(undefined)}/>}
    {prefabs && <PrefabLibrary project={project} selected={selected} also={group} change={commit}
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
    <div role="status" className={notice && !error ? 'toast saved-notice' : ''}>{!error && notice}</div>
  </main>
  </PreviewId.Provider>;
}
