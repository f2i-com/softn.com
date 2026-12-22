import { useState } from 'react';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { Check, ChevronDown, ChevronUp, Eye, EyeOff, Layers, Plus, X } from 'lucide-react';
import {
  createModifier, modifierPatch, modifierReference, primitiveMesh,
  type GameNode, type MeshModifier, type ModifierKind, type ModifierReference, type Primitive, type Vec3,
} from '@softn/game';
import { labelled, NumberField, Slider, Vector } from './Fields';
import { GeometryNodeFields } from './GeometryNodeFields';
import './ModifierFields.css';

interface Props {
  node: GameNode;
  nodes: GameNode[];
  patch: (fields: Partial<GameNode>, group?: string) => boolean;
  fail: (text: string) => void;
}

const names: Record<ModifierKind, string> = {
  geometryNodes: 'Geometry Nodes',
  subdivision: 'Subdivision', array: 'Array', bevel: 'Bevel', mirror: 'Mirror',
  smooth: 'Smooth', solidify: 'Solidify', triangulate: 'Triangulate',
  deform: 'Simple Deform', cast: 'Cast', displace: 'Displace', screw: 'Screw', weld: 'Weld',
};

function LocalFrame({ value, update }: { value: ModifierReference; update: (matrix: number[], group: string) => void }) {
  const matrix = new Matrix4().fromArray(value.matrix);
  const p = new Vector3(), q = new Quaternion(), s = new Vector3();
  matrix.decompose(p,q,s);
  const e = new Euler().setFromQuaternion(q);
  const degrees = [e.x,e.y,e.z].map(n => n * 180 / Math.PI) as Vec3;
  return <>
    <Vector title="Origin" value={p.toArray()} onChange={position =>
      update(matrix.setPosition(...position).toArray(), 'origin')}/>
    <Vector title="Angles" value={degrees} step={1} onChange={angles => {
      const [x,y,z] = angles.map(n => n * Math.PI / 180);
      update(matrix.compose(p,q.setFromEuler(new Euler(x,y,z)),s).toArray(), 'angles');
    }}/>
    <Vector title="Frame scale" value={s.toArray()} onChange={scale =>
      update(matrix.compose(p,q,s.fromArray(scale)).toArray(), 'frame-scale')}/>
  </>;
}

function Settings({ item, change, node, nodes }: Pick<Props, 'node' | 'nodes'> & {
  item: MeshModifier; change: (item: MeshModifier, group?: string) => void;
}) {
  const integer = (label: string, value: number, min: number, max: number, set: (n: number) => MeshModifier) =>
    <label className="field"><span>{label}</span>
      <NumberField label={label} min={min} max={max} step={1} value={value}
        onChange={n => change(set(Math.round(n)), label)}/></label>;
  const toggle = (label: string, value: boolean, set: (n: boolean) => MeshModifier) =>
    <label className="modifier-check"><input type="checkbox" checked={value}
      onChange={() => change(set(!value))}/>{label}</label>;
  const number = (label: string, value: number, min: number, max: number, set: (n: number) => MeshModifier, step = .01) =>
    <label className="field"><span>{labelled(label)}</span>
      <NumberField label={label} value={value} min={min} max={max} step={step}
        onChange={n => change(set(n), label)}/></label>;
  const axes = (mask: number, set: (n: number) => MeshModifier, title = 'Axes', skip = -1) =>
    <div className="field"><span>{title}</span>
      {['X','Y','Z'].map((axis,i) => i !== skip && <button key={axis} aria-label={axis + ' axis'} aria-pressed={!!(mask & (1 << i))}
        onClick={() => change(set(mask ^ (1 << i)))}>{axis}</button>)}
    </div>;
  const axis = (item.kind === 'deform' || item.kind === 'screw') && <div className="field"><span>Axis</span>
    {['X','Y','Z'].map((name,axis) => <button key={name} aria-label={'Axis ' + name} aria-pressed={axis === item.axis}
      onClick={() => change({ ...item, axis })}>{name}</button>)}
  </div>;
  const others = nodes.filter(n => n.id !== node.id);
  const label = item.kind === 'array' ? 'Object offset' : item.kind === 'mirror' ? 'Mirror plane' :
    item.kind === 'screw' ? 'Axis object' : item.kind === 'cast' ? 'Control object' : 'Deform origin';
  const reference = (item.kind === 'array' || item.kind === 'mirror' || item.kind === 'screw' ||
    item.kind === 'deform' || item.kind === 'cast') && <>
    <label className="field"><span>{label}</span>
      <select aria-label={label}
        value={item.reference?.target ?? (item.reference ? '@local' : '')} onChange={e => {
        const id = e.target.value;
        const target = others.find(n => n.id === id);
        change({ ...item, reference: target ? modifierReference(node, target) : id ?
          { matrix: item.reference?.matrix ?? new Matrix4().toArray() } : undefined });
      }}>
        <option value="">{item.kind === 'array' ? 'None' : 'Object origin'}</option>
        <option value="@local">Local transform</option>
        {others.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
      </select>
    </label>
    {item.reference && !item.reference.target &&
      <LocalFrame value={item.reference} update={(matrix, group) => change({ ...item, reference: { matrix } }, group)}/>}
    {item.reference?.target && <p>Moving the linked object updates this stack. Select Local transform to detach it.</p>}
  </>;
  switch (item.kind) {
    case 'geometryNodes': return <GeometryNodeFields graph={item.graph} node={node} nodes={nodes}
      change={(graph,key)=>change({...item,graph},key)}/>;
    case 'deform': return <>
      <label className="field"><span>Method</span>
        <select aria-label="Deform method" value={item.method}
          onChange={e => change({ ...item, method: e.target.value as typeof item.method })}>
          <option value="twist">Twist</option><option value="bend">Bend</option>
          <option value="taper">Taper</option><option value="stretch">Stretch</option>
        </select>
      </label>
      {axis}
      {item.method === 'twist' || item.method === 'bend' ?
        number('Angle °', item.angle, -36000, 36000, angle => ({ ...item, angle }), 1) :
        number('Factor', item.factor, -1000, 1000, factor => ({ ...item, factor }))}
      {item.method !== 'bend' && axes(item.lock, lock => ({ ...item, lock }), 'Lock', item.axis)}
      <Slider label="Lower limit" value={item.limits[0]} max={item.limits[1]}
        change={min => change({ ...item, limits: [min,item.limits[1]] }, 'lower')}/>
      <Slider label="Upper limit" value={item.limits[1]} min={item.limits[0]}
        change={max => change({ ...item, limits: [item.limits[0],max] }, 'upper')}/>
      {reference}
      <p>Add Subdivision with Simple before this modifier for smoother curves.</p>
    </>;
    case 'cast': return <>
      <label className="field"><span>Shape</span>
        <select aria-label="Cast shape" value={item.shape}
          onChange={e => change({ ...item, shape: e.target.value as typeof item.shape })}>
          <option value="sphere">Sphere</option><option value="cylinder">Cylinder</option><option value="cuboid">Cuboid</option>
        </select>
      </label>
      {axes(item.axes, axes => ({ ...item, axes }), 'Axes', item.shape === 'cylinder' ? 1 : -1)}
      <Slider label="Factor" min={Math.min(-1,item.factor)} max={Math.max(1,item.factor)}
        value={item.factor} change={factor => change({ ...item, factor }, 'factor')}/>
      {number('Radius', item.radius, 0, 10000, radius => ({ ...item, radius }))}
      {toggle('Use radius as size', item.useRadius, useRadius => ({ ...item, useRadius }))}
      {!item.useRadius && number('Size', item.size, 0, 10000, size => ({ ...item, size }))}
      {reference}
      {item.reference && toggle('Use transform', item.transform, transform => ({ ...item, transform }))}
      <p>Radius 0 affects the entire mesh. Size 0 estimates the shape from its vertices.</p>
    </>;
    case 'displace': return <>
      <label className="field"><span>Direction</span>
        <select aria-label="Displace direction" value={item.direction}
          onChange={e => change({ ...item, direction: e.target.value as typeof item.direction })}>
          <option value="normal">Normal</option><option value="x">X</option><option value="y">Y</option><option value="z">Z</option>
        </select>
      </label>
      {number('Strength', item.strength, -10000, 10000, strength => ({ ...item, strength }))}
      <Slider label="Midlevel" value={item.midLevel} change={midLevel => change({ ...item, midLevel }, 'midlevel')}/>
      <p>Constant white displacement. Negative strength reverses the direction.</p>
    </>;
    case 'screw': return <>
      {axis}
      {number('Angle °', item.angle,-36000,36000, angle => ({ ...item, angle }),1)}
      {integer('Steps', item.steps,1,10000, steps => ({ ...item, steps }))}
      {integer('Iterations', item.iterations,1,10000, iterations => ({ ...item, iterations }))}
      {reference}
      {item.reference && toggle('Object screw', item.useObjectOffset, useObjectOffset => ({ ...item, useObjectOffset }))}
      {(!item.reference || !item.useObjectOffset) && number('Screw offset', item.offset,-10000,10000, offset => ({ ...item, offset }))}
      {toggle('Flip normals', item.flip, flip => ({ ...item, flip }))}
      {toggle('Merge axis', item.merge, merge => ({ ...item, merge }))}
      {item.merge && number('Merge distance', item.tolerance,0,10000, tolerance => ({ ...item, tolerance }),.001)}
      <p>Revolves each profile edge around the axis. A single polygon offset from the axis works best.</p>
    </>;
    case 'weld': return <>
      {number('Distance', item.distance, 0, 10000, distance => ({ ...item, distance }),.001)}
      {toggle('Only connected', item.connected, connected => ({ ...item, connected }))}
    </>;
    case 'array': return <>
      {toggle('Fit length', item.fitLength !== undefined, fit => ({ ...item, fitLength: fit ? 2 : undefined }))}
      {item.fitLength === undefined ? integer('Count', item.count, 1, 10000, count => ({ ...item, count })) :
        <label className="field"><span>Length</span><NumberField label="Array length" min={0} value={item.fitLength}
          onChange={fitLength => change({ ...item, fitLength }, 'length')}/></label>}
      <Vector title="Relative offset" value={item.relative} onChange={relative => change({ ...item, relative }, 'relative')}/>
      <Vector title="Constant offset" value={item.offset} onChange={offset => change({ ...item, offset }, 'offset')}/>
      {reference}
      {(['startCap','endCap'] as const).map(field => <label key={field} className="field">
        <span>{field === 'startCap' ? 'Start cap' : 'End cap'}</span>
        <select aria-label={field === 'startCap' ? 'Start cap' : 'End cap'}
          value={item[field] ?? ''} onChange={e => change({ ...item, [field]: e.target.value || undefined })}>
          <option value="">None</option>
          {others.filter(n => n.mesh).map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      </label>)}
    </>;
    case 'mirror': return <>
      {axes(item.axes, axes => ({ ...item, axes }))}
      {reference}
      {toggle('Merge seam', item.merge, merge => ({ ...item, merge }))}
      {item.merge && <label className="field"><span>Distance</span>
        <NumberField label="Merge distance" value={item.tolerance} min={0} step={.001}
          onChange={tolerance => change({ ...item, tolerance }, 'distance')}/></label>}
    </>;
    case 'bevel': return <>
      <label className="field"><span>Width</span>
        <NumberField label="Bevel width" min={0} step={.01} value={item.width}
          onChange={width => change({ ...item, width }, 'width')}/></label>
      <Slider label="Angle °" max={180} step={1} value={item.angle}
        change={angle => change({ ...item, angle }, 'angle')}/>
      <p>One straight cut per sharp edge. Set 0° for all edges.</p>
    </>;
    case 'smooth': return <>
      {axes(item.axes, axes => ({ ...item, axes }))}
      <Slider label="Factor" min={Math.min(-1,item.factor)} max={Math.max(1,item.factor)}
        value={item.factor} change={factor => change({ ...item, factor }, 'factor')}/>
      {integer('Repeats', item.repeat, 0, 100, repeat => ({ ...item, repeat }))}
    </>;
    case 'solidify': return <>
      <label className="field"><span>Thickness</span>
        <NumberField label="Thickness" value={item.thickness} step={.01}
          onChange={thickness => change({ ...item, thickness }, 'thickness')}/></label>
      <Slider label="Offset" min={-1} value={item.offset} change={offset => change({ ...item, offset }, 'offset')}/>
      {toggle('Fill rim', item.rim, rim => ({ ...item, rim }))}
      {item.rim && toggle('Only rim', item.rimOnly, rimOnly => ({ ...item, rimOnly }))}
      {toggle('Flip normals', item.flip, flip => ({ ...item, flip }))}
    </>;
    case 'subdivision': return <>
      <label className="field"><span>Method</span>
        <select value={item.simple ? 'simple' : 'smooth'} onChange={e => change({ ...item, simple: e.target.value === 'simple' })}>
          <option value="smooth">Catmull-Clark</option><option value="simple">Simple</option>
        </select></label>
      {integer('Levels', item.levels, 0, 6, levels => ({ ...item, levels }))}
      {!item.simple && toggle('Limit surface', item.limit, limit => ({ ...item, limit }))}
    </>;
    case 'triangulate': return integer('Min sides', item.minimum, 3, 64, minimum => ({ ...item, minimum }));
  }
}

export function ModifierFields({ node, nodes, patch, fail }: Props) {
  const [kind, setKind] = useState<ModifierKind>('subdivision');
  const [active, setActive] = useState(0);
  const items = node.modifiers?.items ?? [];
  const selected = Math.min(active, items.length - 1);
  const current = items[selected];
  function update(next: MeshModifier[], index: number, group?: string, apply = 0) {
    try {
      let control = node.modifiers?.control ?? node.mesh ?? primitiveMesh(node.kind as Primitive);
      if (apply) control = modifierPatch(control, items.slice(0, apply), nodes).mesh;
      const changes = modifierPatch(control, next, nodes);
      if (patch(changes, group && 'mod-' + index + '-' + group)) setActive(Math.max(0,index));
    } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
  }
  function move(index: number, direction: number) {
    const next = items.slice();
    next.splice(index + direction, 0, ...next.splice(index, 1));
    update(next, index + direction);
  }
  return <details className="modifiers" open={items.length > 0}>
    <summary><Layers/>Modifiers{items.length > 0 && <small>{items.length}</small>}<ChevronDown/></summary>
    <div className="fields">
      <div className="actions">
        <select aria-label="Modifier type" value={kind} onChange={e => setKind(e.target.value as ModifierKind)}>
          {Object.entries(names).map(([k,label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <button disabled={items.length >= 32} onClick={() => update([...items, createModifier(kind)], items.length)}>
          <Plus/>Add
        </button>
      </div>
      {!!items.length && <div className="modifier-list">
        {items.map((item,i) => {
          const name = names[item.kind];
          return <div className="modifier-row" key={i} data-active={selected === i}>
            <button title={(item.enabled ? 'Disable ' : 'Enable ') + name} aria-pressed={item.enabled}
              onClick={() => update(items.map((m,j) => j === i ? { ...item, enabled: !item.enabled } : m), i)}>
              {item.enabled ? <Eye/> : <EyeOff/>}
            </button>
            <button className="modifier-name" aria-pressed={selected === i} onClick={() => setActive(i)}>{name}</button>
            <button title={'Move ' + name + ' up'} disabled={!i} onClick={() => move(i,-1)}><ChevronUp/></button>
            <button title={'Move ' + name + ' down'} disabled={i === items.length-1} onClick={() => move(i,1)}><ChevronDown/></button>
            <button title={'Remove ' + name} onClick={() => update(items.filter((_,j) => i !== j), i)}><X/></button>
          </div>;
        })}
      </div>}
      {current && <>
        <Settings key={selected + current.kind} item={current} node={node} nodes={nodes}
          change={(value, group) => update(items.map((m,i) => i === selected ? value : m), selected, group)}/>
        <p>{node.modifiers!.control.vertices.length.toLocaleString()} control vertices · {node.mesh!.vertices.length.toLocaleString()} result vertices</p>
        <div className="actions">
          {items.length > 1 && <button disabled={!items[0].enabled}
            onClick={() => update(items.slice(1), 0, undefined, 1)}>Apply first</button>}
          <button title="Keep the visible result as the new control mesh and clear all modifiers"
            onClick={() => patch({ modifiers: undefined })}><Check/>Apply stack</button>
        </div>
      </>}
    </div>
  </details>;
}
