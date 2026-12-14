import { useEffect, useRef, useState } from 'react';
import { Box, Camera, Candy, Crosshair, Fan, FileArchive, Flower2, FolderOpen, Gem, Layers, Orbit, Radio, Sailboat, Sun } from 'lucide-react';
import beacon from '../../../examples/game-studio/Beacon.blend?url';
import beaconGame from '../../../examples/game-studio/Beacon.js?raw';
import sunChaser from '../../../examples/game-studio/Sun-Chaser.blend?url';
import sunGame from '../../../examples/game-studio/Sun-Chaser.js?raw';
import candy from '../../../examples/game-studio/Candy-Tower.blend?url';
import blenderSample from '../../../examples/game-studio/Sailboat.blend?url';
import godotSample from '../../../examples/game-studio/Crystal-Isles.zip?url';
import windmill from '../../../examples/game-studio/Windmill.blend?url';
import orrery from '../../../examples/game-studio/Orrery.blend?url';
import relay from '../../../examples/game-studio/Signal-Relay.zip?url';
import garden from '../../../examples/game-studio/Echo-Garden.zip?url';
import harbour from '../../../examples/game-studio/Moonlight-Harbour.blend?url';
import solarium from '../../../examples/game-studio/Solarium.blend?url';
import carnival from '../../../examples/game-studio/Clockwork-Carnival.blend?url';
import hollow from '../../../examples/game-studio/Mosslight-Hollow.blend?url';
import loom from '../../../examples/game-studio/Celestial-Loom.blend?url';
import bay from '../../../examples/game-studio/Beacon-Bay.zip?url';
import vault from '../../../examples/game-studio/Neon-Vault.zip?url';
import coral from '../../../examples/game-studio/Coral-Foundry.blend?url';
import forge from '../../../examples/game-studio/Signal-Forge.zip?url';
import neon from '../../../examples/game-studio/Neon-Run.zip?url';
import port from '../../../examples/game-studio/Star-Port.zip?url';
import works from '../../../examples/game-studio/Orbit-Works.zip?url';
import courier from '../../../examples/game-studio/Sky-Courier.zip?url';
import type { GameProject } from '@softn/game';
import { StudioDialog } from './StudioDialog';
import './import.css';

export interface ImportChoice {
  kind: 'Blender' | 'Godot';
  files?: File[];
}
interface Result { project: GameProject; warnings: string[] }
interface Reply { scenes?: string[]; result?: Result; error?: string }

const samples = {
  Blender: [
    { url: hollow, name: 'Mosslight Hollow', icon: Flower2, text: 'Scatter moss and golden spots around a mushroom cottage. Change the seed and spacing.' },
    { url: loom, name: 'Celestial Loom', icon: Orbit, text: 'Wind a spiral of beads around an animated orrery using curve nodes and named attributes.' },
    { url: coral, name: 'Coral Foundry', icon: Flower2, text: 'Adjust anemone petals and inspect reusable Geometry Nodes groups on a coral reef.' },
    { url: carnival, name: 'Clockwork Carnival', icon: Fan, text: 'Watch a miniature Ferris wheel with animated gondolas and layered NLA actions.' },
    { url: solarium, name: 'Solarium', icon: Sun, text: 'Polished metals lit by a packed HDR world. Try rotating the sky.' },
    { url: harbour, name: 'Moonlight Harbour', icon: Sailboat, text: 'A lantern-lit village with camera optics, shadows and bloom' },
    { url: blenderSample, name: 'Sailboat', icon: Sailboat, text: 'A rigged sail, mesh modifiers and procedural water' },
    { url: windmill, name: 'Windmill', icon: Fan, text: 'Linked modifiers, array caps and a constrained ribbon' },
    { url: orrery, name: 'Orrery', icon: Orbit, text: 'Nested shader groups, layered surfaces and packed textures' },
    { url: beacon, name: 'Beacon', icon: Crosshair, text: 'A crane with live IK and a JavaScript game. Steer with WASD.' },
    { url: candy, name: 'Candy Tower', icon: Candy, text: 'Spiral ribbons, bent candy canes and displaced marshmallow' },
    { url: sunChaser, name: 'Sun Chaser', icon: Sun, text: 'Stretch a sunflower to catch rain. Hold left, then sweep right.' },
  ],
  Godot: [
    { url: bay, name: 'Beacon Bay', icon: Sailboat, text: 'Aim the lighthouse with A and D. Tap Space to signal three boats.' },
    { url: vault, name: 'Neon Vault', icon: Layers, text: 'Tap Space to vault three laser gates. Hold S to slow the course.' },
    { url: forge, name: 'Signal Forge', icon: Layers, text: 'Tap Space on green to temper three ingots. A masked additive layer drives the press.' },
    { url: courier, name: 'Sky Courier', icon: Orbit, text: 'Steer with A and D. Press Space to boost through three rings using a nested animation tree.' },
    { url: works, name: 'Orbit Works', icon: Orbit, text: 'Press Space when the cargo lines up. Dock three loads to win.' },
    { url: port, name: 'Star Port', icon: Orbit, text: 'Fly between docks with Space. Press P to pause and resume.' },
    { url: neon, name: 'Neon Run', icon: Orbit, text: 'Race through glowing rings. Press Space, then steer with A and D.' },
    { url: godotSample, name: 'Crystal Isles', icon: Gem, text: 'A binary scene with GDScript and a spatial shader' },
    { url: relay, name: 'Signal Relay', icon: Radio, text: 'Sensors, timers and signals. Tap B five times once the gold ball rises.' },
    { url: garden, name: 'Echo Garden', icon: Flower2, text: 'Watch the flowers, then repeat the sequence with A, W and D' },
  ],
};

export function ProjectImport({ choice, cancel, apply }: {
  choice: ImportChoice; cancel: () => void; apply: (project: GameProject) => void;
}) {
  const { kind } = choice;
  const input = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker>();
  const [files, setFiles] = useState(choice.files);
  const [scenes, setScenes] = useState<string[]>([]);
  const [scene, setScene] = useState('');
  const [error, report] = useState('');
  const [result, setResult] = useState<Result>();
  const [controller, setController] = useState<string>();
  const [classicView, setClassicView] = useState(false);
  const converted = result?.project;
  const project = converted && (controller || classicView) ? { ...converted, ...controller && {code:controller},
    ...classicView && converted.camera && {camera:{ ...converted.camera, fov:32 }} } : converted;
  const bodyCount = project?.nodes.filter(n => n.body).length;
  const clipCount=(project?.motion?.clips.length ?? 0) +
    (project?.motionLayers ?? []).reduce((total,layer)=>total+layer.graph.clips.length,0);
  const ruleCount = project?.nodes.reduce((sum,n) => sum + (n.animation?.constraints?.length ?? 0),0);
  const [fetching, setFetching] = useState(false);
  const pending = fetching || (!!files && !error && !result);
  useEffect(() => {
    folder.current?.setAttribute('webkitdirectory', '');
    if (!files) return;
    const w = new Worker(new URL('./project-import.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onerror = e => report(e.message || 'Could not start the project importer.');
    w.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.scenes) { setScenes(data.scenes); setScene(data.scenes[0]); }
      if (data.error) report(data.error);
      if (data.result) setResult(data.result);
    };
    w.postMessage({ kind, files, paths: files.map(f => f.webkitRelativePath) });
    return () => { w.terminate(); worker.current = undefined; };
  }, [files, kind]);
  const choose = (selection: File[], code?: string, classic = false) => {
    setClassicView(classic);
    setController(code);
    setFiles(selection);
    setResult(undefined);
    setScenes([]);
    report('');
  };
  const pick = (el: HTMLInputElement) => {
    if (!el.files?.length) return;
    choose(Array.from(el.files));
    el.value = '';
  };
  const sample = async (url: string, name: string) => {
    setFetching(true);
    report('');
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error();
      choose([new File([await response.blob()], name.replaceAll(' ', '-') + (kind === 'Blender' ? '.blend' : '.zip'))],
        url === beacon ? beaconGame : url === sunChaser ? sunGame : undefined,
        kind === 'Blender' && ![harbour,solarium,carnival,coral,loom,hollow].includes(url));
    } catch { report('Could not load the example. Choose a local project or try again.'); }
    finally { setFetching(false); }
  };
  return <StudioDialog title={'Import ' + kind + ' project'} cancel={cancel} className="import-dialog">
    <div className="import-review">
      <p>{kind === 'Blender' ? 'Choose a .blend file to edit supported modifier stacks, armatures, animation keys and material nodes. Check conversion notes for baked or skipped features. Python is ignored.' :
        'Choose a project folder, ZIP or a .tscn or .scn scene with its dependencies. Review translated GDScript in Script before pressing Play. Spatial shaders convert to GLSL.'} Conversion stays in this browser.</p>
      <input hidden type="file" ref={input} onChange={e => pick(e.target)}
        multiple={kind === 'Godot'} accept={kind === 'Godot' ? '.zip,.godot,.tscn,.escn,.scn,.tres,.res,.gd,.gdshader,.shader,.obj,.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp,.hdr' : '.blend'}/>
      <input hidden type="file" ref={folder} multiple onChange={e => pick(e.target)}/>
      <div className="actions">
        {kind === 'Godot' && <button disabled={pending} onClick={() => folder.current?.click()}><FolderOpen/>Choose folder</button>}
        <button disabled={pending} onClick={() => input.current?.click()}><FileArchive/>{kind === 'Godot' ? 'Choose ZIP or files' : 'Choose .blend file'}</button>
      </div>
      {!pending && !result && samples[kind].map(({ name, url, icon: Icon, text }) =>
        <button key={name} className="import-sample" onClick={() => sample(url, name)}>
          <Icon/><span><strong>Try {name}</strong><small>{text}</small></span>
        </button>)}
      {scenes.length > 0 && <label className="field"><span>Entry scene</span>
        <select aria-label="Entry scene" disabled={pending} value={scene} onChange={e => {
          setScene(e.target.value);
          report('');
          setResult(undefined);
          worker.current?.postMessage({ kind, scene: e.target.value });
        }}>
          {scenes.map(path => <option key={path}>{path}</option>)}
        </select>
      </label>}
      {pending && <p aria-live="polite">Reading project…</p>}
      {error && <p className="issue" aria-live="polite">{error}</p>}
      {project && result && <>
        <div className="import-stats">
          <h2><Layers/>{project.name}</h2>
          <div><span><Box/>{project.nodes.length} {project.nodes.length === 1 ? 'object' : 'objects'}</span>
            <span><Orbit/>{bodyCount} {bodyCount === 1 ? 'body' : 'bodies'}</span>
            {!!ruleCount && <span>{ruleCount} live {ruleCount === 1 ? 'constraint' : 'constraints'}</span>}
            <span><Camera/>{project.camera ? 'Scene camera' : 'Default view'}</span>
            {!!project.lights?.length && <span><Sun/>{project.lights.length} {project.lights.length === 1 ? 'light' : 'lights'}</span>}
            {project.environment && <span><Sun/>HDR sky</span>}
            {project.nodes.some(n => n.rig) && <span>{project.nodes.filter(n => n.rig).length} rigged</span>}
            {!!clipCount && <span>{clipCount} motion {clipCount===1 ? 'clip' : 'clips'}</span>}
            {project.nodes.some(n => n.modifiers) && <span>{project.nodes.filter(n => n.modifiers).length} with modifiers</span>}
            {project.nodes.some(n => n.animation?.keys.length) && <span>{project.nodes.reduce((sum,n) => sum + (n.animation?.keys.length ?? 0),0)} pose keys</span>}
            {project.nodes.some(n => n.shader?.graph) && <span>{project.nodes.filter(n => n.shader?.graph).length} material graphs</span>}
            {project.nodes.some(n => n.shader) && <span>{project.nodes.filter(n => n.shader).length} shaded</span>}
            {project.code && <span>Script included</span>}
          </div>
        </div>
        {result.warnings.length > 0 && <div className="import-notices">
          <h3>Conversion notes</h3>
          <ul>{result.warnings.map((msg,i) => <li key={i}>{msg}</li>)}</ul>
        </div>}
        <p>Opening replaces the current scene. Undo restores it while this tab stays open. Save a copy first to keep it across sessions.</p>
      </>}
    </div>
    <div className="import-footer">
      <button onClick={cancel}>Cancel</button>
      <button className="play" disabled={!project} onClick={() => { if (project) apply(project); }}>Open converted scene</button>
    </div>
  </StudioDialog>;
}
