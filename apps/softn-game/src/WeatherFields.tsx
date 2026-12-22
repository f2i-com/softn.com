import { ChevronDown, CloudSun, RotateCcw } from 'lucide-react';
import { createWeather, weatherPresets, type GameProject, type WeatherPreset, type WeatherSettings } from '@softn/game';
import { ColorField, NumberField, Slider, Vector } from './Fields';

export function WeatherFields({project,change}:{
  project:GameProject;
  change:(fields:Partial<GameProject>,group?:string)=>boolean;
}) {
  const settings=project.weather;
  const w={...createWeather(settings?.preset),...settings};
  const cycle=settings?.cycle;
  const set=(update:WeatherSettings,key?:string)=>change({weather:{...settings,...update}},key && 'weather-'+key);
  const options=weatherPresets.map(name=><option key={name}>{name}</option>);
  function choose(value:string) {
    if (!value) return change({weather:undefined});
    const next=createWeather(value as WeatherPreset);
    return change({weather:{...next,cycle,seed:w.seed}});
  }
  return <details>
    <summary><CloudSun/>Weather<ChevronDown size={14}/></summary>
    <div className="fields">
      <label className="field"><span>Preset</span>
        <select aria-label="Weather preset" value={settings?w.preset:''} onChange={e=>choose(e.target.value)}>
          <option value="">Off</option>{options}
        </select>
      </label>
      {!settings ? <p>Preview moving rain and snow, wind, distance fog and sunlight in the scene.</p> : <>
        <div className="field">
          <strong><span style={{display:'inline-block',width:28,height:13,borderRadius:3,
            background:'linear-gradient(125deg,'+w.skyColor+' 0% 46%,'+w.fogColor+' 46% 76%,'+w.sunColor+' 76%)'}}/> {w.preset}</strong>
          <button title="Reset conditions to preset" onClick={()=>choose(w.preset)}><RotateCcw size={13}/>Restore</button>
        </div>
        <Slider label="Rain" value={w.rain} change={rain=>set({rain},'rain')}/>
        <Slider label="Snowfall" value={w.snow} change={snow=>set({snow},'snow')}/>
        <Vector title="Wind m/s" value={w.wind} min={-20} max={20} onChange={wind=>set({wind},'wind')}/>
        <Slider label="Gusts" value={w.gusts} change={gusts=>set({gusts},'gusts')}/>
        <div className="field"><span>Pattern seed</span>
          <NumberField label="Weather seed" value={w.seed} min={0} max={2147483647} step={1}
            onChange={seed=>set({seed:Math.round(seed)},'seed')}/>
        </div>
        <label className="field"><span>Repeat cycle</span>
          <input type="checkbox" checked={!!cycle} onChange={e=>set({cycle:e.target.checked ? {
            target:w.preset==='Clear' ? 'Rain':'Clear',hold:4,fade:4}:undefined})}/>
        </label>
        {cycle && <>
          <label className="field"><span>Blend with</span>
            <select aria-label="Weather cycle target" value={cycle.target}
              onChange={e=>set({cycle:{...cycle,target:e.target.value as WeatherPreset}})}>{options}</select>
          </label>
          <div className="field"><span>Hold (s)</span>
            <NumberField label="Weather hold" min={0} max={86400} value={cycle.hold}
              onChange={hold=>set({cycle:{...cycle,hold}},'hold')}/>
          </div>
          <div className="field"><span>Fade (s)</span>
            <NumberField label="Weather fade" min={.1} max={86400} value={cycle.fade}
              onChange={fade=>set({cycle:{...cycle,fade}},'fade')}/>
          </div>
          <p>Hold each look for {cycle.hold} s and fade between them. One round trip takes {Number((2*(cycle.hold+cycle.fade)).toFixed(2))} s.</p>
        </>}
        <strong>Sky and sunlight</strong>
        <p>Weather replaces the background and distance fog while enabled. Sun and fill scale the Environment lights.</p>
        {project.environment?.background && !project.environment.sky && <p>The HDR panorama covers the sky colour. Turn off Show sky to see it.</p>}
        <ColorField label="Sky colour" color={w.skyColor} change={skyColor=>set({skyColor},'sky')}/>
        <ColorField label="Fog tint" color={w.fogColor} change={fogColor=>set({fogColor},'tint')}/>
        <Slider label="Weather fog" max={Math.max(.18,w.fogDensity)} step={.001} value={w.fogDensity}
          change={fogDensity=>set({fogDensity},'density')}/>
        <ColorField label="Sun tint" color={w.sunColor} change={sunColor=>set({sunColor},'sun')}/>
        <Slider label="Sun gain" max={4} value={w.sunlight} change={sunlight=>set({sunlight},'sunlight')}/>
        <Slider label="Fill gain" max={4} value={w.fill} change={fill=>set({fill},'fill')}/>
        <Slider label="Elevation °" max={90} step={1} value={w.elevation} change={elevation=>set({elevation},'elevation')}/>
        <Slider label="Azimuth °" min={-360} max={360} step={1} value={w.azimuth} change={azimuth=>set({azimuth},'azimuth')}/>
      </>}
    </div>
  </details>;
}
