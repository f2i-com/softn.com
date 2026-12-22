import { useState } from 'react';
import { Crosshair, Move, Plus, Trash2 } from 'lucide-react';
import { defaultSunColor, maxLights, maxShadowDistance, minShadowDistance, startingLight, sunDirection,
  type GameProject, type SceneLight, type SunDirection } from '@softn/game';
import { ColorField, NumberField, Slider, Vector } from './Fields';

export type LightHandle = { id:string; part:'position'|'target' };
export interface LightingProps {
  project: GameProject;
  change: (patch: Partial<GameProject>, group?: string) => boolean;
  handle?: LightHandle;
  editLight: (value?: LightHandle) => void;
}

const tenth = (angle: number) => Math.round(angle*10)/10;

/** Where the sun stands, its colour and how far its shadows reach. */
export function SunFields({ project, change }: Pick<LightingProps,'project' | 'change'>) {
  const { shadows, weather } = project, sun = sunDirection(project);
  const aim = (fields: Partial<SunDirection>, group: string) =>
    change({ sunDirection:{ ...sun,...fields } },group);
  return <>
    {weather ? <p>Weather sets where the sun stands and its colour.</p> : <>
      <Slider label="Sun height °" max={90} step={1} value={tenth(sun.elevation)} change={elevation => aim({elevation},'sunHeight')}/>
      <Slider label="Sun direction °" min={-180} max={180} step={1} value={tenth(((sun.azimuth+540)%360+360)%360-180)}
        change={azimuth => aim({azimuth},'sunAzimuth')}/>
      <ColorField label="Sun colour" color={project.sunColor ?? defaultSunColor} change={sunColor => change({sunColor},'sunColor')}/>
    </>}
    <label className="field"><span>Shadows follow the view</span><input type="checkbox" checked={!!shadows}
      onChange={e => change({shadows:e.target.checked ? {...startingLight.shadows} : undefined})}/></label>
    {shadows ? <>
      <Slider label="Shadow distance" min={minShadowDistance} max={maxShadowDistance} step={1} value={shadows.distance}
        change={distance => change({shadows:{distance}},'shadowDistance')}/>
      <p>A shorter distance gives sharper shadows. Performance quality reaches half as far.</p>
    </> : <p>Sun shadows stay within 7 units of the centre. Let them follow the view in a larger world.</p>}
  </>;
}

export function LightFields({ project, change, handle, editLight }: LightingProps) {
  const lights = project.lights ?? [];
  const [selected, select] = useState('');
  const light = lights.find(l => l.id === selected) ?? lights[0];
  function patch(fields: Partial<SceneLight>, group?: string) {
    change({ lights:lights.map(l => l === light ? {...l,...fields} : l) },group && light.id+'-'+group);
  }
  function add() {
    let i = 1;
    while (lights.some(l => l.id === 'lamp'+i)) i++;
    const lamp: SceneLight = { id:'lamp'+i, name:'Lamp '+i,type:'point',position:[2,3,2],target:[0,0,0],
      intensity:24,color:'#ffd7a0',range:12 };
    if (change({lights:[...lights,lamp]})) {
      select(lamp.id);
      editLight({id:lamp.id,part:'position'});
    }
  }
  const spot = light?.type === 'spot', directed = light?.type !== 'point';
  function handleButton(part: LightHandle['part']) {
    const active = handle?.id === light.id && handle.part === part;
    return <button aria-pressed={active} onClick={() => editLight(active ? undefined : {id:light.id,part})}>
      {part === 'position' ? <><Move/>Move light</> : <><Crosshair/>Aim light</>}
    </button>;
  }
  return <>
    <div className="actions">
      <button onClick={add} disabled={lights.length >= maxLights}><Plus/>Add light</button>
      {light && <button onClick={() => {
        editLight();
        change({lights:lights.filter(l => l !== light)});
      }}><Trash2/>Remove light</button>}
    </div>
    {light ? <>
      <label className="field"><span>Light</span><select value={light.id}
        onChange={e => { select(e.target.value); editLight(); }}>
        {lights.map(l => <option key={l.id} value={l.id}>{l.name}{l.hidden ? ' (off)' : ''}</option>)}
      </select></label>
      <label className="field"><span>Type</span><select value={light.type} onChange={e => {
        editLight();
        const type = e.target.value as SceneLight['type'];
        const target = light.target.every((v,i) => v === light.position[i]) ?
          [light.position[0],light.position[1] > 0 ? 0 : 1,light.position[2]] as const : undefined;
        patch({type, ...target && {target:[...target]}, ...type === 'point' && {shadow:false}});
      }}>
        <option value="directional">Directional</option><option value="point">Point</option><option value="spot">Spot</option>
      </select></label>
      <ColorField label="Light colour" color={light.color} change={color => patch({color},'color')}/>
      <div className="field"><span>Intensity</span><NumberField label="Light intensity" value={light.intensity}
        min={0} onChange={intensity => patch({intensity},'intensity')}/></div>
      <label className="field"><span>Enabled</span><input type="checkbox" checked={!light.hidden}
        onChange={e => patch({hidden:!e.target.checked})}/></label>
      <Vector title="Position" value={light.position} onChange={position => patch({position},'position')}/>
      {directed && <Vector title="Target" value={light.target} onChange={target => patch({target},'target')}/>}
      <div className="actions">{handleButton('position')}{directed && handleButton('target')}</div>
      {light.type !== 'directional' && <div className="field"><span>Range</span>
        <NumberField label="Light range" min={0} value={light.range ?? 0} onChange={range => patch({range},'range')}/></div>}
      {spot && <><Slider label="Half angle" value={light.angle ?? 35} min={1} max={89} step={1} change={angle => patch({angle},'angle')}/>
        <Slider label="Soft edge" value={light.penumbra ?? 0.35} change={penumbra => patch({penumbra},'penumbra')}/></>}
      {directed && <label className="field"><span>Cast shadows</span><input type="checkbox" checked={!!light.shadow}
        onChange={e => patch({shadow:e.target.checked})}/></label>}
      {lights.filter(l => !l.hidden && l.type !== 'point' && l.shadow).length > 2 &&
        <p>Only the first two enabled shadow lights cast shadows.</p>}
    </> : <p>Add a point, spot or directional light. Move and aim it in the viewport.</p>}
  </>;
}
