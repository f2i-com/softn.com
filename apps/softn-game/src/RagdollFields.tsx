import { useEffect, useRef, useState } from 'react';
import { Bone, ChevronDown } from 'lucide-react';
import { createSkinnedRagdoll, maxNodes, readRagdollSkin, refitSkinnedRagdoll,
  type GameNode, type GameProject, type RagdollBinding, type RagdollFitOptions } from '@softn/game';
import { NumberField, Slider } from './Fields';

interface Props {
  node: GameNode;
  project: GameProject;
  patch: (fields: Partial<GameNode>, group?: string) => void;
  change: (data: Partial<GameProject>, group?: string) => void;
}

export function RagdollFields({ node, project, patch, change }: Props) {
  const [selected, select] = useState(0);
  const [picked, pick] = useState<Set<number>>();
  const [error, report] = useState('');
  const [message, status] = useState('');
  const [busy, loading] = useState(false);
  const revision = useRef({ current:true });
  useEffect(() => {
    const scope = { current:true };
    revision.current = scope;
    loading(false);
    return () => { scope.current = false; };
  },[project]);
  const rig = node.model!;
  const binding = node.ragdoll;
  const [options, configure] = useState<RagdollFitOptions>({
    size:binding?.fit?.size ?? 1, source:binding?.fit?.source ?? 'skin',
    joints:binding?.fit?.joints ?? 'anatomical', preserveEdits:true,
  });
  const mass = binding?.links.reduce((sum,link) =>
    sum + (project.nodes.find(n => n.id === link.body)?.body?.mass ?? 1),0);
  const bone = rig.bones[selected] === undefined ? 0 : selected;
  const current = binding?.links.find(link => link.bone === bone);
  const linked = new Set(project.nodes.flatMap(n => n.ragdoll?.links.map(l => l.body) ?? []));
  const available = project.nodes.filter(n => n !== node && n.body?.type === 'dynamic' && n.role !== 'player' &&
    !n.body.sensor && !n.body.vehicle && !n.ragdoll && (n.id === current?.body || !linked.has(n.id)));
  const edit = (fields: Partial<RagdollBinding>, group?: string) =>
    patch({ ragdoll: { weight:1, hideBodies:true, links:[], ...binding, ...fields } },group);

  function assign(id: string) {
    const links = [...(binding?.links ?? [])];
    const index = links.findIndex(l => l.bone === bone);
    if (index < 0 && id) links.push({ bone, body:id });
    else if (id) links[index] = { ...links[index], body:id };
    else if (index >= 0) links.splice(index,1);
    const fit = binding?.fit && { ...binding.fit,history:binding.fit.history.filter(h => h.bone !== bone) };
    if (links.length) edit({ links,fit });
    else patch({ ragdoll:undefined });
    report('');
  }

  async function generate() {
    const token = revision.current;
    report('');
    status('');
    loading(true);
    try {
      const skin = !node.rig && options.source === 'skin' ? await readRagdollSkin(node) : undefined;
      // An imported glTF may finish loading after another scene edit.
      if (!token.current) return;
      let n = 1;
      while (project.nodes.some(item => item.id.startsWith('skin' + n + '-'))) n++;
      const result = binding ? refitSkinnedRagdoll(node,project.nodes,{ ...options,skin }) :
        createSkinnedRagdoll(node,'skin' + n,picked ? [...picked] : undefined,{ ...options,skin });
      const { bodies,ragdoll,report:summary } = result;
      const remaining = maxNodes - project.nodes.length;
      if (!binding && bodies.length > remaining) throw new Error('Room for ' + remaining + ' more bodies. Choose fewer bones.');
      const drivers = new Map(bodies.map(body => [body.id,body]));
      const nodes = project.nodes.map(item => item.id === node.id ? { ...item,ragdoll } : drivers.get(item.id) ?? item);
      change({ nodes:binding ? nodes : [...nodes,...bodies], physics:{ ...project.physics,
        jointIterations: Math.max(9,project.physics?.jointIterations ?? 3) } });
      if (!binding) select(ragdoll.links[0].bone);
      configure({ ...options,preserveEdits:true });
      status([summary.weighted + ' fit to skin',summary.fallback + ' from bone length',
        summary.preserved.length ? 'kept edits on ' + summary.preserved.length : '',
        summary.skipped.length ? summary.skipped.length + ' skipped' : '',
        Number(summary.totalMass.toFixed(3)) + ' kg'].filter(Boolean).join(' · '));
    } catch (e) {
      if (token.current) report(e instanceof Error ? e.message : 'Check the bone selection.');
    } finally { if (token.current) loading(false); }
  }

  const controls = <>
    <label className="field"><span>Fit to</span>
      <select aria-label="Ragdoll fit source" value={options.source} onChange={e =>
        configure({ ...options,source:e.target.value === 'skin' ? 'skin' : 'bones' })}>
        <option value="skin">Skin weights</option><option value="bones">Bone length</option>
      </select>
    </label>
    <label className="field"><span>Joints</span>
      <select aria-label="Ragdoll joints" value={options.joints} onChange={e =>
        configure({ ...options,joints:e.target.value === 'cone' ? 'cone' : 'anatomical' })}>
        <option value="anatomical">Anatomical</option><option value="cone">Cone only</option>
      </select>
    </label>
    <p>{options.joints === 'anatomical' ?
      'Recognized elbows and knees bend on hinges. Other bones use cone joints.' :
      'Use cone joints for tails, tentacles and unusual skeletons.'}</p>
    <Slider label="Collider size" min={.5} max={1.5} value={options.size ?? 1}
      change={size => configure({ ...options,size })}/>
    <label className="field"><input type="checkbox" checked={options.totalMass !== undefined} onChange={e =>
      configure({ ...options,totalMass:e.target.checked ? Math.min(10000,mass ?? 70) : undefined })}/>Set total mass</label>
    {options.totalMass !== undefined && <div className="field"><span>Mass</span>
      <NumberField label="Ragdoll total mass" min={.01} max={10000} step={.1} value={options.totalMass}
        onChange={totalMass => configure({ ...options,totalMass })}/>kg
    </div>}
    {binding && <>
      <label className="field"><input type="checkbox" checked={options.preserveEdits} onChange={e =>
        configure({ ...options,preserveEdits:e.target.checked })}/>Keep manual tuning</label>
      {options.preserveEdits ? <p>Manual sizes, masses, damping and joint edits stay in place. Untracked bodies are treated as manual.</p> :
        <p>Refitting will replace primitive sizes, masses, damping and joint limits. Compound shapes are retained.</p>}
    </>}
    <button disabled={busy || (!binding && picked?.size === 0)} onClick={generate}>
      {busy ? 'Fitting…' : binding ? 'Refit ragdoll bodies' : 'Generate ragdoll bodies'}
    </button>
  </>;

  return <details>
    <summary><Bone/>Skinned ragdoll{binding && ' · ' + binding.links.length}<ChevronDown/></summary>
    <div className="fields" style={{ paddingInline:0 }}>
      {!binding ? <>
        <p>Fit boxes, spheres and capsules to the weighted skin. Sparse bones use a capsule along the segment.</p>
        <details>
          <summary>Choose bones · {picked?.size ?? rig.bones.length}<ChevronDown/></summary>
          <div className="fields" style={{ paddingInline:0 }}>
            <div className="field">
              <button onClick={() => pick(undefined)}>All</button>
              <button onClick={() => pick(new Set())}>None</button>
            </div>
            <div style={{ maxHeight:190, overflowY:'auto' }}>
              {rig.bones.map((name,i) => <label key={i} className="field">
                <input type="checkbox" checked={!picked || picked.has(i)}
                  onChange={e => {
                    const set = new Set(picked ?? rig.bones.map((_,k) => k));
                    if (e.target.checked) set.add(i);
                    else set.delete(i);
                    pick(set);
                  }}/>
                {name || 'Bone ' + (i + 1)}
              </label>)}
            </div>
          </div>
        </details>
        {controls}
        <p>Or link a bone to an existing dynamic body below.</p>
      </> : <>
        <Slider label="Physics weight" value={binding.weight ?? 1}
          change={weight => edit({ weight },'skinWeight')}/>
        <Slider label="Inherit velocity" value={binding.inheritVelocity ?? 0}
          change={inheritVelocity => edit({ inheritVelocity },'inheritVelocity')}/>
        <label className="field"><input type="checkbox" checked={binding.hideBodies === false}
          onChange={e => edit({ hideBodies:!e.target.checked })}/>Show physics bodies</label>
        <p>Zero starts animated. Call game.activateRagdoll(&apos;{node.id}&apos;) to release the skin.
          Set the weight to one for simulation at startup.</p>
        <p>Release carries over a fraction of the last animated movement and spin. Combined mass {Number(mass?.toFixed(3))} kg.</p>
        <details>
          <summary>Auto-fit bodies<ChevronDown/></summary>
          <div className="fields" style={{ paddingInline:0 }}>{controls}</div>
        </details>
        {(node.animation?.clip ?? -1) >= 0 && !rig.clips[node.animation!.clip]?.channels &&
          <p>This clip has no sampled bone tracks. Use authored keys or motion tracks to hand off from an animated pose.</p>}
      </>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <label className="field"><span>Bone</span>
        <select aria-label="Ragdoll bone" value={bone} onChange={e => select(Number(e.target.value))}>
          {rig.bones.map((name,i) =>
            <option key={i} value={i}>{binding?.links.some(l => l.bone === i) ? '● ' : ''}{name || 'Bone ' + (i + 1)}</option>)}
        </select>
      </label>
      <label className="field"><span>Driver</span>
        <select aria-label="Ragdoll driver" value={current?.body ?? ''} onChange={e => assign(e.target.value)}>
          <option value="">Animation only</option>
          {available.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      </label>
      {binding && current && <Slider label="Bone weight" value={current.weight ?? 1}
        change={weight => edit({ links:binding.links.map(l => l === current ? { ...l, weight } : l) },'skinBone' + bone)}/>}
      {binding && <>
        <p>Play to see the skin follow its drivers. Edit mass, collision shapes and joint limits on the individual bodies.</p>
        <button onClick={() => patch({ ragdoll:undefined })}>Unlink all and keep bodies</button>
      </>}
    </div>
  </details>;
}
