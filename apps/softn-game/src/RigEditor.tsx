import { useState } from 'react';
import { Bone, Brush, Plus, Redo2, Trash2, Undo2 } from 'lucide-react';
import { autoWeights, bindRig, createRig, primitiveMesh, removeBone, rigBounds, setWeight,
  type GameNode, type Primitive, type Rig, type RigBone, type Vec3 } from '@softn/game';
import { NumberField, Slider, Vector } from './Fields';
import { StudioDialog } from './StudioDialog';
import { useDialogUndo } from './undoKeys';
import { RigView } from './RigView';

interface Props {
  node: GameNode;
  apply: (node: GameNode) => boolean;
  cancel: () => void;
}

export function RigEditor({ node, apply, cancel }: Props) {
  const [history, setHistory] = useState(() => ({
    back: [] as Rig[], next: [] as Rig[],
    current: node.rig ?? createRig(node.mesh ?? primitiveMesh(node.kind as Primitive), 2),
  }));
  const { back, next, current: rig } = history;
  const [index, select] = useState(0);
  const bone = Math.min(index, rig.bones.length - 1);
  const joint = rig.bones[bone];
  const [end, setEnd] = useState<'head'|'tail'>('tail');
  const [paint, setPaint] = useState(false);
  const [automatic, setAuto] = useState(!node.rig);
  const [value, setValue] = useState(1);
  const [radius, setRadius] = useState(.12);
  const [vertex, setVertex] = useState(0);
  const [error, report] = useState('');

  function change(current: Rig) {
    setHistory({ current, back: [...back.slice(-29), rig], next: [] });
    report('');
  }
  function undo() {
    if (back.length) setHistory({ current: back[back.length-1], back: back.slice(0,-1), next: [rig, ...next] });
  }
  function redo() {
    if (next.length) setHistory({ current: next[0], back: [...back,rig], next: next.slice(1) });
  }
  useDialogUndo(rig, undo, redo);
  function edit(bones: RigBone[]) {
    change({ ...rig, bones, nextId: bones.length > rig.bones.length ? rig.nextId + 1 : rig.nextId,
      weights: automatic ? autoWeights(rig.mesh, bones) : rig.weights });
  }
  function update(patch: Partial<RigBone>) {
    edit(rig.bones.map((b, i) => {
      if (i === bone) return { ...b, ...patch };
      if (patch.tail && b.parent === bone && b.head.every((v,k) => v === joint.tail[k])) return { ...b, head: patch.tail };
      return b;
    }));
  }
  function add() {
    const length = rigBounds(rig.mesh).span * .3;
    const head = joint.tail;
    const tail: Vec3 = [head[0], head[1] + length, head[2]];
    edit([...rig.bones, { head, tail, parent: bone, name: 'Bone_' + rig.nextId, id: rig.nextId }]);
    select(rig.bones.length);
    setEnd('tail');
  }
  function bind() {
    try { if (apply(bindRig(node, rig))) cancel(); else report('Cannot bind this mesh. Check the project size limits.'); }
    catch (e) { report(String(e)); }
  }
  function depth(i: number) {
    let n = 0;
    while (i >= 0) { n++; i = rig.bones[i].parent; }
    return Math.min(n, 8);
  }
  return <StudioDialog title={'Rig · ' + node.name} cancel={cancel} actions={<>
    <button className="icon" title="Undo rig change" disabled={!back.length} onClick={undo}><Undo2/></button>
    <button className="icon" title="Redo rig change" disabled={!next.length} onClick={redo}><Redo2/></button>
    <button className="play" onClick={bind}>Bind skin</button>
  </>}>
    <div className="dialog-body">
      <RigView rig={rig} bone={bone} end={end} paint={paint} radius={radius} value={value}
        change={change} select={(i, part) => { select(i); setEnd(part); }} move={v => update({ [end]: v })}/>
      <aside>
        <div className="fields">
          <div className="actions">
            <button aria-pressed={!paint} onClick={() => setPaint(false)}><Bone/>Bones</button>
            <button aria-pressed={paint} onClick={() => { setPaint(true); setAuto(false); }}><Brush/>Weights</button>
          </div>
          <h3>Armature · {rig.bones.length} / 128</h3>
          <div className="bone-list">
            {rig.bones.map((b,i) => <button key={b.id} style={{ paddingLeft: depth(i)*11 }}
              aria-pressed={bone === i} onClick={() => select(i)}><Bone/>{b.name || 'Unnamed'}</button>)}
          </div>
          {!paint ? <>
            <div className="actions">
              <button onClick={add} disabled={rig.bones.length >= 128}><Plus/>Add bone</button>
              <button disabled={rig.bones.length === 1} onClick={() => {
                change(removeBone(rig, bone)); select(Math.max(0,joint.parent));
              }}><Trash2/>Remove</button>
            </div>
            <label className="field"><span>Name</span><input type="text" aria-label="Bone name" maxLength={64}
              value={joint.name} onChange={e => update({ name: e.target.value })}/></label>
            <label className="field"><span>Parent</span>
              <select aria-label="Parent bone" value={joint.parent} onChange={e => update({ parent: Number(e.target.value) })}>
                <option value={-1}>None</option>
                {rig.bones.slice(0,bone).map((b,i) => <option key={b.id} value={i}>{b.name}</option>)}
              </select>
            </label>
            <div className="actions">
              <button aria-pressed={end === 'head'} onClick={() => setEnd('head')}>Move head</button>
              <button aria-pressed={end === 'tail'} onClick={() => setEnd('tail')}>Move tail</button>
            </div>
            <Vector title="Head" value={joint.head} step={.05} onChange={head => update({ head })}/>
            <Vector title="Tail" value={joint.tail} step={.05} onChange={tail => update({ tail })}/>
            <label><input type="checkbox" checked={automatic} onChange={e => {
              setAuto(e.target.checked);
              if (e.target.checked) change({ ...rig, weights: autoWeights(rig.mesh, rig.bones) });
            }}/> Recalculate weights on edits</label>
            <p>Place each head at its rotation pivot. New bones inherit the selected bone’s motion. Bind to start posing in Timeline.</p>
          </> : <>
            <div className="rig-legend"/>
            <p>Blue vertices have no influence from this bone. Orange vertices follow it completely. Painting adjusts the other weights to keep the total at one.</p>
            <Slider label="Weight" value={value} change={setValue}/>
            <Slider label="Radius" value={radius} min={.01} max={.6} change={setRadius}/>
            <div className="field"><span>Vertex</span>
              <NumberField label="Vertex index" min={1} max={rig.weights.length} step={1} value={vertex+1}
                onChange={i => setVertex(Math.round(i)-1)}/> of {rig.weights.length}
            </div>
            <Slider label="Influence" value={rig.weights[vertex].find(p => p[0] === bone)?.[1] ?? 0}
              change={weight => change({ ...rig, weights: rig.weights.map((row,i) => i === vertex
                ? setWeight(row, bone, weight, bone === 0 && rig.bones.length > 1 ? 1 : 0) : row) })}/>
            <div className="actions"><button onClick={() => change({ ...rig, weights: autoWeights(rig.mesh, rig.bones) })}>Auto weights</button></div>
            <p>Manual weights are preserved as you move bones. Use Auto weights to recalculate them from the current skeleton.</p>
          </>}
          {node.shader && <p>Binding uses the base material in place of this mesh’s shader.</p>}
          {error && <p className="issue" aria-live="polite">{error}</p>}
        </div>
      </aside>
    </div>
  </StudioDialog>;
}
