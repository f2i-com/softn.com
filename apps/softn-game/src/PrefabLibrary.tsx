import { useRef, useState } from 'react';
import { Box, Download, Library, Plus, Save, Upload } from 'lucide-react';
import { checkModelBudget, createPrefab, createRagdoll, instantiatePrefab, syncPrefab, unpackPrefab, validatePrefab,
  validateProject, movePrefab, type GameNode, type GamePrefab, type GameProject, type Vec3 } from '@softn/game';
import { StudioDialog } from './StudioDialog';
import { Vector } from './Fields';
import { download } from './projectState';
import './prefabs.css';

export function PrefabLibrary({project,selected,also=[],change,choose,cancel}:{
  project:GameProject; selected?:GameNode; also?:GameNode[]; change:(data:Partial<GameProject>)=>boolean;
  choose:(id:string)=>void; cancel:()=>void;
}) {
  const library=project.prefabs ?? [];
  const link=selected?.prefab;
  const current=library.find(p=>p.id===link?.template);
  const [ids,pick]=useState<string[]>([...new Set([selected,...also].flatMap(n=>n ? [n.id]:[]))]);
  const [name,rename]=useState(selected?.name ?? '');
  const origin=current && link ? project.nodes.find(n=>n.prefab?.instance===link.instance &&
    n.prefab.source===current.nodes[0].id) : selected;
  const [x,y,z]=origin?.position ?? [0,0,0];
  const [position,move]=useState<Vec3>(origin ? [x+2,y,z] : [0,0,0]);
  const [filter,search]=useState('');
  const [error,report]=useState('');
  const file=useRef<HTMLInputElement>(null);
  const run=async(action:()=>void|Promise<void>)=>{
    report('');
    try{ await action(); } catch(e){report((e as Error).message);}
  };
  const save=(data:Partial<GameProject>,id?:string)=>{
    checkModelBudget(validateProject({...project,...data}),project);
    if(!change(data)) return report('Could not update the scene. Check the linked objects.');
    if(id) choose(id);
    cancel();
  };
  function nextId() {
    let i=1;
    while(library.some(p=>p.id==='prefab'+i)) i++;
    return 'prefab'+i;
  }
  function capture(){
    const list=ids.map(id=>project.nodes.find(n=>n.id===id)!);
    if(list.some(n=>n.prefab)) throw new Error('Unpack existing instances before creating another prefab.');
    const p=createPrefab(name.trim(),list,nextId());
    save({prefabs:[...library,p],nodes:project.nodes.map(n=>ids.includes(n.id) ?
      {...n,prefab:{template:p.id,source:n.id,instance:ids[0]}} : n)},ids[0]);
  }
  function place(p:GamePrefab) {
    const copies=instantiatePrefab(project,p,position);
    save({nodes:[...project.nodes,...copies]},copies[0].id);
  }
  function update(action:'apply'|'revert') {
    const {prefabs,nodes}=syncPrefab(project,link!.instance,action);
    save({prefabs,nodes});
  }
  function addRagdoll(){
    let i=0, nodes:GameNode[];
    do { nodes=createRagdoll('dummy'+(++i),position); } while(nodes.some(n=>project.nodes.some(o=>o.id===n.id)));
    save({nodes:[...project.nodes,...nodes],physics:{...project.physics,jointIterations:Math.max(9,project.physics?.jointIterations ?? 0)}},nodes[0].id);
  }
  return <StudioDialog title="Prefabs" cancel={cancel} className="prefabs" actions={<>
    <input hidden ref={file} type="file" aria-label="Prefab JSON" accept=".json" onChange={e=>{
      const input=e.target.files?.[0]; e.target.value='';
      if(input) void run(async()=>{
        if(input.size>32*1024*1024) throw new Error('Choose a prefab under 32 MB.');
        const p=validatePrefab(JSON.parse(await input.text()));
        save({prefabs:[...library,{...p,id:nextId()}]});
      });
    }}/>
    <button onClick={()=>file.current?.click()}><Upload/>Import prefab</button>
  </>}>
    <div className="prefab-panes">
      <section>
        <h3><Box/>Create from scene</h3>
        <input placeholder="Prefab name" aria-label="Prefab name" value={name} maxLength={80} onChange={e=>rename(e.target.value)}/>
        <input placeholder="Find objects" aria-label="Find objects" value={filter} onChange={e=>search(e.target.value)}/>
        <div className="prefab-list">
        {project.nodes.filter(n=>n.name.toLowerCase().includes(filter.toLowerCase())).map(n=>
          <label key={n.id}><input type="checkbox" checked={ids.includes(n.id)}
            onChange={e=>pick(e.target.checked ? [...ids,n.id] : ids.filter(id=>id!==n.id))}/>{n.name}
            {n.id===ids[0] && <small>Origin</small>}</label>)}
        </div>
        <button className="play" disabled={!ids.length || !name.trim()} onClick={()=>run(capture)}><Save/>Create prefab ({ids.length})</button>
        <small>Pick the origin first. Include linked objects. Scripts and Motion tracks stay in the scene.</small>
      </section>
      <section>
        {current && link && <>
          <h3>Editing {current.name}</h3>
          <p>Apply replaces local edits in every copy. Revert restores this copy.</p>
          <div className="actions">
            <button onClick={()=>run(()=>update('apply'))}>Apply to all</button>
            <button onClick={()=>run(()=>update('revert'))}>Revert</button>
            <button onClick={()=>run(()=>save({nodes:unpackPrefab(project.nodes,link.instance)}))}>Unpack</button>
          </div>
        </>}
        <h3><Library/>Project library</h3>
        <Vector title="Place at" value={position} onChange={move}/>
        {link && <button onClick={()=>run(()=>save({nodes:movePrefab(project,link.instance,position)}))}>Move this instance here</button>}
        <div className="prefab-list">
          {library.map(p=><div key={p.id}>
            <button title={'Place '+p.name} onClick={()=>run(()=>place(p))}><Plus/>{p.name} ({p.nodes.length})</button>
            <button className="icon" title={'Export '+p.name} onClick={()=>download(p.name+'.prefab.json',JSON.stringify(p))}><Download/></button>
            {!project.nodes.some(n=>n.prefab?.template===p.id) &&
              <button onClick={()=>run(()=>save({prefabs:library.filter(v=>v!==p)}))}>Remove</button>}
          </div>)}
          <div><button onClick={()=>run(addRagdoll)}><Plus/>Add ragdoll</button><small>Built-in</small></div>
        </div>
        <small>Place copies here or download a prefab to reuse in another project.</small>
      </section>
    </div>
    {error && <div role="alert">{error}</div>}
  </StudioDialog>;
}
