import { useEffect, useState } from 'react';
import { createGameCamera, frameCamera, lensScale, toneCurves, type GameLens, type GameProject } from '@softn/game';
import { Vector3 } from 'three';
import { edgeChoice, keepEdgesSmooth } from './edges';
import { ColorField, NumberField, Slider } from './Fields';

/** What supersampling comes to when the game fills this window. */
function useSupersampling() {
  const measure = () => {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    return lensScale(window.innerWidth * density, window.innerHeight * density, { supersample: true }, false);
  };
  const [scale, set] = useState(measure);
  useEffect(() => {
    const update = () => set(measure());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return Math.round(scale * 100);
}

export function LensFields({project,change}:{
  project:GameProject;
  change:(fields:Partial<GameProject>,group?:string)=>boolean;
}) {
  const lens=project.lens ?? {};
  const plain=!project.lens && !project.bloom && !project.occlusion;
  const supersampling=useSupersampling();
  function set(fields:GameLens) {
    change(keepEdgesSmooth(project,{lens:{ ...lens,...fields }}),'lens-'+Object.keys(fields)[0]);
  }
  const smooth:GameLens={edges:lens.edges ?? 'fast',antialias:undefined};
  function focus(id:string) {
    const node=project.nodes.find(n=>n.id===id);
    if(!node) return;
    const camera=createGameCamera(project.camera);
    frameCamera(camera,16/9,project.camera);
    const distance=camera.getWorldDirection(new Vector3()).dot(new Vector3(...node.position).sub(camera.position));
    set({focusDistance:Math.max(.01,distance),aperture:lens.aperture || 9});
  }
  return <>
    <div className="actions">
      <button onClick={()=>set({filmic:true,exposure:-.45,saturation:1.08,contrast:1.04,warmth:.16,vignette:.28,...smooth})}>Cinema</button>
      <button onClick={()=>set({filmic:true,exposure:-.3,saturation:1.18,contrast:1.02,warmth:0,vignette:.22,
        ...smooth,aperture:17,focusRange:.6,focusDistance:project.camera ? new Vector3(...project.camera.position)
          .distanceTo(new Vector3(...project.camera.target)) : 19})}>Miniature</button>
      <button disabled={!project.lens} onClick={()=>change({lens:project.bloom || project.occlusion ? {edges:'fast'} : undefined})}>Reset lens</button>
    </div>
    {plain ? <p>Edges are smooth without effects. Bloom, occlusion and the settings below add a choice of how to smooth them.</p> :
      <label className="field"><span>Edges</span><select value={edgeChoice(lens)} onChange={e=>{
        const edges=e.target.value;
        set({edges:edges==='fast' || edges==='fine' || edges==='temporal' ? edges : undefined,antialias:undefined});
      }}>
        <option value="off">Off</option><option value="fast">Fast</option><option value="fine">Fine</option><option value="temporal">Temporal</option>
      </select></label>}
    {lens.edges==='fine' && <p>Four samples per pixel. Phones and Performance quality use Fast.</p>}
    {lens.edges==='temporal' && <p>Averages a run of pictures. It also calms the noise of reflections, contact shadows and mist.</p>}
    <label className="field" title="Draw a larger picture and shrink it. Off in Performance quality.">
      <input type="checkbox" checked={!!lens.supersample}
        onChange={e=>set({supersample:e.target.checked})}/>Supersampling</label>
    {lens.supersample && <p>Full screen in this window draws {supersampling}% of the width and height.
      {supersampling<120 && ' A window this large leaves little room for it. Try Fine edges.'}</p>}
    <label className="field"><span>Tone curve</span><select value={lens.toneMapping ?? (lens.filmic ? 'filmic' : '')}
      onChange={e=>set({toneMapping:e.target.value as GameLens['toneMapping'] || undefined,filmic:undefined})}>
      <option value="">None</option>{toneCurves.map(c=><option key={c} value={c}>{{filmic:'Filmic',aces:'ACES',agx:'AgX',neutral:'Neutral'}[c]}</option>)}
    </select></label>
    <Slider label="Exposure" min={-6} max={6} step={.05} value={lens.exposure ?? 0} change={exposure=>set({exposure})}/>
    <Slider label="Auto exposure" value={lens.autoExposure ?? 0} change={autoExposure=>set({autoExposure})}/>
    <Slider label="Warmth" min={-1} value={lens.warmth ?? 0} change={warmth=>set({warmth})}/>
    <Slider label="Contrast" max={2} value={lens.contrast ?? 1} change={contrast=>set({contrast})}/>
    <Slider label="Saturation" max={2} value={lens.saturation ?? 1} change={saturation=>set({saturation})}/>
    <Slider label="Vignette" value={lens.vignette ?? 0} change={vignette=>set({vignette})}/>
    <Slider label="Motion blur" value={lens.motionBlur ?? 0} change={motionBlur=>set({motionBlur})}/>
    <Slider label="Sharpen" value={lens.sharpen ?? 0} change={sharpen=>set({sharpen})}/>
    <Slider label="Film grain" value={lens.grain ?? 0} change={grain=>set({grain})}/>
    <Slider label="Colour fringe" value={lens.fringe ?? 0} change={fringe=>set({fringe})}/>
    <Slider label="Lens blur" max={24} step={.5} value={lens.aperture ?? 0} change={aperture=>set({aperture})}/>
    <label className="field"><span>Set focus</span>
      <select value="" onChange={e=>focus(e.target.value)}>
        <option value="">Pick an object…</option>
        {project.nodes.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
      </select>
    </label>
    <div className="field"><span>Focus distance</span>
      <NumberField min={.01} label="Focus distance" value={lens.focusDistance ?? 10} onChange={focusDistance=>set({focusDistance})}/>
    </div>
    <div className="field"><span>Sharp range ±</span>
      <NumberField min={0} label="Focus range" value={lens.focusRange ?? .5} onChange={focusRange=>set({focusRange})}/>
    </div>
    <p>Focus uses distance along the game camera’s view. Pick an object to sample its position once. Set blur to zero for a sharp image.</p>
    <h3>Screen reflections</h3>
    <Slider label="Reflections" value={lens.reflections ?? 0} change={reflections=>set({reflections})}/>
    {!!lens.reflections && <>
      <div className="field"><span>Ray distance</span><NumberField label="Ray distance" min={.1} max={500}
        value={lens.reflectionDistance ?? 14} onChange={reflectionDistance=>set({reflectionDistance})}/></div>
      <label className="field"><input type="checkbox" checked={lens.reflectionHeight!==undefined}
        onChange={e=>set({reflectionHeight:e.target.checked ? 0 : undefined})}/>Floor only</label>
      {lens.reflectionHeight!==undefined && <div className="field"><span>Floor height</span>
        <NumberField label="Floor height" value={lens.reflectionHeight} onChange={reflectionHeight=>set({reflectionHeight})}/></div>}
      <p>Reflect objects visible to the camera. Set floor height to the top of a polished floor in world units.</p>
    </>}
    {!!project.occlusion && <Slider label="Occlusion radius" min={.05} max={10} step={.05}
      value={lens.occlusionRadius ?? .8} change={occlusionRadius=>set({occlusionRadius})}/>}
    <h3>Contact shadows</h3>
    <Slider label="Contact shadow" value={lens.contactShadows ?? 0} change={contactShadows=>set({contactShadows})}/>
    {!!lens.contactShadows && <Slider label="Shadow reach" min={.05} max={5} step={.05} value={lens.contactDistance ?? .4} change={contactDistance=>set({contactDistance})}/>}
    <h3>Volumetric fog</h3>
    <Slider label="Mist density" max={2} step={.005} value={lens.mist ?? 0} change={mist=>set({mist})}/>
    {!!lens.mist && <>
      <ColorField label="Mist colour" color={lens.mistColor ?? '#b0c5fa'} change={mistColor=>set({mistColor})}/>
      <div className="field"><span>Layer height</span><NumberField label="Layer height" value={lens.mistHeight ?? 0}
        onChange={mistHeight=>set({mistHeight})}/></div>
      <Slider label="Height falloff" max={10} step={.05} value={lens.mistFalloff ?? .4} change={mistFalloff=>set({mistFalloff})}/>
      <Slider label="Scattering" max={5} step={.05} value={lens.scattering ?? 1} change={scattering=>set({scattering})}/>
      <Slider label="Sun shafts" max={5} step={.05} value={lens.sunScattering ?? 0} change={sunScattering=>set({sunScattering})}/>
      <div className="field"><span>Mist distance</span><NumberField label="Mist distance" min={.1} max={1000}
        value={lens.mistDistance ?? 45} onChange={mistDistance=>set({mistDistance})}/></div>
      <p>Density falls above the layer. Up to three visible point or spot lights scatter through the mist.</p>
    </>}
  </>;
}
