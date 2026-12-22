import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Color } from 'three';
import { Check, CircleCheck, CircleAlert, Plus, Redo2, Trash2, Undo2, Unlink2 } from 'lucide-react';
import { arrangeMaterial, createMaterialGraph, makeNode, materialNode, materialShader, materialTypes, removeMaterialNode, sampleMaterialRamp, waveProfiles,
  type GameNode, type MaterialGraph, type MaterialNode, type MaterialType, type ShaderProgram, type SurfaceShader, type Vec3 } from '@softn/game';
import { ColorField, NumberField, Slider, Vector } from './Fields';
import { MaterialCanvas, rampBackground, toHex } from './MaterialCanvas';
import { TextureField } from './TextureField';
import { mountShaderPreview, noPreview } from './ShaderEditor';
import { StudioDialog } from './StudioDialog';
import { useDialogUndo } from './undoKeys';
import './material.css';

interface Draft extends Pick<ShaderProgram, 'texture'|'maps'> { graph: MaterialGraph }
interface Props { node: GameNode; apply: (shader: SurfaceShader) => boolean; cancel: () => void }
const linear = (hex: string) => new Color(hex).toArray() as Vec3;
const previewSphere = makeNode('sphere','preview');

function example(node: GameNode, type: 'Noise' | 'Checker' | 'Wave' | 'Color' | 'Glaze' | 'Tiles' | 'Glass') {
  const graph = createMaterialGraph(linear(node.color), node.roughness, node.metalness);
  if (type === 'Color') return graph;
  const surface = graph.nodes[1];
  if (type === 'Glass') {
    const glass = materialNode('Glass', 'glass');
    const grain = materialNode('Noise', 'grain');
    const ripples = materialNode('Bump', 'ripples');
    glass.values = { ...glass.values, Color: linear('#56e2cc'), IOR: 1.52, Thickness: .54, Roughness: .18 };
    grain.values.Scale = 3.5;
    ripples.values.Strength = .24;
    ripples.values.Distance = .075;
    ripples.links.Height = { node: grain.id, port: 'Factor' };
    glass.links.Normal = { node: ripples.id, port: 'Normal' };
    surface.links = { Shader: { node: glass.id, port: 'Shader' } };
    return arrangeMaterial({ nodes: [glass, grain, ripples, surface] });
  }
  if (type === 'Tiles') {
    const rotate = materialNode('Vector rotate', 'orientation');
    rotate.operation = 'X axis';
    rotate.values.Angle = -Math.PI / 2;
    const tile = materialNode('Brick', 'tile');
    tile.values = { ...tile.values, 'Color 1': linear('#116391'), 'Color 2': linear('#3ce1d4'),
      Mortar: linear('#fff1cc'), 'Mortar size': .016, 'Mortar smooth': .5, Scale: 2.6, Width: .68, Height: .33 };
    tile.links.Vector = { node: rotate.id, port: 'Vector' };
    const bevel = materialNode('Bump','grout');
    bevel.operation = 'Invert';
    bevel.values.Distance = .018;
    bevel.links.Height = { node: tile.id, port: 'Factor' };
    const shine = materialNode('Glossy','ceramic');
    shine.values.Roughness = .15;
    shine.links.Color = { node: tile.id, port: 'Color' };
    shine.links.Normal = { node: bevel.id, port: 'Normal' };
    surface.links = { Shader: { node: shine.id, port: 'Shader' } };
    return arrangeMaterial({ nodes: [tile, rotate, bevel, shine, surface] });
  }
  if (type === 'Glaze') {
    const cells = materialNode('Voronoi', 'cells');
    const bump = materialNode('Bump', 'relief');
    const color = materialNode('Color ramp', 'glaze');
    const rim = materialNode('Fresnel', 'rim');
    const coat = materialNode('Principled', 'coat');
    const glow = materialNode('Emission', 'glow');
    const layers = materialNode('Mix shader', 'layers');
    cells.values.Scale = 6;
    color.stops = [{ at: .13, color: linear('#f7888c'), alpha: 1 }, { at: .63, color: linear('#441964'), alpha: 1 }];
    color.links.Factor = bump.links.Height = { node: cells.id, port: 'Distance' };
    coat.links.Normal = { node: bump.id, port: 'Normal' };
    coat.links['Base color'] = { node: color.id, port: 'Color' };
    glow.values.Color = linear('#ffcb83');
    layers.links = { A: { node: coat.id, port: 'Shader' }, B: { node: glow.id, port: 'Shader' },
      Factor: { node: rim.id, port: 'Factor' } };
    surface.links = { Shader: { node: layers.id, port: 'Shader' } };
    return arrangeMaterial({ nodes: [cells, color, bump, rim, coat, glow, layers, surface] });
  }
  const source = materialNode(type, 'pattern');
  const nodes = [source, surface];
  surface.links['Base color'] = { node: source.id, port: 'Color' };
  if (type !== 'Checker') {
    const ramp = materialNode('Color ramp', 'ramp');
    ramp.stops = [{ at: .24, color: linear('#321473'), alpha: 1 }, { at: .52, color: linear('#2961d8'), alpha: 1 },
      { at: .78, color: linear('#5af0bd'), alpha: 1 }];
    ramp.links.Factor = { node: source.id, port: 'Factor' };
    surface.links['Base color'] = { node: ramp.id, port: 'Color' };
    nodes.push(ramp);
  }
  if (type === 'Wave') {
    const time = materialNode('Time', 'clock');
    source.links.Phase = { node: time.id, port: 'Seconds' };
    source.values.Scale = 1.4;
    time.values.Rate = 2;
    nodes.push(time);
  }
  return arrangeMaterial({ nodes });
}

function Ramp({ node, edit }: { node: MaterialNode; edit: (patch: Partial<MaterialNode>, group?: string) => void }) {
  const stops = node.stops!;
  const [index, pick] = useState(0);
  const i = Math.min(index, stops.length - 1);
  const stop = stops[i];
  const update = (change: Partial<typeof stop>, key: string) =>
    edit({ stops: stops.map((s,j) => i === j ? { ...s, ...change } : s) }, key + i);
  function add() {
    const next = [...stops];
    // Split the widest remaining interval and interpolate its midpoint.
    const gaps = [0, ...stops.map(s => s.at), 1];
    let best = 0;
    gaps.slice(1).forEach((end,j) => { if (end - gaps[j] > gaps[best+1] - gaps[best]) best = j; });
    next.splice(best, 0, sampleMaterialRamp(node, (gaps[best] + gaps[best+1]) / 2));
    edit({ stops: next });
    pick(best);
  }
  return <>
    <div className="mat-ramp" style={{ background: stops.length === 1 ? toHex(stop.color) : rampBackground(node) }}>
      {stops.map((s,j) => <button key={j} aria-label={'Colour stop ' + (j+1)} aria-pressed={j === i}
        style={{ left: (s.at * 100) + '%', background: toHex(s.color) }} onClick={() => pick(j)}/>)}
    </div>
    <div className="actions">
      <select aria-label="Selected stop" value={i} onChange={e => pick(+e.target.value)}>
        {stops.map((s,j) => <option key={j} value={j}>Stop {j+1} · {Math.round(s.at*100)}%</option>)}
      </select>
      <button className="icon" title="Add colour stop" disabled={stops.length >= 32} onClick={add}><Plus/></button>
      <button className="icon" title="Remove colour stop" disabled={stops.length <= 1}
        onClick={() => edit({ stops: stops.filter((_s,j) => j !== i) })}><Trash2/></button>
    </div>
    <ColorField label="Stop colour" color={toHex(stop.color)} change={c => update({ color: linear(c) }, 'stop')}/>
    <Slider label="Position" min={stops[i-1]?.at ?? 0} max={stops[i+1]?.at ?? 1} value={stop.at}
      change={at => update({ at }, 'at')}/>
    <Slider label="Opacity" value={stop.alpha} change={alpha => update({ alpha }, 'alpha')}/>
  </>;
}

function Properties({ node, edit, remove, draft, load, report }: {
  node: MaterialNode; edit: (patch: Partial<MaterialNode>, group?: string) => void;
  draft: Draft; load: (patch: Pick<Draft,'texture'|'maps'>) => void; remove: () => void; report: (reason: string) => void;
}) {
  const spec = materialTypes[node.type];
  const set = (name: string, value: number | Vec3) => edit({ values: { ...node.values, [name]: value } }, name);
  return <div className="fields mat-settings">
    <div className="bar">
      <h2>{node.type === 'Surface' ? 'Material output' : node.type}</h2>
      {node.type !== 'Surface' && <button className="icon" title="Delete material node" onClick={remove}><Trash2/></button>}
    </div>
    {node.type === 'Image' && <TextureField program={draft} slot={node.image ?? 0}
      select={image => edit({ image })} change={load} report={report}/>}
    {node.type === 'Surface' && node.links.Shader && <p>The connected shader replaces the material settings below.</p>}
    {node.type === 'Coordinates' && <p>Generated coordinates span the mesh bounds. UV uses the mesh’s texture coordinates.</p>}
    {node.type === 'Glass' && <p>The tint shows light transmitted through one world unit. Increase thickness for a deeper colour or IOR for stronger refraction.</p>}
    {node.type === 'Principled' && <p>Raise Transmission to refract the opaque scene through the nonmetallic part of this surface.</p>}
    {node.type === 'Geometry' && <p>Position is in Blender world axes. Directions and normals use view space.</p>}
    {spec.operations && <label className="field"><span>{node.stops ? 'Interpolation' : node.type === 'Wave' ? 'Direction' : 'Operation'}</span>
      <select aria-label="Node operation" value={node.operation ?? spec.operations[0]} onChange={e => edit({ operation: e.target.value })}>
        {spec.operations.map(op => <option key={op}>{op}</option>)}
      </select>
    </label>}
    {node.type === 'Wave' && <label className="field"><span>Profile</span>
      <select aria-label="Wave profile" value={node.profile ?? 'Sine'} onChange={e => edit({ profile: e.target.value as MaterialNode['profile'] })}>
        {waveProfiles.map(profile => <option key={profile}>{profile}</option>)}
      </select>
    </label>}
    {node.type === 'Vector rotate' && <><label><input type="checkbox" checked={!!node.invert}
      onChange={() => edit({ invert: !node.invert })}/> Invert rotation</label><p>Angles use radians.</p></>}
    {['Math','Mix','Map range'].includes(node.type) && <label><input type="checkbox" checked={!!node.clamp}
      onChange={() => edit({ clamp: !node.clamp })}/> {node.type === 'Map range' ? 'Clamp to output range' : 'Clamp to 0–1'}</label>}
    {node.stops && <Ramp node={node} edit={edit}/>}
    {Object.entries(spec.inputs).map(([key,{ type }]) => {
      const v = node.values[key] ?? spec.inputs[key].initial, edge = node.links[key];
      if (!edge && node.type === 'Vector rotate' && ((key === 'Axis' && node.operation !== 'Axis angle') ||
        (key === 'Angle' && node.operation === 'Euler XYZ') || (key === 'Rotation' && node.operation !== 'Euler XYZ'))) return null;
      if (edge) return <div className="field mat-linked" key={key}><span>{key}</span>Connected
        <button className="icon" title={'Disconnect ' + key} onClick={() => {
          const links = { ...node.links }; delete links[key]; edit({ links });
        }}><Unlink2/></button></div>;
      if (type === 'shader') return <p key={key}>{node.type === 'Surface' ? 'Connect a green shader output or use the built-in surface below.' : 'Connect a shader to ' + key + '.'}</p>;
      if (key === 'Normal') return <p key={key}>Uses the surface normal until a normal is connected.</p>;
      if (type === 'color') return <ColorField key={key} label={node.type === 'Glass' ? 'Absorption tint' : key}
        color={toHex(v as Vec3)} change={c => set(key, linear(c))}/>;
      if (type === 'vector') {
        if (key === 'Vector' && node.type !== 'Separate') return <p key={key}>Uses {node.type === 'Image' ? 'UV' : 'generated coordinates'} until a vector is connected.</p>;
        return <Vector key={key} title={key} value={v as Vec3} onChange={next => set(key,next)}/>;
      }
      if (['Roughness','Metallic','Factor','Alpha','Transmission','Fresnel'].includes(key)) return <Slider key={key}
        label={key} value={v as number} change={next => set(key,next)}/>;
      return <label className="field mat-number" key={key}><span>{key}</span>
        <NumberField label={key} min={key === 'IOR' ? .001 : key === 'Thickness' ? 0 : undefined}
          value={v as number} onChange={next => set(key,next)}/></label>;
    })}
    {node.type === 'Time' && <p>Seconds since Play began, multiplied by Rate. Connect to Wave → Phase for animated bands.</p>}
  </div>;
}

export function MaterialEditor({ node, apply, cancel }: Props) {
  const [draft, set] = useState<Draft>(() => ({
    graph: node.shader?.graph ?? example(node,'Color'), texture: node.shader?.program?.texture, maps: node.shader?.program?.maps,
  }));
  const { graph, texture, maps } = draft;
  const [selected, setSelected] = useState(graph.nodes.find(n => n.type !== 'Surface')?.id ?? graph.nodes[0].id);
  const current = graph.nodes.find(n => n.id === selected) ?? graph.nodes[0];
  const [frame, fit] = useState(0);
  const [issue, report] = useState('');
  const [sphere, setSphere] = useState(false);
  const [isolate, setIsolate] = useState('');
  const select = (id: string) => {
    if (id !== selected) setIsolate('');
    setSelected(id);
  };
  const selectedOutput = materialTypes[current.type].outputs[isolate] ? isolate : '';
  const solo = selectedOutput ? current.id : '';
  const [dirty, mark] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<ReturnType<typeof mountShaderPreview>>();
  const past = useRef<Draft[]>([]), future = useRef<Draft[]>([]);
  const merge = useRef<{ key?: string; time: number }>({ time: 0 });
  const speed = node.shader?.speed ?? 1;

  function update(next: Draft, key?: string) {
    const now = performance.now();
    if (!key || merge.current.key !== key || now - merge.current.time > 500) {
      past.current = [...past.current.slice(-39), draft];
    }
    merge.current = { key, time: now };
    future.current = [];
    set(next);
    mark(true);
  }
  function restore(undo: boolean) {
    const target = (undo ? past : future).current.pop();
    if (!target) return;
    (undo ? future : past).current.push(draft);
    merge.current = { time: 0 };
    set(target);
    setIsolate('');
    mark(true);
    fit(f => f+1);
  }
  useDialogUndo(draft, () => restore(true), () => restore(false));
  const change = (graph: MaterialGraph) => update({ ...draft, graph });
  const edit = (patch: Partial<MaterialNode>, key?: string) => {
    const nodes = graph.nodes.map(n => n === current ? { ...n, ...patch } : n);
    update({ ...draft, graph: { nodes } }, key && (current.id + '-' + key));
  };
  const remove = () => {
    if (current.type === 'Surface') return;
    change(removeMaterialNode(graph, current.id));
    select(graph.nodes.find(n => n.type === 'Surface')!.id);
  };
  function add(type: MaterialType) {
    const ids = new Set(graph.nodes.map(n => n.id));
    let i = 1;
    while (ids.has('n' + i)) i++;
    const item = materialNode(type, 'n' + i);
    if (type === 'Image') {
      const used = new Set(graph.nodes.filter(n => n.type === 'Image').map(n => n.image ?? 0));
      item.image = [0,1,2,3].find(i => !used.has(i)) ?? 0;
    }
    const next = arrangeMaterial({ nodes: [...graph.nodes, item] });
    change(next);
    select(item.id);
    fit(f => f+1);
  }
  const [live, setLive] = useState(true);
  useLayoutEffect(() => {
    preview.current = mountShaderPreview(canvas.current!, node, setLive);
    return () => preview.current?.dispose();
  }, [node]);
  useEffect(() => {
    const handle = setTimeout(() => {
      try {
        // Preview a single output without changing the working graph or undo history.
        let shown = graph;
        if (solo) {
          const output = materialNode('Surface', graph.nodes.find(n => n.type === 'Surface')!.id);
          const src = graph.nodes.find(n => n.id === solo)!;
          const key = materialTypes[src.type].outputs[selectedOutput] === 'shader' ? 'Shader' : 'Emission';
          output.values['Base color'] = [0,0,0];
          output.links[key] = { node: solo, port: selectedOutput };
          shown = { nodes: graph.nodes.map(n => n.type === 'Surface' ? output : n) };
        }
        const shader = materialShader(shown, sphere ? [] : node.mesh?.vertices, texture, speed, maps);
        preview.current!.compile(shader, sphere ? previewSphere : node);
        report('');
        mark(false);
      } catch (e) { report((e as Error).message); }
    }, 80);
    return () => clearTimeout(handle);
  }, [graph, texture, maps, node, sphere, speed, solo, selectedOutput]);
  function save() {
    try {
      const shader = materialShader(graph, node.mesh?.vertices, texture, speed, maps);
      preview.current!.compile(shader);
      if (!apply(shader)) report('Could not save this graph. Check the project size and texture limits.');
    } catch (e) { report((e as Error).message); }
  }
  return <StudioDialog className="material-editor" title={'Material nodes · ' + node.name} cancel={cancel} actions={<>
    <button className="icon" disabled={!past.current.length} title="Undo graph edit" onClick={() => restore(true)}><Undo2/></button>
    <button className="icon" disabled={!future.current.length} title="Redo graph edit" onClick={() => restore(false)}><Redo2/></button>
    <button className="play" onClick={save}><Check/>Apply material</button>
  </>}>
    <div className="dialog-body" onKeyDown={e => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Delete') remove();
    }}>
      <div className="mat-left">
        <div className="bar">
          <select aria-label="Add material node" value="" disabled={graph.nodes.length >= 128}
            onChange={e => add(e.target.value as MaterialType)}>
            <option value="" disabled>＋ Add node</option>
            {Object.keys(materialTypes).filter(t => t !== 'Surface').map(t => <option key={t}>{t}</option>)}
          </select>
          <select aria-label="Material preset" value="" onChange={e => {
            const preset = example(node, e.target.value as Parameters<typeof example>[1]);
            setIsolate('');
            change(preset);
            select(preset.nodes[0].id);
            fit(f => f+1);
          }}>
            <option value="" disabled>Presets</option>
            <option value="Color">Solid colour</option><option value="Checker">Checker</option>
            <option value="Noise">Mineral</option><option value="Wave">Moving bands</option>
            <option value="Glaze">Glazed cells</option>
            <option value="Tiles">Porcelain tiles</option>
            <option value="Glass">Sea glass</option>
          </select>
          <span>{graph.nodes.length} nodes</span>
        </div>
        <MaterialCanvas graph={graph} change={change} frame={frame} selected={current.id} select={select} issue={report}/>
        <div className={'mat-status' + (issue ? ' issue' : '')} aria-live="polite">
          {issue || !live ? <CircleAlert/> : <CircleCheck/>}
          {issue || (dirty ? 'Updating preview…' : !live ? 'Not compiled · Play shows the material' : solo ? 'Previewing ' + current.type + ' → ' + selectedOutput + ' · Apply saves the whole material' : 'Compiled · WebGL 2')}
        </div>
      </div>
      <aside>
        <div className="mat-preview"><canvas ref={canvas} aria-label="Material preview"/>
          {!live && <p className="no-preview">{noPreview}</p>}</div>
        <div className="actions">
          <button aria-pressed={!sphere} onClick={() => setSphere(false)}>Object</button>
          <button aria-pressed={sphere} onClick={() => setSphere(true)}>Sphere</button>
        </div>
        {current.type !== 'Surface' && <label className="field mat-preview-field" data-isolated={!!solo}>
          <span>Preview</span>
          <select aria-label="Preview output" value={selectedOutput} onChange={e => setIsolate(e.target.value)}>
            <option value="">Full material</option>
            {Object.keys(materialTypes[current.type].outputs).map(port => <option key={port} value={port}>{port}</option>)}
          </select>
        </label>}
        <Properties node={current} key={current.id} edit={edit} remove={remove} draft={draft}
          load={patch => update({ ...draft, ...patch })} report={report}/>
      </aside>
    </div>
  </StudioDialog>;
}
