import { maxCloudDrift, type GameEnvironment, type GameProject, type GameSky } from '@softn/game';
import { chooseSky, chosenSky, skies } from './skies';
import { ColorField, Slider } from './Fields';
import './sky.css';

/** Pick a sky by its picture. The sun, the fill light and the fog go with it. */
export function SkyFields({ project, change }: {
  project: GameProject;
  change: (fields: Partial<GameProject>, group?: string) => boolean;
}) {
  const env = project.environment, sky = env?.sky, { fog } = project;
  const chosen = chosenSky(project);
  const set = (fields: Partial<GameSky>, group: string) => env && sky &&
    change({ environment:{ ...env, sky:{ ...sky, ...fields } } satisfies GameEnvironment }, group);
  return <>
    <div className="skies" role="group" aria-label="Sky">
      <button aria-pressed={!env} onClick={() => change({ environment:undefined })}><i className="no-sky"/>Off</button>
      {skies.map(choice => <button key={choice.name} aria-pressed={chosen === choice.name}
        onClick={() => change(chooseSky(choice, project))}>
        <i className={choice.sky.style + ' ' + choice.preset}
          style={{ background:'linear-gradient(' + choice.sky.zenith + ', ' + choice.sky.horizon + ' 90%)', color:choice.sunColor }}/>
        {choice.name}</button>)}
    </div>
    {!sky && <p>Choosing a sky also sets the sun, the fill light and the colour of the fog.</p>}
    {sky && <>
      <ColorField label="Sky above" color={sky.zenith} change={zenith => set({ zenith }, 'zenith')}/>
      <ColorField label="Horizon" color={sky.horizon} change={horizon => set({ horizon }, 'horizon')}/>
      {sky.style === 'clouds' && <>
        <Slider label="Cloud amount" value={sky.cover} change={cover => set({ cover }, 'cover')}/>
        <Slider label="Cloud drift" max={maxCloudDrift} step={.1} value={sky.drift} change={drift => set({ drift }, 'drift')}/>
        <p>Performance quality leaves out the clouds.</p>
      </>}
      {fog && fog.color.toLowerCase() !== sky.horizon.toLowerCase() && !project.weather && <div className="actions">
        <button onClick={() => change({ fog:{ ...fog, color:sky.horizon } })}>Give fog the horizon colour</button></div>}
      {project.weather && <p>Weather sets the colours and brings its own clouds.</p>}
    </>}
  </>;
}
