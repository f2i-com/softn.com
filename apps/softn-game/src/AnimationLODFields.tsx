import { defaultAnimationRates, type AnimationRates, type GameProject } from '@softn/game';
import { Bone, ChevronDown } from 'lucide-react';
import { Slider } from './Fields';

export function AnimationLODFields({project,change}:{
  project:GameProject; change:(patch:Partial<GameProject>,group?:string)=>boolean;
}) {
  const enabled=project.animationLOD ?? project.autoLOD ?? !!project.streaming;
  const rates=project.animationRates ?? defaultAnimationRates;
  const edit=(key:keyof AnimationRates,value:number)=>{
    const next={...rates,[key]:Math.round(value)};
    next.far=Math.min(next.far,next.medium);
    next.offscreen=Math.min(next.offscreen,next.far);
    change({animationRates:next},'animation-rate-'+key);
  };
  return <details className="constraints">
    <summary><Bone size={15}/>Character detail<ChevronDown size={14}/></summary>
    <div className="fields">
      <label className="field"><span>Animation LOD</span>
        <input type="checkbox" checked={enabled} onChange={e=>change({animationLOD:e.target.checked})}/>
      </label>
      <p>During play, distant characters use fewer pose updates and simpler meshes where possible. Motion and game events keep their timing.</p>
      {enabled && <>
        <Slider label="Mid FPS" min={1} max={60} step={1} value={rates.medium} change={value=>edit('medium',value)}/>
        <Slider label="Far FPS" min={1} max={rates.medium} step={1} value={rates.far} change={value=>edit('far',value)}/>
        <Slider label="Offscreen" min={0} max={rates.far} step={1} value={rates.offscreen} change={value=>edit('offscreen',value)}/>
        <p>Offscreen sets pose updates per second outside the camera. Zero holds the last pose. Visible shadows can also pause.</p>
        <p>Players and ragdolls always use full detail. Choose Keep full detail on any other character to protect its motion.</p>
      </>}
      <div className="actions">
        <button disabled={project.animationLOD===undefined && project.animationRates===undefined}
          onClick={()=>change({animationLOD:undefined,animationRates:undefined})}>Follow scene LOD</button>
      </div>
    </div>
  </details>;
}
