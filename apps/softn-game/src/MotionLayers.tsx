import { useState } from 'react';
import { ChevronDown, Flag, Layers, Plus, Trash2 } from 'lucide-react';
import type { GameNode, MotionLayer, MotionMarker, MotionMask, MotionChannel } from '@softn/game';
import { NumberField, Slider } from './Fields';
import './motionLayers.css';

const channels:MotionChannel[]=['position','rotation','scale','visible'];

interface LayerProps {
  layer?:MotionLayer;
  state?:boolean;
  shot?:boolean;
  center?:boolean;
  nodes:GameNode[];
  selected?:GameNode;
  change:(layer:MotionLayer|undefined,group?:string)=>void;
}

export function LayerFields({layer,state,center,nodes,selected,change,shot}:LayerProps) {
  const [target,select]=useState('');
  const mask=layer?.mask;
  const mode=state && !layer && !shot ? 'blend' : (layer?.mode ?? 'override');
  const name=state ? 'Mix' : 'Layer';
  const update=(patch:Partial<MotionLayer>,group?:string)=>change({...layer,...patch},group);
  const current=mask?.find(m=>m.node===target) ?? mask?.find(m=>m.node===selected?.id) ?? mask?.[0];
  const obj=nodes.find(n=>n.id===current?.node);
  const joints=obj?.model?.joints;
  const bones=joints?.map((_,i)=>i) ?? [];
  const chosen=current?.bones ?? bones;
  const fields=current?.channels ?? channels;
  const edit=(patch:Partial<MotionMask>)=>update({mask:mask?.map(m=>m===current ? {...m,...patch} : m)});
  const available=nodes.filter(n=>!mask?.some(m=>m.node===n.id));
  return <details className="motion-fold" open={!!layer || undefined}>
    <summary><Layers size={13}/>{state ? 'Input layers' : 'Layer mix'}
      <small>{mode==='additive' ? 'Add' : mode==='override' ? 'Override' : 'Blend'}{mask && ' · '+mask.length}</small><ChevronDown size={13}/></summary>
    <div className="motion-layer-body">
      <label className="field"><span>Mode</span>
        <select aria-label={name+' mode'} value={mode} onChange={e=>{
          if (e.target.value==='blend') change(undefined);
          else update({mode:e.target.value as MotionLayer['mode']});
        }}>
          {state && !shot && <option value="blend">Blend all inputs</option>}
          <option value="override">Override tracks</option>
          <option value="additive">Additive</option>
        </select>
      </label>
      {mode!=='blend' && <>
        {state && !shot && <small>{center ? 'The middle input is the base. The parameter selects either side.' :
          'The second input layers over the first as the parameter rises.'}</small>}
        <Slider label={name+' weight'} value={layer?.weight ?? 1} change={weight=>update({weight},name+'-weight')}/>
        {mode==='additive' && <small>Adds offsets from the selected reference pose.</small>}
        <label className="field"><span>Track mask</span><input type="checkbox" aria-label={name+' track mask'}
          checked={!!mask} onChange={e=>update({mask:e.target.checked ? selected ? [{node:selected.id}] : [] : undefined})}/></label>
        {mask && <>
          <div className="field">
            <select aria-label={name+' mask target'} value={current?.node ?? ''} onChange={e=>select(e.target.value)}>
              {!mask.length && <option value="">No active tracks</option>}
              {mask.map(m=><option key={m.node} value={m.node}>{nodes.find(n=>n.id===m.node)?.name}</option>)}
            </select>
            <button type="button" className="motion-bin" aria-label="Remove mask target" disabled={!current}
              onClick={()=>update({mask:mask.filter(m=>m!==current)})}><Trash2 size={13}/></button>
          </div>
          {current && <div className="motion-mask-grid">{channels.map(channel=>
            <label key={channel}><input type="checkbox" checked={fields.includes(channel)}
              onChange={e=>edit({channels:e.target.checked ? [...fields,channel] : fields.filter(c=>c!==channel)})}/>{channel}</label>)}
          </div>}
          {!!bones.length && <details className="motion-fold"><summary>Bone mask <small>{chosen.length} / {bones.length}</small>
            <ChevronDown size={12}/></summary>
            <div className="actions"><button onClick={()=>edit({bones:undefined})}>All</button>
              <button onClick={()=>edit({bones:[]})}>None</button></div>
            <div className="motion-bones">{bones.map(i=><label key={i}>
              <input type="checkbox" checked={chosen.includes(i)}
                onChange={e=>edit({bones:e.target.checked ? [...chosen,i] : chosen.filter(k=>k!==i)})}/>
              {obj?.model?.bones[i] || 'Bone '+i}
            </label>)}</div>
          </details>}
          {mask.length<128 && !!available.length && <select aria-label={name+' add mask target'} value="" onChange={e=>{
            const node=e.target.value;
            if (node) { update({mask:[...mask,{node}]}); select(node); }
          }}>
            <option value="">+ Include object…</option>
            {available.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
          </select>}
        </>}
      </>}
    </div>
  </details>;
}

interface EventProps {
  markers:MotionMarker[];
  duration:number;
  time:number;
  seek:(seconds:number)=>void;
  save:(events:MotionMarker[])=>void;
}

export function EventFields({markers,duration,time,seek,save}:EventProps) {
  const [index,pick]=useState(0);
  const [error,report]=useState('');
  const active=markers[Math.min(markers.length-1,index)];
  function commit(next:MotionMarker,add=false) {
    const sorted=(add ? [...markers,next] : markers.map(m=>m===active ? next : m)).sort((a,b)=>a.time-b.time);
    save(sorted);
    pick(sorted.indexOf(next));
    report('');
  }
  return <details className="motion-fold">
    <summary><Flag size={13}/>Clip events <small>{markers.length}</small><ChevronDown size={13}/></summary>
    <div className="motion-layer-body">
      <div className="event-strip">
        <i style={{left:(100*time/duration)+'%'}}/>
        {markers.map((m,i)=><button key={i} title={m.name+' · '+m.time.toFixed(3)+' s'} aria-pressed={m===active}
          style={{left:(100*m.time/duration)+'%'}} onClick={()=>{pick(i);seek(m.time);report('');}}><Flag size={11}/></button>)}
      </div>
      {active && <>
        <div className="field"><select aria-label="Clip event" value={markers.indexOf(active)} onChange={e=>{
          const i=Number(e.target.value);pick(i);seek(markers[i].time);report('');
        }}>{markers.map((m,i)=><option key={i} value={i}>{m.time.toFixed(3)} s · {m.name}</option>)}</select>
          <button className="motion-bin" aria-label="Delete event" onClick={()=>{
            save(markers.filter(m=>m!==active));pick(0);report('');
          }}><Trash2 size={13}/></button>
        </div>
        <label className="field"><span>Time (s)</span><NumberField label="Event time" value={active.time}
          min={0} max={duration} step={.01} onChange={v=>commit({...active,time:v})}/></label>
        <label className="field"><span>Name</span>
          <input key={active.name} aria-label="Event name" type="text" maxLength={128} defaultValue={active.name}
            onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur();}} onBlur={e=>{
              const name=e.target.value.trim();
              if(name && name!==active.name) commit({...active,name});
              else e.target.value=active.name;
            }}/></label>
        <label className="field"><span>Args</span>
          <input key={JSON.stringify(active.args)} aria-label="Event arguments" type="text" defaultValue={JSON.stringify(active.args ?? [])}
            onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur();}} maxLength={2200}
            onBlur={e=>{
              try {
                const args=JSON.parse(e.target.value);
                if(!Array.isArray(args)||args.length>8||args.some(v=>typeof v!=='boolean'&&!Number.isFinite(v)&&
                    !(typeof v==='string' && v.length<=256))) throw new Error();
                if (JSON.stringify(args)!==JSON.stringify(active.args ?? [])) commit({...active,args});
                report('');
              } catch { report('Use a JSON array with up to 8 numbers, strings or booleans.'); }
            }}/></label>
        <label className="field"><span>Receiver</span>
          <input key={active.target ?? '-'} type="text" aria-label="Event receiver" maxLength={512}
            placeholder="Script hook only" defaultValue={active.target==='' ? '.' : active.target ?? ''}
            onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur();}} onBlur={e=>{
              const value=e.target.value.trim();
              const target=value==='.' ? '' : value || undefined;
              if(target!==active.target) commit({...active,target});
            }}/></label>
        <small>Sent to motionEvent. Use . for the scene root or a translated node path.</small>
        {error && <small role="alert">{error}</small>}
      </>}
      <div className="actions"><button disabled={markers.length>=256}
        onClick={()=>commit({name:'Event '+(markers.length+1),time},true)}><Plus size={13}/>Event at cursor</button></div>
    </div>
  </details>;
}
