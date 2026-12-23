import { useRef } from 'react';
import { defaultReflectionPlanes, maxReflectionPlanes, panoramas, type GameEnvironment, type GameProject } from '@softn/game';
import { Upload } from 'lucide-react';
import { readPanorama } from './hdr';
import { Slider } from './Fields';
import { SunFields } from './LightingFields';
import { SkyFields } from './SkyFields';
import { keepEdgesSmooth } from './edges';

export function EnvironmentFields({project,change,fail}:{
  project:GameProject;
  change:(fields:Partial<GameProject>,group?:string)=>boolean;
  fail:(reason:string)=>void;
}) {
  const input=useRef<HTMLInputElement>(null);
  const env=project.environment;
  const set=(fields:Partial<GameEnvironment>,group?:string)=>change({environment:{
    intensity:1,rotation:0,background:true,preset:'alpine',...env,...fields,
  }},group);
  const load=async (file:File) => {
    try {
      if(file.size>32*1024*1024) throw new Error('Choose an HDR file under 32 MB.');
      const rgbe=readPanorama(await file.arrayBuffer());
      if (input.current) set({preset:'custom',rgbe});
    } catch(e) { fail((e as Error).message); }
  };
  return <>
    <SkyFields project={project} change={change}/>
    <SunFields project={project} change={change}/>
    <label className="field"><span>Play renderer</span><select value={project.renderer ?? 'auto'}
      onChange={e=>change({renderer:e.target.value==='webgl2'?'webgl2':undefined})}>
      <option value="auto">WebGPU preferred</option>
      <option value="webgl2">WebGL 2</option>
    </select></label>
    <p>Play and export try WebGPU first. F3 shows the active renderer and any reason for using WebGL 2.</p>
    <label className="field"><span>Play resolution</span><select value={project.renderScale ?? ''}
      onChange={e=>change({renderScale:e.target.value ? Number(e.target.value) : undefined})}>
      <option value="">Automatic</option>
      <option value="1">Full</option><option value="0.75">75%</option><option value="0.5">50%</option>
    </select></label>
    <label className="field"><span>Play effects</span><select value={project.playQuality ?? ''}
      onChange={e=>change({playQuality:e.target.value as GameProject['playQuality'] || undefined})}>
      <option value="">Automatic</option><option value="full">Full</option><option value="performance">Performance</option>
    </select></label>
    <p>Automatic and Performance skip back faces of closed primitives. Automatic reduces shadow and effect
      sampling below full resolution. Choose Full to see both sides. Press F3 to check frame time.</p>
    <label className="field"><span>Adaptive frame budget</span><input type="checkbox" checked={project.adaptiveBudget!==false}
      onChange={e=>change({adaptiveBudget:e.target.checked})}/></label>
    <p>Prioritise nearby scenery when frames slow down. Background work can wait. Physics keeps its selected tick rate.</p>
    <label className="field"><span>GPU instancing</span><input type="checkbox" checked={project.instancing!==false}
      onChange={e=>change({instancing:e.target.checked})}/></label>
    <p>Draw matching shapes together in Play. You can still move, recolour or hide each object separately.</p>
    <label className="field"><span>GPU visibility culling</span><input type="checkbox" checked={project.gpuCulling!==false}
      onChange={e=>change({gpuCulling:e.target.checked})}/></label>
    <p>Let WebGPU check groups of four or more instances. Enable Occlusion culling to skip objects hidden behind walls too.</p>
    <label className="field"><span>Automatic LOD</span><input type="checkbox" checked={project.autoLOD ?? !!project.streaming}
      onChange={e=>change({autoLOD:e.target.checked})}/></label>
    {(project.autoLOD ?? !!project.streaming) && <>
      <Slider label="Detail bias" min={.25} max={4} step={.05} value={project.lodBias ?? 1} change={lodBias=>change({lodBias},'lodBias')}/>
      <p>Higher values keep more triangles at a distance. Use Keep full detail under Gameplay for individual objects.</p>
    </>}
    <label className="field"><span>Occlusion culling</span><input type="checkbox" checked={project.occlusionCulling ?? !!project.streaming}
      onChange={e=>change({occlusionCulling:e.target.checked})}/></label>
    <p>Skip objects hidden behind opaque boxes during Play. Mirrors and shadows may require extra geometry.</p>
    <label className="field"><span>World streaming</span><input type="checkbox" checked={!!project.streaming}
      onChange={e=>change({streaming:e.target.checked ? {cellSize:24,radius:2} : undefined})}/></label>
    {project.streaming && <>
      <label className="field"><span>Stream around</span><select value={project.streaming.focus ?? 'camera'}
        onChange={e=>change({streaming:{...project.streaming!,focus:e.target.value as 'player'|'camera'}})}>
        <option value="camera">Camera</option><option value="player">Player</option>
      </select></label>
      <Slider label="Cell size" min={4} max={512} step={1} value={project.streaming.cellSize}
        change={cellSize=>change({streaming:{...project.streaming!,cellSize}},'cellSize')}/>
      <Slider label="Cell radius" min={1} max={8} step={1} value={project.streaming.radius}
        change={radius=>change({streaming:{...project.streaming!,radius}},'cellRadius')}/>
      <label className="field"><span>Incremental activation</span><input type="checkbox" checked={project.streaming.incremental!==false}
        onChange={e=>change({streaming:{...project.streaming!,incremental:e.target.checked}})}/></label>
      <p>Start playing as nearby scenery appears. Turn this off to wait for the entire starting area.</p>
      <label className="field"><span>Incremental unloading</span><input type="checkbox" checked={project.streaming.incrementalUnload!==false}
        onChange={e=>change({streaming:{...project.streaming!,incrementalUnload:e.target.checked}})}/></label>
      <p>Remove distant scenery immediately and free its buffers over several frames.</p>
      <label className="field"><span>Predictive cache</span><input type="checkbox" checked={project.streaming.cache!==false}
        onChange={e=>change({streaming:{...project.streaming!,cache:e.target.checked}})}/></label>
      <p>Prepare nearby models and keep recent scenery ready for return trips. Press F3 in Play to see cache hits.</p>
      <p>Under Gameplay, mark large surfaces and scripted objects Always loaded.</p>
    </>}
    <Slider label="Occlusion" max={2} value={project.occlusion ?? 0} change={occlusion=>change(keepEdgesSmooth(project,{occlusion}),'occlusion')}/>
    <Slider label="Reflection planes" max={maxReflectionPlanes} step={1} value={project.reflectionPlanes ?? defaultReflectionPlanes}
      change={reflectionPlanes=>change({reflectionPlanes},'reflectionPlanes')}/>
    <label className="field"><span>HDR sky</span><select aria-label="HDR sky" value={env?.preset ?? ''} onChange={e=>{
      const preset=e.target.value as GameEnvironment['preset'];
      if(!preset) change({environment:undefined});
      else if(preset!=='custom') set({preset,rgbe:undefined,...(preset==='sky' && {sky:env?.sky ?? {style:'clouds',zenith:'#2a62b4',horizon:'#c6daeb',cover:.4,drift:.6}})});
    }}>
      <option value="">Off</option>
      {panoramas.map(p=>p==='custom' && env?.preset!==p ? null :
        <option key={p} value={p}>{p==='sky' ? 'From the drawn sky' : p[0].toUpperCase()+p.slice(1)}</option>)}
    </select></label>
    {env && <>
      <Slider label="Sky light" max={5} value={env.intensity} change={intensity=>set({intensity},'skyLight')}/>
      <Slider label="Sky rotation" min={-360} max={360} step={1} value={env.rotation} change={rotation=>set({rotation},'skyRotation')}/>
      {env.sky && env.preset!=='sky' && <p>The drawn sky covers this picture, which still lights the scene and shows in reflections.</p>}
      <label className="field"><span>Show sky</span><input type="checkbox" checked={env.background}
        onChange={e=>set({background:e.target.checked})}/></label>
    </>}
    <input hidden type="file" ref={input} accept=".hdr" aria-label="Radiance HDR" onChange={e=>{
      const file=e.target.files?.[0];e.target.value='';if(file) void load(file);
    }}/>
    <div className="actions"><button onClick={()=>input.current?.click()}><Upload/>Import HDR sky</button></div>
  </>;
}
