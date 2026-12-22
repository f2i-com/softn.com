import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FileAudio, Play, Square, Trash2, Volume2 } from 'lucide-react';
import { maxSoundBytes, soundMoments, validClipName, type GameNode, type GameProject, type NodeSound, type SoundMoment } from '@softn/game';
import { addSounds, isDamaged, megabytes, removeSound, renameSound, soundBytes, soundUsers } from './soundFiles';
import { NumberField, Slider } from './Fields';
import './sections.css';

type Change = (patch: Partial<GameProject>, group?: string) => boolean;

/** One clip at a time, and none after the panel has closed. */
function usePreview() {
  const audio = useRef<HTMLAudioElement>(undefined);
  const [playing, setPlaying] = useState<string>();
  function stop() {
    audio.current?.pause();
    audio.current = undefined;
    setPlaying(undefined);
  }
  useEffect(() => () => audio.current?.pause(), []);
  function toggle(id: string, source: string, volume: number, fail: (text: string) => void) {
    const again = playing === id;
    stop();
    if (again) return;
    const clip = audio.current = new Audio(source);
    clip.volume = volume;
    const over = () => { if (audio.current === clip) stop(); };
    clip.onended = over;
    setPlaying(id);
    clip.play().catch((error: Error) => {
      // Advice to use the kind it already is would be no help.
      const others = [['MP3', 'mpeg'], ['WAV', 'wav']].filter(([, type]) => !source.startsWith('data:audio/' + type)).map(([name]) => name);
      if (error.name !== 'AbortError') fail('This browser cannot play ' + id + '. Try ' + others.join(' or ') + '.');
      over();
    });
  }
  return { playing, toggle, stop };
}

function ClipName({ project, clip, change, fail }: { project: GameProject; clip: string; change: Change; fail: (text: string) => void }) {
  return <input type="text" aria-label={'Name of ' + clip} key={clip} maxLength={64} defaultValue={clip}
    onKeyDown={e => {
      if (e.key === 'Escape') e.currentTarget.value = clip;
      if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
    }}
    onBlur={e => {
      const name = e.currentTarget.value.trim();
      if (name === clip) return;
      const next = renameSound(project, clip, name);
      if (next && change(next)) {
        if (soundUsers(project, clip).includes('Script')) fail('The script still says ' + clip + '. Change it to ' + name + ' there.');
        return;
      }
      e.currentTarget.value = clip;
      fail(validClipName(name) ? 'There is already a sound called ' + name + '.' :
        'Start a sound name with a letter, then use letters, digits, hyphens and underscores.');
    }}/>;
}

export function SoundFields({ project, change, fail }: { project: GameProject; change: Change; fail: (text: string) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [asked, ask] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { playing, toggle, stop } = usePreview();
  const latest = useRef(project);
  latest.current = project;
  const { sounds = {}, music } = project;
  const clips = Object.keys(sounds), used = soundBytes(sounds), full = used / maxSoundBytes;
  async function pick(files: File[]) {
    setBusy(true);
    fail('');
    try {
      const read = await Promise.all(files.map(async f => {
        // More than the budget is refused either way. Do not read a film into memory.
        const bytes = new Uint8Array(await f.slice(0, maxSoundBytes).arrayBuffer());
        return { name: f.name, size: f.size, bytes, damaged: f.size <= bytes.length && await isDamaged(bytes) };
      }));
      const result = addSounds(latest.current, read);
      if (result.change) change(result.change);
      if (result.error) fail(result.error);
    } catch (error) { fail(String(error)); }
    finally { setBusy(false); }
  }
  return <>
    {!clips.length && <p>Import short clips, then play them from Logic, from an object’s Sound section or as music.</p>}
    {clips.length > 0 && <ul className="clips" aria-label="Sounds">{clips.map(clip => {
      const users = soundUsers(project, clip);
      return <li key={clip}>
        <div className="clip">
          <button className="icon" title={playing === clip ? 'Stop' : 'Play ' + clip}
            onClick={() => toggle(clip, sounds[clip], music?.clip === clip ? music.volume : 1, fail)}>
            {playing === clip ? <Square/> : <Play/>}</button>
          <ClipName project={project} clip={clip} change={change} fail={fail}/>
          <small>{megabytes(sounds[clip].length)}</small>
          <button className="icon" title={'Remove ' + clip} onClick={() => {
            if (users.length) return ask(asked === clip ? undefined : clip);
            stop();
            change(removeSound(project, clip));
          }}><Trash2/></button>
        </div>
        {asked === clip && <div className="clip-ask" role="group" aria-label={'Remove ' + clip + '?'}>
          <p>Used by {users.slice(0, 4).join(', ')}{users.length > 4 && ' and ' + (users.length - 4) + ' more'}.</p>
          <div className="actions">
            <button autoFocus onClick={() => ask(undefined)}>Keep</button>
            <button className="danger" onClick={() => { ask(undefined); stop(); change(removeSound(project, clip)); }}>Remove</button>
          </div>
        </div>}
      </li>;
    })}</ul>}
    <div className="budget" data-full={full > 0.9 || undefined}>
      <span role="meter" aria-label="Sound space used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(full * 100)}>
        <i style={{ width: Math.min(100, full * 100) + '%' }}/></span>
      <small>{megabytes(used)} of {megabytes(maxSoundBytes)}</small>
    </div>
    <input hidden ref={file} type="file" multiple aria-label="Sound files" accept=".wav,.mp3,.ogg,.oga,.m4a,.mp4,.webm,audio/*" onChange={e => {
      const files = [...e.target.files ?? []];
      e.target.value = '';
      if (files.length) void pick(files);
    }}/>
    <div className="actions"><button disabled={busy} onClick={() => file.current?.click()}><FileAudio/>Import sounds</button></div>
    {(clips.length > 0 || music) && <label className="field"><span>Music</span><select aria-label="Music" value={music?.clip ?? ''}
      onChange={e => change({ music: e.target.value ? { clip: e.target.value, volume: music?.volume ?? 0.5 } : undefined })}>
      <option value="">None</option>
      {music && !clips.includes(music.clip) && <option value={music.clip}>Missing · {music.clip}</option>}
      {clips.map(clip => <option key={clip}>{clip}</option>)}
    </select></label>}
    {music && <Slider label="Music volume" value={music.volume} change={volume => change({ music: { ...music, volume } }, 'music-volume')}/>}
    {music && <p>Repeats while the level is open. Some browsers wait for the first key or tap.</p>}
  </>;
}

const momentNames: Record<SoundMoment, string> = {
  start: 'The game starts', pickup: 'It is collected', touch: 'The player touches it', interact: 'The player uses it',
};

/** The sound of an object after another choice in the list of clips. */
export function soundOf(node: GameNode, clip: string): NodeSound | undefined {
  if (!clip) return;
  if (node.sound) return { ...node.sound, clip };
  const on: SoundMoment = node.role === 'pickup' ? 'pickup' : node.interaction ? 'interact' : node.role === 'solid' ? 'touch' : 'start';
  return { clip, on, volume: 1, ...(on === 'start' ? { loop: true, range: 12 } : {}) };
}

/** The sound of one object. */
export function ObjectSound({ project, node, patch, fail }: {
  project: GameProject; node: GameNode; patch: (fields: Partial<GameNode>, group?: string) => boolean; fail: (text: string) => void;
}) {
  const { sound } = node;
  const { playing, toggle } = usePreview();
  const clips = Object.keys(project.sounds ?? {});
  if (!clips.length && !sound) return null;
  const edit = (fields: Partial<NodeSound>, group?: string) => patch({ sound: { ...sound!, ...fields } }, group && 'sound-' + group);
  // An object that is never collected or used would never be heard.
  const moments = soundMoments.filter(on => on === sound?.on || !(on === 'pickup' && node.role !== 'pickup') &&
    !(on === 'interact' && !node.interaction) && !(on === 'touch' && node.role === 'player'));
  return <details open>
    <summary><Volume2/>Sound<ChevronDown size={14}/></summary>
    <div className="fields">
      <div className="field"><span>Clip</span>
        <select aria-label="Object sound" value={sound?.clip ?? ''} onChange={e => patch({ sound: soundOf(node, e.target.value) })}>
          <option value="">None</option>
          {sound && !clips.includes(sound.clip) && <option value={sound.clip}>Missing · {sound.clip}</option>}
          {clips.map(clip => <option key={clip}>{clip}</option>)}
        </select>
        {sound && project.sounds?.[sound.clip] && <button className="icon" title={playing ? 'Stop' : 'Play ' + sound.clip}
          onClick={() => toggle(sound.clip, project.sounds![sound.clip], sound.volume, fail)}>{playing ? <Square/> : <Play/>}</button>}
      </div>
      {sound && <>
        <label className="field"><span>Plays when</span><select aria-label="Plays when" value={sound.on} onChange={e => {
          const on = e.target.value as SoundMoment;
          edit({ on, loop: on === 'start' ? sound.loop : undefined });
        }}>{moments.map(on => <option key={on} value={on}>{momentNames[on]}</option>)}</select></label>
        {sound.on === 'start' && <label className="field"><span>Repeat</span><input type="checkbox" checked={!!sound.loop}
          onChange={e => edit({ loop: e.target.checked || undefined })}/></label>}
        <Slider label="Volume" value={sound.volume} change={volume => edit({ volume }, 'volume')}/>
        <label className="field"><span>Fades with distance</span><input type="checkbox" checked={sound.range !== undefined}
          onChange={e => edit({ range: e.target.checked ? 12 : undefined })}/></label>
        {sound.range !== undefined && <div className="field"><span>Silent at</span>
          <NumberField label="Silent at" min={0.5} max={1000} step={0.5} value={sound.range} onChange={range => edit({ range }, 'range')}/>units</div>}
        {sound.range !== undefined && <p>Measured from the player. Without a player it is measured from the camera.</p>}
      </>}
    </div>
  </details>;
}
