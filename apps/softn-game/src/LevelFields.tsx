import { useRef, useState } from 'react';
import { ChevronDown, MapPinned, Trash2 } from 'lucide-react';
import { sha256Hex } from '@softn/bundle-format';
import { maxLevelBytes, validateLevels, type GameProject, type LevelLink } from '@softn/game';
import { embeddedLevel, inspectLevel } from './projectFile';

export function LevelFields({project,change,fail}:{
  project:GameProject;
  change:(patch:Partial<GameProject>)=>boolean;
  fail:(message:string)=>void;
}) {
  const links=project.levels ?? [];
  const file=useRef<HTMLInputElement>(null);
  const [remote,setRemote]=useState(false);
  const [id,setId]=useState('');
  const [url,setUrl]=useState('');
  const [hash,setHash]=useState('');
  const [title,setTitle]=useState('');
  const [busy,setBusy]=useState(false);
  function save(link:LevelLink) {
    try {
      const levels=[...links,link];
      validateLevels(levels);
      if(change({levels})) {
        setId('');setUrl('');setHash('');setTitle('');
      }
    } catch(e) { fail(String(e)); }
  }
  async function pick(source:File) {
    setBusy(true);
    try {
      if(source.size>maxLevelBytes)throw new Error('Choose a Game Studio export up to 16 MiB.');
      const bytes=new Uint8Array(await source.arrayBuffer());
      const name=inspectLevel(bytes);
      const key=id || name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^[^a-z]+/,'').slice(0,40) || 'level';
      if(remote) {
        setId(key);setTitle(name);setHash(await sha256Hex(bytes));
      } else save(embeddedLevel(key,bytes));
    } catch(e) { fail(String(e)); }
    finally { setBusy(false); }
  }
  return <details>
    <summary><MapPinned/>Linked levels<ChevronDown size={14}/></summary>
    <div className="fields">
      <p>Travel from home with the Levels menu or a script. Only link trusted Game Studio exports. Their scripts run with this game’s permissions.</p>
      {links.length>0 && <label className="field"><span>Show Levels menu</span>
        <input type="checkbox" checked={project.levelMenu!==false} onChange={e=>change({levelMenu:e.target.checked})}/></label>}
      {links.map(link=><div className="field" key={link.id}>
        <span title={link.url ?? 'Embedded'}>{link.name} · {link.url?'HTTPS':'Local'}<br/><code>{link.id}</code></span>
        <button aria-label={'Remove level '+link.id} onClick={()=>change({levels:links.length>1?links.filter(l=>l!==link):undefined})}><Trash2 size={14}/></button>
      </div>)}
      <label className="field"><span>Source</span><select aria-label="Level source" disabled={busy}
        value={remote?'remote':'embed'} onChange={e=>setRemote(e.target.value==='remote')}>
        <option value="embed">Embed .softn</option><option value="remote">Load via HTTPS</option>
      </select></label>
      <label className="field"><span>Level ID</span><input placeholder="ridge" aria-label="Level ID" maxLength={40} value={id} onChange={e=>setId(e.target.value)}/></label>
      <input hidden ref={file} type="file" aria-label="Level archive" accept=".softn" onChange={e=>{
        const source=e.target.files?.[0];e.target.value='';
        if(source)void pick(source);
      }}/>
      {remote && <>
        <label className="field"><span>URL</span><input aria-label="Level URL" placeholder="https://…" value={url} onChange={e=>setUrl(e.target.value)}/></label>
        <label className="field"><span>SHA-256</span><input aria-label="Level SHA-256" value={hash} onChange={e=>setHash(e.target.value.trim().toLowerCase())}/></label>
        <p>Choose the published file to calculate its fingerprint locally. Only the URL and fingerprint are saved with the level name and ID.</p>
      </>}
      <div className="actions">
        <button disabled={busy} onClick={()=>file.current?.click()}>{remote?'Read fingerprint':'Embed .softn'}</button>
        {remote && <button disabled={busy || !url || !id || !hash} onClick={()=>save({id,name:title || id,url:url.trim(),sha256:hash})}>Link level</button>}
      </div>
      {links.length>0 && <p><code>{`game.travel('${links[0].id}')`}</code> takes your player, total score and game.stats into the next scene.</p>}
    </div>
  </details>;
}
