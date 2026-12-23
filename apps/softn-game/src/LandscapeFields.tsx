import { ChevronDown, Dices, RotateCcw, Trees } from 'lucide-react';
import { createLandscape, createProject, groundKinds, type GameProject, type LandscapeBiome, type LandscapeSettings } from '@softn/game';
import { NumberField, Slider } from './Fields';

const biomes:Record<LandscapeBiome,string>={
  meadow:'Summer meadow',alpine:'Alpine forest',autumn:'Autumn grove',
};

/** The play area of a new project is a small stage, and a landscape is there to walk through. */
const stage=createProject().radius, walk=80;

export function LandscapeFields({project,change}:{
  project:GameProject;
  change:(fields:Partial<GameProject>,group?:string)=>boolean;
}) {
  const l=project.landscape;
  const set=(fields:Partial<LandscapeSettings>,key?:string)=>
    change({landscape:{...l!,...fields}},key && 'landscape-'+key);
  function select(biome:string) {
    if(!biome) return change({landscape:undefined});
    const next=createLandscape(biome as LandscapeBiome,l?.seed);
    if(l) Object.assign(next,{size:l.size,resolution:l.resolution,radius:l.radius,focus:l.focus,
      clearing:l.clearing,level:l.level,trailWidth:l.trailWidth,ground:l.ground});
    return change({landscape:next,...(!l && project.radius===stage && {radius:walk})});
  }
  return <details>
    <summary><Trees/>Procedural landscape<ChevronDown size={14}/></summary>
    <div className="fields">
      <label className="field"><span>Biome</span>
        <select aria-label="Landscape biome" value={l?.biome ?? ''} onChange={e=>select(e.target.value)}>
          <option value="">Off</option>
          {Object.entries(biomes).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      {!l ? <p>Grow rolling hills and windblown vegetation around the camera or player. The ground supports physics.</p> : <>
        <div className="field">
          <span>Seed</span>
          <NumberField label="Landscape seed" min={0} max={2147483647} step={1} value={l.seed}
            onChange={seed=>set({seed:Math.round(seed)},'seed')}/>
          <button title="Randomize landscape seed" onClick={()=>set({seed:Math.floor(Math.random()*2147483648)})}>
            <Dices size={14}/>
          </button>
        </div>
        <label className="field"><span>Ground</span>
          <select aria-label="Landscape ground" value={l.ground ?? ''} onChange={e=>set({ground:e.target.value as LandscapeSettings['ground'] || undefined})}>
            <option value="">Plain</option>{groundKinds.map(kind=><option key={kind} value={kind}>{kind[0].toUpperCase()+kind.slice(1)}</option>)}
          </select>
        </label>
        <label className="field"><span>Follow</span>
          <select aria-label="Landscape focus" value={l.focus} onChange={e=>set({focus:e.target.value as LandscapeSettings['focus']})}>
            <option value="player">Player</option><option value="camera">Camera</option>
          </select>
        </label>
        {l.focus==='player' && !project.nodes.some(n=>n.role==='player' && !n.hidden) &&
          <p>The landscape follows the camera until a player is visible.</p>}
        <div className="field"><span>Tile size</span>
          <NumberField label="Landscape tile size" min={8} max={128} step={1} value={l.size}
            onChange={size=>set({size:Math.round(size)},'size')}/>
        </div>
        <label className="field"><span>Grid per tile</span>
          <select aria-label="Landscape resolution" value={l.resolution} onChange={e=>set({resolution:Number(e.target.value)})}>
            {Array.from({length:15},(_,i)=>4+i*2).map(n=><option key={n} value={n}>{n} × {n}</option>)}
          </select>
        </label>
        <label className="field"><span>Visible tiles</span>
          <select aria-label="Landscape rings" value={l.radius} onChange={e=>set({radius:e.target.value==='1' ? 1 : 2})}>
            <option value="1">3 × 3</option><option value="2">5 × 5</option>
          </select>
        </label>
        <p>{(2*l.radius+1)*l.size} units across · {((2*l.radius+1)*l.resolution)**2*2} terrain triangles</p>
        <div className="field"><span>Base height</span>
          <NumberField label="Landscape base height" min={-500} max={500} value={l.level}
            onChange={level=>set({level},'level')}/>
        </div>
        <Slider label="Hill height" max={64} step={.1} value={l.amplitude} change={amplitude=>set({amplitude},'amplitude')}/>
        <Slider label="Hill width" min={4} max={256} step={1} value={l.wavelength} change={wavelength=>set({wavelength},'wavelength')}/>
        <Slider label="Clearing radius" max={256} step={.5} value={l.clearing} change={clearing=>set({clearing},'clearing')}/>
        <Slider label="Trail width" max={128} step={.5} value={l.trailWidth ?? 0} change={trailWidth=>set({trailWidth},'trail')}/>
        <p>The origin stays flat inside the clearing. A trail opens a route along the Z axis. Set its width to zero to hide it.</p>
        <Slider label="Grass per tile" max={1024} step={1} value={l.grass} change={v=>set({grass:Math.round(v)},'grass')}/>
        <Slider label="Trees per tile" max={48} step={1} value={l.trees} change={v=>set({trees:Math.round(v)},'trees')}/>
        <Slider label="Wind response" max={3} step={.05} value={l.wind} change={wind=>set({wind},'wind')}/>
        <p>Grass and trees are decorative. Weather controls wind direction. Use fewer clumps or tiles for faster play.</p>
        <button onClick={()=>change({landscape:createLandscape(l.biome,l.seed)})}><RotateCcw size={14}/>Reset biome</button>
      </>}
    </div>
  </details>;
}
