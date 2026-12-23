import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { lookStyles, lookTimes, upgradeRendering, type GameProject, type LookStyle, type LookTime } from '@softn/game';

const styles: Record<LookStyle, [name: string, says: string]> = {
  realistic: ['Realistic', 'Natural light and materials, reflections and soft contact shadows'],
  cinematic: ['Cinematic', 'Deeper contrast, more mist and glow, a touch of film grain'],
  stylised: ['Stylised', 'Clean colours with soft light, without photographic surfaces'],
  fast: ['Fast', 'Light effects for phones and older computers'],
};
const times: Record<LookTime, string> = { day: 'Clear day', golden: 'Golden hour', dusk: 'Dusk', overcast: 'Overcast', night: 'Night', studio: 'Studio' };

/** One step from plain to finished. Undo takes it back whole. */
export function LookFields({ project, change }: { project: GameProject; change: (fields: Partial<GameProject>) => boolean }) {
  const [style, setStyle] = useState<LookStyle>('realistic');
  const [time, setTime] = useState<LookTime | ''>('');
  const [done, setDone] = useState<string[]>();
  const flat = !!project.flat;
  return <>
    <p>{flat ? 'Colour, glow and light for the whole game at once. Rules and positions stay as they are.' :
      'Upgrade the light, materials, shadows and lens of the whole game at once. Rules, sizes and positions stay as they are.'}</p>
    <div className="look-choices" role="group" aria-label="Look">
      {lookStyles.map(id => <button key={id} aria-pressed={style === id} onClick={() => setStyle(id)}>{styles[id][0]}
        {!flat && <small>{styles[id][1]}</small>}</button>)}
    </div>
    <label className="field"><span>Light</span><select aria-label="Time of day" value={time} onChange={e => setTime(e.target.value as LookTime | '')}>
      <option value="">{flat || project.environment ? 'Keep as it is' : 'Automatic'}</option>
      {lookTimes.map(id => <option key={id} value={id}>{times[id]}</option>)}</select></label>
    <div className="actions"><button onClick={() => {
      const next = upgradeRendering(project, { style, time: time || undefined });
      if (change(next.project)) setDone(next.changes);
    }}><Sparkles/>Upgrade the look</button></div>
    {done && <ul className="look-changes" role="status">{done.map(line => <li key={line}>{line}</li>)}</ul>}
  </>;
}
