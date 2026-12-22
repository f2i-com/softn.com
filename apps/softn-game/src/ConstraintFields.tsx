import { useMemo, useState } from 'react';
import { Matrix4, Object3D, Vector3 } from 'three';
import { ArrowDown, ArrowUp, ChevronDown, Crosshair, Diamond, Eye, EyeOff, Move, Plus, Trash2 } from 'lucide-react';
import { applyTransform, constraintInfluence, constraintTypes, createAnimation, ikChain, makeNode, solvePose,
  type ConstraintType, type GameNode, type GameProject, type IKJoint, type ModelAsset, type PoseConstraint,
  type PoseSpace, type PoseTarget, type Vec3 } from '@softn/game';
import { labelled, NumberField, Slider, Vector } from './Fields';
import { useAnimationCursor } from './Timeline';

const names: Record<ConstraintType,string> = {
  ik: 'Inverse kinematics', track: 'Damped track', lockedTrack: 'Locked track',
  copyLocation: 'Copy location', copyRotation: 'Copy rotation',
  copyScale: 'Copy scale', copyTransforms: 'Copy transforms', limitLocation: 'Limit location',
  limitRotation: 'Limit rotation', limitScale: 'Limit scale',
};

interface Props {
  node: GameNode;
  project: GameProject;
  bone: number;
  selectBone: (i: number) => void;
  patch: (fields: Partial<GameNode>, group?: string) => boolean;
  change: (fields: Partial<GameProject>) => boolean;
  moveTarget: (id: string) => void;
}

function frame(node: GameNode) {
  const obj = new Object3D();
  applyTransform(obj,node);
  obj.updateMatrix();
  return obj;
}

function IKControls({ rule, model, update }: {
  rule: PoseConstraint; model: ModelAsset;
  update: (settings: Partial<PoseConstraint>, group?: string) => void;
}) {
  const chain = ikChain(model.joints!,rule.bone,rule.chain);
  const [selected,select] = useState(rule.bone);
  const bone = chain.includes(selected) ? selected : rule.bone;
  const controls = rule.ikJoints ?? [];
  const joint = controls.find(j => j.bone === bone) ?? { bone };
  function edit(patch: Partial<IKJoint>, group?: string) {
    const rest = controls.filter(j => j.bone !== bone && chain.includes(j.bone));
    update({ ikJoints:[...rest,{ ...joint,...patch }] },group && group + '-' + bone);
  }
  const mask = (field: 'lock'|'limits', name: string) => {
    const bits = joint[field] ?? 0;
    return <div className="field"><span>{name}</span>
      {['X','Y','Z'].map((axis,i) => <button key={axis} aria-label={'IK ' + name + ' ' + axis}
        disabled={field === 'limits' && !!((joint.lock ?? 0) & (1 << i))}
        aria-pressed={!!(bits & (1 << i))}
        onClick={() => edit({ [field]:bits ^ (1<<i) })}>{axis}</button>)}
    </div>;
  };
  function range(field: 'min'|'max', i: number) {
    const value: Vec3 = field === 'min' ? [...(joint.min ?? [-180,-180,-180])] : [...(joint.max ?? [180,180,180])];
    const label = 'IK ' + field + ' ' + 'XYZ'[i];
    return <NumberField label={label} value={value[i]} step={1}
      min={field === 'max' ? (joint.min?.[i] ?? -180) : -180}
      max={field === 'min' ? (joint.max?.[i] ?? 180) : 180}
      onChange={n => { value[i] = n; edit({ [field]:value },label); }}/>;
  }
  return <>
    <div className="field"><span>Max length</span>
      <NumberField label="Max length" min={1} max={10} step={.1} value={rule.maxStretch ?? 1}
        onChange={maxStretch => update({ maxStretch },'reach')}/>
      <small>× per link · 1 rigid</small>
    </div>
    <label className="field"><span>IK joint</span>
      <select aria-label="IK joint" value={bone} onChange={e => select(+e.target.value)}>
        {chain.map(j => <option key={j} value={j}>{model.bones[j]}</option>)}
      </select>
    </label>
    {(rule.maxStretch ?? 1) > 1 && <Slider label="Stretch" value={joint.stretch ?? 1}
      change={stretch => edit({ stretch },'stretch')}/>}
    {mask('lock','Lock')}
    {mask('limits','Limit')}
    {['X','Y','Z'].map((axis,i) => !!(((joint.limits ?? 0) & ~(joint.lock ?? 0)) & (1<<i)) &&
      <div key={axis} className="field"><span>{labelled(axis + ' range °')}</span>{range('min',i)}<small>to</small>{range('max',i)}</div>)}
    {rule.blender && <p>Locks and limits use Blender’s local bone axes.</p>}
  </>;
}

export function ConstraintFields({ node, project, bone, selectBone, patch, change, moveTarget }: Props) {
  const model = node.model!;
  const a = useMemo(() => node.animation ?? createAnimation(model),[model,node.animation]);
  const time = useAnimationCursor(model,a);
  const rules = a.constraints ?? [];
  const [type, pick] = useState<ConstraintType>('ik');
  const [index, select] = useState(0);
  const at = Math.min(index, rules.length-1);
  const c = rules[at];
  const limit = c?.type.startsWith('limit');
  const copy = c?.type.startsWith('copy');
  const save = (constraints: PoseConstraint[], group?: string, pause = false) =>
    patch({ animation: { ...a, time, playing: pause ? false : a.playing, constraints } }, group && 'constraint-' + at + '-' + group);
  const update = (fields: Partial<PoseConstraint>, group?: string) =>
    save(rules.map((r,i) => i === at ? { ...r,...fields } : r),group,!!fields.weights);
  function move(to: number) {
    const next = [...rules];
    next.splice(at,1);
    next.splice(to,0,c);
    if (save(next)) select(to);
  }
  function position(joint: number, tip: boolean) {
    const objects = new Map(project.nodes.map(n => [n.id,frame(n)]));
    const root = objects.get(node.id)!.matrix;
    const result = solvePose(model,a,time,root,objects)!;
    return (tip ? result.tails : result.heads)[joint].applyMatrix4(root.clone().invert()).toArray();
  }
  function add() {
    const rule: PoseConstraint = { bone,type };
    if (type.startsWith('limit')) {
      const range = type === 'limitRotation' ? 45 : 1;
      rule.min = type === 'limitScale' ? [.5,.5,.5] : [-range,-range,-range];
      rule.max = [range,range,range];
    } else {
      rule.target = position(bone,type === 'ik' || type === 'track' || type === 'lockedTrack');
      if (type === 'lockedTrack') {
        const tip = new Vector3(...model.joints![bone].tip).normalize();
        rule.lockAxis = Math.abs(tip.z) < .9 ? [0,0,1] : [0,1,0];
      }
    }
    if (save([...rules,rule])) select(rules.length);
  }
  function makeTarget(key: 'target'|'pole', point: Vec3) {
    let i = 1;
    while (project.nodes.some(n => n.id === 'goal' + i)) i++;
    const target = makeNode('sphere','goal' + i,{ name: (key === 'target' ? 'Goal ' : 'Pole ') + i,
      scale:[.2,.2,.2], color: key === 'pole' ? '#ff9d38' : '#36ded6',
      position:new Vector3(...point).applyMatrix4(frame(node).matrix).toArray() });
    const animation = { ...a,time,constraints:rules.map((r,i) => i === at ? { ...r,[key]:target.id } : r) };
    if (change({ nodes:[...project.nodes.map(n => n === node ? { ...n,animation } : n),target] })) moveTarget(target.id);
  }
  function targetField(key: 'target'|'pole') {
    const label = key === 'pole' ? 'Pole' : 'Target';
    const t = c[key];
    const value = typeof t === 'number' ? 'b'+t : typeof t === 'string' ? 'o'+t :
      Array.isArray(t) ? 'point' : t ? 'saved' : 'none';
    function choose(id: string) {
      let target: PoseTarget | undefined;
      if (id === 'point') {
        if (typeof t === 'object' && !Array.isArray(t)) {
          target = new Vector3().setFromMatrixPosition(new Matrix4().fromArray(t.matrix)).applyMatrix4(frame(node).matrix.invert()).toArray();
        } else if (typeof t === 'string') {
          target = new Vector3(...project.nodes.find(n => n.id === t)!.position).applyMatrix4(frame(node).matrix.invert()).toArray();
        } else target = key === 'pole' ? [0,0,2] : position(c.bone,true);
      } else if (id !== 'none') target = id.startsWith('b') ? Number(id.slice(1)) : id.slice(1);
      update({ [key]:target });
    }
    return <>
      <label className="field"><span>{label}</span>
        <select aria-label={label + ' source'} value={value} onChange={e => choose(e.target.value)}>
          {key === 'pole' && <option value="none">Automatic</option>}
          {value === 'saved' && <option value="saved">Saved transform</option>}
          <option value="point">Rig point</option>
          <optgroup label="Objects">{project.nodes.filter(n => n !== node).map(n =>
            <option key={n.id} value={'o'+n.id}>{n.name}</option>)}</optgroup>
          <optgroup label="Bones">{model.bones.map((name,i) => i !== c.bone &&
            <option key={i} value={'b'+i}>{name}</option>)}</optgroup>
        </select>
      </label>
      {Array.isArray(t) && <>
        <Vector title={label + ' point'} value={t} onChange={v => update({ [key]:v },key)}/>
        <div className="actions"><button onClick={() => makeTarget(key,t)}><Plus/>Create {key} object</button></div>
      </>}
      {typeof t === 'string' && <div className="actions"><button onClick={() => moveTarget(t)}><Move/>Move {key}</button></div>}
      {key === 'target' && typeof t === 'number' && <Slider label="Head to tip" value={c.headTail ?? 0}
        change={headTail => update({ headTail },'headTail')}/>}
    </>;
  }
  const mask = (key: 'axes'|'invert', bits: number) => <div className="field"><span>{key === 'axes' ? 'Axes' : 'Invert'}</span>
    {['X','Y','Z'].map((axis,i) => <button key={axis} aria-pressed={!!(bits & (1<<i))}
      onClick={() => update({ [key]:bits ^ (1<<i) })}>{axis}</button>)}</div>;
  const space = (key: 'space'|'targetSpace', fallback: PoseSpace) =>
    <label className="field"><span>{key === 'space' ? 'Space' : 'Source'}</span>
      <select value={c[key] ?? fallback} onChange={e => update({ [key]:e.target.value })}>
        <option value="local">Local</option><option value="rig">Rig</option><option value="world">World</option>
      </select></label>;
  const weights = c?.weights ?? [];
  const key = weights.find(k => Math.abs(k[0]-time) < .00051);
  const weight = c && constraintInfluence({ ...c,enabled:true,influence:1 },time);
  function keyframe(value?: number) {
    const next = weights.filter(k => k !== key);
    if (value !== undefined) next.push([time,value]);
    update({ weights:next.sort((a,b) => a[0]-b[0]) },'weight-' + time);
  }
  return <details className="constraints" open={!!rules.length}>
    <summary><Crosshair/>Live constraints<ChevronDown size={14}/></summary>
    <div className="fields">
      <label className="field"><span>Add to</span>
        <select aria-label="New constraint bone" value={bone} onChange={e => selectBone(+e.target.value)}>
          {model.bones.map((name,i) => <option key={i} value={i}>{name}</option>)}
        </select>
      </label>
      <div className="actions">
        <select aria-label="Constraint type" value={type} onChange={e => pick(e.target.value as ConstraintType)}>
          {constraintTypes.map(t => <option key={t} value={t}>{names[t]}</option>)}</select>
        <button onClick={add} disabled={rules.length >= 64} aria-label="Add constraint"><Plus/>Add</button>
      </div>
      {c && <>
        <select aria-label="Constraint stack" value={at} onChange={e => {
          select(+e.target.value); selectBone(rules[+e.target.value].bone);
        }}>{rules.map((r,i) => <option key={i} value={i}>{i+1} · {model.bones[r.bone]} · {names[r.type]}</option>)}</select>
        <div className="actions">
          <button aria-pressed={c.enabled !== false} onClick={() => update({ enabled:c.enabled === false })}>
            {c.enabled === false ? <EyeOff/> : <Eye/>}{c.enabled === false ? 'Muted' : 'Active'}</button>
          <button title="Move constraint up" disabled={!at} onClick={() => move(at-1)}><ArrowUp/></button>
          <button title="Move constraint down" disabled={at === rules.length-1} onClick={() => move(at+1)}><ArrowDown/></button>
          <button title="Delete constraint" onClick={() => save(rules.filter((_,i) => i !== at))}><Trash2/></button>
        </div>
        {!limit && targetField('target')}
        {c.type === 'ik' && <>
          <div className="field"><span>Chain</span><NumberField label="Chain length" value={c.chain ?? 2} min={1} max={32} step={1}
            onChange={chain => update({ chain:Math.round(chain) },'chain')}/>
            <span>Iterations</span><NumberField label="IK iterations" value={c.iterations ?? 16} min={1} max={32} step={1}
              onChange={iterations => update({ iterations:Math.round(iterations) },'iterations')}/></div>
          {targetField('pole')}
          {c.pole !== undefined && <Slider label="Pole angle" min={-180} max={180} step={1} value={c.poleAngle ?? 0}
            change={poleAngle => update({ poleAngle },'poleAngle')}/>}
          <IKControls key={at} rule={c} model={model} update={update}/>
        </>}
        {(c.type === 'track' || c.type === 'lockedTrack') && <Vector title="Track axis" value={c.axis ?? model.joints![c.bone].tip}
          onChange={axis => update({axis},'axis')}/>}
        {c.type === 'lockedTrack' && <Vector title="Lock axis" value={c.lockAxis ?? [0,0,1]}
          onChange={lockAxis => update({lockAxis},'lock-axis')}/>}
        {(copy || limit) && <>
          {space('space',limit ? 'local' : 'rig')}
          {copy && space('targetSpace',c.space ?? 'rig')}
          {c.type !== 'copyTransforms' && mask('axes',c.axes ?? 7)}
          {(c.type === 'copyLocation' || c.type === 'copyRotation') && mask('invert',c.invert ?? 0)}
          {copy && c.type !== 'copyTransforms' && <label className="field"><span>Mix</span>
            <select value={c.mix ?? 'replace'} onChange={e => update({mix:e.target.value as PoseConstraint['mix']})}>
              <option value="replace">Replace</option><option value="add">Add</option>
              {c.type === 'copyRotation' && <><option value="before">Before</option><option value="after">After</option></>}
              {c.type === 'copyScale' && <option value="multiply">Multiply</option>}
            </select></label>}
          {c.type === 'copyScale' && <div className="field"><span>Power</span><NumberField label="Power"
            value={c.power ?? 1} min={-100} max={100} onChange={power => update({power},'power')}/></div>}
          {limit && <>
            <Vector title="Minimum" value={c.min ?? [-10000,-10000,-10000]} onChange={min => update({min},'min')}/>
            <Vector title="Maximum" value={c.max ?? [10000,10000,10000]} onChange={max => update({max},'max')}/>
          </>}
          {c.blender && <p>Values use the original Blender axes.</p>}
        </>}
        <Slider label="Influence" value={c.influence ?? 1} change={influence => update({ influence },'influence')}/>
        {!!weights.length && <Slider label="Weight" value={weight} change={keyframe}/>}
        <div className="actions">
          <button aria-pressed={!!key} onClick={() => keyframe(key ? undefined : weight)}>
            <Diamond/>{key ? 'Remove key' : 'Key weight'} · {time.toFixed(2)} s</button>
          {!!weights.length && <button onClick={() => update({ weights:[] })}>Clear keys</button>}
        </div>
      </>}
    </div>
  </details>;
}
