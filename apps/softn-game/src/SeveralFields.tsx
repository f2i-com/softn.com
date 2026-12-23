import { useState } from 'react';
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical,
  Blend, Combine, Merge, Scissors, AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter, ArrowDownToLine, Box, Folder, FolderMinus, Layers } from 'lucide-react';
import { canCombine, combineNodes, maxGroupName, roles, type BodySettings, type GameNode, type GameProject, type Role } from '@softn/game';
import type { Edge } from './arrange';
import { ColorField } from './Fields';
import { bodyOfType, chassisOf } from './PhysicsFields';
import { soundOf } from './SoundFields';

const rows = [
  ['X', [['start', AlignStartVertical, 'Align left sides'], ['middle', AlignCenterVertical, 'Align middles from left to right'], ['end', AlignEndVertical, 'Align right sides']],
    AlignHorizontalDistributeCenter, 'Space evenly from left to right'],
  ['Y', [['start', AlignEndHorizontal, 'Align bottoms'], ['middle', AlignCenterHorizontal, 'Align middles in height'], ['end', AlignStartHorizontal, 'Align tops']],
    AlignVerticalDistributeCenter, 'Space evenly in height'],
  ['Z', [['start', AlignStartVertical, 'Align far sides'], ['middle', AlignCenterVertical, 'Align middles from far to near'], ['end', AlignEndVertical, 'Align near sides']],
    AlignHorizontalDistributeCenter, 'Space evenly from far to near'],
] as const;

/** What they all have, or undefined where they differ. */
function same<T>(nodes: GameNode[], read: (node: GameNode) => T) {
  const first = read(nodes[0]);
  return nodes.every(n => read(n) === first) ? first : undefined;
}
// No clip, role or body has this name.
const differs = '?';

function Choice({ label, value, options, change }: {
  label: string; value?: string; options: (readonly [value: string, name: string])[]; change: (value: string) => void;
}) {
  return <label className="field"><span>{label}</span>
    <select value={value ?? differs} onChange={e => change(e.target.value)}>
      {value === undefined && <option value={differs} disabled>Mixed</option>}
      {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select></label>;
}

/** The settings of one object, for all of them at once. */
function SharedFields({ nodes, project, patch }: { nodes: GameNode[]; project: GameProject; patch: Patch }) {
  const all = <T,>(list: GameNode[], fields: (node: GameNode) => T) => new Map(list.map(n => [n.id, fields(n)]));
  // The same rules as for one object: these keep the role, colour or body they have.
  // The player keeps its role too, for the list cannot give it back.
  const roled = nodes.filter(n => n.role !== 'player' && !n.terrain && !n.softBody && !n.interaction);
  const coloured = nodes.filter(n => !n.model && !n.shader?.graph);
  const solid = nodes.filter(n => !n.terrain && !n.softBody && !chassisOf(n, project));
  const clips = Object.keys(project.sounds ?? {}), clip = same(nodes, n => n.sound?.clip ?? '');
  const missing = clip && !clips.includes(clip);
  const role = roled.length > 0 && same(roled, n => n.role);
  const body = solid.length > 0 && same(solid, n => !n.body ? '' : n.role === 'player' ? 'dynamic' : n.body.type);
  const kept = [roled, coloured, solid].some(list => list.length > 0 && list.length < nodes.length);
  return <>
    {role !== false && <Choice label="Role" value={role} options={roles.filter(r => r !== 'player').map(r => [r, r[0].toUpperCase() + r.slice(1)])}
      change={next => patch(all(roled, () => ({ role: next as Role })))}/>}
    {coloured.length > 0 && <ColorField color={same(coloured, n => n.color)} change={color => patch(all(coloured, () => ({ color })), 'color')}/>}
    {(clips.length > 0 || nodes.some(n => n.sound)) && <Choice label="Sound" value={clip}
      options={[['', 'None'], ...(missing ? [[clip, 'Missing · ' + clip] as const] : []), ...clips.map(name => [name, name] as const)]}
      change={next => patch(all(nodes, n => ({ sound: soundOf(n, next) })))}/>}
    {body !== false && <Choice label="Body" value={body} options={[['', 'None'], ['static', 'Static'], ['kinematic', 'Kinematic'], ['dynamic', 'Dynamic']]}
      change={next => patch(all(next === 'static' || next === 'kinematic' ? solid.filter(n => n.role !== 'player') : solid,
        n => ({ body: bodyOfType(n.body, next as BodySettings['type'] || undefined) })))}/>}
    {kept && <p>Objects that cannot take a setting keep what they have.</p>}
  </>;
}

type Patch = (changes: ReadonlyMap<string, Partial<GameNode>>, group?: string) => unknown;

/** The inspector while several objects are selected. */
export function SeveralFields({ nodes, project, patch, align, distribute, drop, group, ungroup, rename, prefab, combine, fail }: {
  combine: (fields: Partial<GameNode>) => void;
  fail: (reason: string) => void;
  nodes: GameNode[];
  project: GameProject;
  patch: Patch;
  align: (axis: 0 | 1 | 2, edge: Edge) => void;
  distribute: (axis: 0 | 1 | 2) => void;
  drop: () => void;
  group: () => void;
  ungroup: () => void;
  rename: (name: string) => void;
  prefab: () => void;
}) {
  const [empty, setEmpty] = useState(false);
  const name = nodes[0].group;
  const together = name !== undefined && nodes.every(n => n.group === name);
  return <div className="scroll">
    <div className="object-name"><Layers size={16}/><strong role="status">{nodes.length} objects selected</strong></div>
    <div className="fields several">
      <SharedFields nodes={nodes} project={project} patch={patch}/>
      {rows.map(([axis, edges, Spread, spread], i) => <div className="field" key={axis}>
        <span>Align {axis}</span>
        <div className="tools">
          {edges.map(([edge, Icon, title]) =>
            <button key={edge} className="icon" title={title} onClick={() => align(i as 0 | 1 | 2, edge)}><Icon/></button>)}
          <button className="icon" title={spread} disabled={nodes.length < 3} onClick={() => distribute(i as 0 | 1 | 2)}><Spread/></button>
        </div>
      </div>)}
      <div className="actions"><button title="Drop to surface (End)" onClick={drop}><ArrowDownToLine/>Drop to surface</button></div>
      {nodes.every(canCombine) && <>
        <div className="actions combine">{([['union', Combine, 'Unite', 'One solid from all of them'],['subtract', Scissors, 'Cut', 'Cut the others out of the first one'],
          ['intersect', Blend, 'Common', 'Keep only what they share'], ['join', Merge, 'Join', 'One mesh, with every face kept']] as const).map(([operation, Icon, name, title]) =>
          <button key={operation} title={title} onClick={() => { try { combine(combineNodes(nodes, operation)); } catch (error) { fail((error as Error).message); } }}><Icon/>{name}</button>)}</div>
        <p>{nodes[0].name} keeps its name, place and material. The others become part of it, or cut it.</p>
      </>}
      {together && <label className="field"><span>Group</span><input type="text" aria-label="Group name" maxLength={maxGroupName}
        value={empty ? '' : name} onBlur={() => setEmpty(false)}
        onChange={e => { setEmpty(!e.target.value.trim()); if (e.target.value.trim()) rename(e.target.value); }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/></label>}
      <div className="actions">
        {!together && <button title="Group (Ctrl+G)" onClick={group}><Folder/>Group</button>}
        {nodes.some(n => n.group !== undefined) && <button title="Ungroup (Ctrl+Shift+G)" onClick={ungroup}><FolderMinus/>Ungroup</button>}
        <button onClick={prefab}><Box/>Make prefab</button>
      </div>
      <p>The last object you select leads. The Move, Rotate and Scale tools change all of them together.</p>
    </div>
  </div>;
}
