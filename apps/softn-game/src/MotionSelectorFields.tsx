import {useState} from 'react';
import {Plus,Trash2} from 'lucide-react';
import type {MotionGraph,MotionInput,MotionSelector} from '@softn/game';
import {Slider} from './Fields';
import {previewInput,type MotionPreview} from './motionPreview';

interface Props {
  graph:MotionGraph;
  selector:MotionSelector;
  state:string;
  options:string[];
  cursor?:MotionPreview;
  change:(selector:MotionSelector,group?:string)=>void;
}

export function MotionSelectorFields({graph,selector,state,options,cursor,change}:Props) {
  const inputs=selector.inputs;
  const [chosen,setChosen]=useState(0);
  const index=Math.min(chosen,inputs.length-1);
  const item=inputs[index];
  const initial=selector.initial ?? inputs[0].name;
  const live=cursor?.inputs[state];
  const update=(patch:Partial<MotionInput>)=>change({...selector,
    initial:initial===item.name ? patch.name ?? item.name : initial,
    inputs:inputs.map(i=>i===item ? {...i,...patch}:i)});
  function add() {
    let count=inputs.length+1;
    while (inputs.some(i=>i.name==='Input '+count)) count++;
    change({...selector,inputs:[...inputs,{name:'Input '+count,clip:options[0]}]});
    setChosen(inputs.length);
  }
  function remove() {
    const next=inputs.filter(i=>i!==item);
    change({...selector,inputs:next,initial:item.name===initial ? next[0].name : initial});
    setChosen(Math.min(index,next.length-1));
  }
  const labels=inputs.map(i=><option key={i.name}>{i.name}</option>);
  return <>
    <label className="field"><span>First input</span>
      <select aria-label="Initial transition input" value={initial} onChange={e=>change({...selector,initial:e.target.value})}>
        {labels}</select>
    </label>
    <Slider label="Fade (s)" value={selector.fade ?? 0} max={Math.max(3,selector.fade ?? 0)}
      change={fade=>change({...selector,fade},'input-fade')}/>
    <div className="motion-mixer">
      <strong>Transition inputs</strong>
      <div className="motion-branches">
        {inputs.map((input,i)=>{
          const weight=live?.weights[i] ?? Number(input.name===initial);
          return <button type="button" key={input.name} aria-label={'Preview input '+input.name}
            aria-pressed={live?.index===i} onClick={()=>{
              setChosen(i);
              if (graph.playing!==false) previewInput(graph,state,input.name);
            }}>
            <span>{input.name}</span><small>{Math.round(weight*100)}%</small>
          </button>;
        })}
      </div>
      <small>{live ? live.name+' · '+live.time.toFixed(2)+' s' : 'Start Preview to test transitions.'}</small>
    </div>
    <label className="field"><span>Edit input</span><select aria-label="Edit transition input" value={item.name}
      onChange={e=>setChosen(e.target.selectedIndex)}>{labels}</select></label>
    <div className="motion-layer-body">
      <label className="field"><span>Name</span>
        <input aria-label="Transition input name" type="text" defaultValue={item.name} key={item.name} maxLength={128}
          onKeyDown={e=>{if (e.key==='Enter') e.currentTarget.blur();}}
          onBlur={e=>{
            const name=e.target.value.trim();
            if (name && !inputs.some(i=>i.name===name)) update({name});
            else e.target.value=item.name;
          }}/>
      </label>
      <label className="field"><span>Source</span>
        <select aria-label="Transition input source" value={item.clip} onChange={e=>update({clip:e.target.value})}>
          {options.map(name=><option key={name}>{name}</option>)}
        </select>
      </label>
      <label className="field"><span>Restart on entry</span><input type="checkbox" checked={item.reset!==false}
        onChange={e=>update({reset:e.target.checked})}/></label>
      <label className="field"><span>Advance to next input</span><input type="checkbox" checked={!!item.autoAdvance}
        onChange={e=>update({autoAdvance:e.target.checked})}/></label>
      {item.autoAdvance && <label className="field"><span>Exit after one cycle</span>
        <input type="checkbox" checked={!!item.breakLoop} onChange={e=>update({breakLoop:e.target.checked})}/></label>}
      <div className="actions">
        <button disabled={inputs.length>=32} onClick={add}><Plus size={12}/>Add input</button>
        <button disabled={inputs.length<2} onClick={remove}><Trash2 size={12}/>Remove</button>
      </div>
    </div>
    <label className="field"><span>Keep inactive clocks running</span><input type="checkbox" checked={!!selector.sync}
      onChange={e=>change({...selector,sync:e.target.checked})}/></label>
    <label className="field"><span>Allow same input restart</span><input type="checkbox" checked={!!selector.allowSelf}
      onChange={e=>change({...selector,allowSelf:e.target.checked})}/></label>
  </>;
}
