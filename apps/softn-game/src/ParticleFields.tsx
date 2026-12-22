import { createParticles, maxParticleColliders, maxParticlesPerEmitter, particleAppearance, particleBlends,
  type ParticleCollision, type Vec3, particleResponses,
  particleSeed, particleShapes, particleStyles, type ParticleSettings, type GameNode } from '@softn/game';
import { Box, ChevronDown, Dices, Layers, RotateCcw, Sparkles, X } from 'lucide-react';
import { NumberField, Slider, Vector } from './Fields';
import './ParticleFields.css';

const hints:Record<ParticleSettings['style'],string>={
  Fireflies:'Lights drift around the source. Spread sets the swarm radius.',
  Sparks:'Launch sparks along local Y. Spread adds sideways speed.',
  Snow:'Snow falls from a disk around the source. Place it above the scene.',
  Spray:'A rising jet with sideways spread. Negative gravity curves it down.',
  Vortex:'A rising spiral. Spread controls its outer radius.',
  Nebula:'A spiral disk in the local XZ plane. Rotate the object to tilt it.',
  Fireworks:'An expanding shell. Spread scales its horizontal reach.',
  Rain:'Falling drops follow the wind. Place the source above the scene.',
};

function Count({value,change}:{value:number;change:(n:number)=>void}) {
  // A logarithmic track gives small effects and dense clouds room to tune.
  const fraction=Math.log2(value)/Math.log2(maxParticlesPerEmitter);
  return <div className="field particle-count"><span>Count</span>
    <input type="range" aria-label="Count" aria-valuetext={String(value)} min={0} max={1} step={.001}
      value={fraction} onChange={e=>change(Math.round(maxParticlesPerEmitter**e.currentTarget.valueAsNumber))}
      style={{background:`linear-gradient(to right,var(--accent) ${fraction*100}%,var(--track) ${fraction*100}%)`}}/>
    <NumberField label="Count value" min={1} max={maxParticlesPerEmitter} step={1}
      value={value} onChange={n=>change(Math.round(n))}/>
  </div>;
}

function CollisionFields({node,nodes,set}:{
  node:GameNode; nodes:GameNode[]; set:(update:Partial<ParticleSettings>,group?:string)=>void;
}) {
  const contacts=node.particles?.collisions ?? [];
  const used=new Set(contacts.flatMap(c=>c.type==='object'?[c.target]:[]));
  const targets=nodes.filter(n=>n.id!==node.id && (n.kind==='box' || n.kind==='sphere'));
  const next=targets.find(n=>!used.has(n.id));
  const save=(items:ParticleCollision[],key?:string)=>set({collisions:items.length ? items : undefined},key);
  const full=contacts.length>=maxParticleColliders;
  return <details className="particle-extra">
    <summary>Collisions <small>{contacts.length} / {maxParticleColliders}</small><ChevronDown/></summary>
    {contacts.map((contact,i)=>{
      const item=i+1;
      const change=(fields:Partial<ParticleCollision>,key?:string)=>save(
        contacts.map((c,j)=>i===j ? {...c,...fields} as ParticleCollision : c),
        key ? 'particleContact'+i+key : undefined);
      const response=contact.response ?? 'bounce';
      const normal=(v:Vec3)=>change({normal:v},'normal');
      return <div key={i} className="particle-contact">
        <div className="actions">
          {contact.type==='plane' ? <Layers size={14}/> : <Box size={14}/>}
          <strong>{contact.type==='plane' ? 'World plane':'Scene object'} {item}</strong>
          <button aria-label={'Remove collision '+item} title="Remove collision"
            onClick={()=>save(contacts.filter((_,j)=>j!==i))}><X/></button>
        </div>
        {contact.type==='object' ?
          <select aria-label={'Collider '+item} value={contact.target} onChange={e=>change({target:e.target.value})}>
            {targets.filter(n=>!used.has(n.id) || n.id===contact.target).map(n=>
              <option key={n.id} value={n.id}>{n.name} · {n.id}</option>)}
          </select>
          : <>
            <div className="field"><span>Offset</span>
              <NumberField label={'Plane offset '+item} value={contact.height ?? 0}
                onChange={height=>change({height},'height')}/>
            </div>
            <Vector title="Normal" value={contact.normal ?? [0,1,0]} onChange={normal}/>
            <div className="actions">
              <button onClick={()=>normal([0,1,0])}>Floor</button>
              <button onClick={()=>normal([1,0,0])}>X wall</button>
              <button onClick={()=>normal([0,0,1])}>Z wall</button>
            </div>
            <p>Offset moves the plane along the normal. Point the normal toward incoming particles.</p>
          </>}
        <label className="field"><span>Impact</span>
          <select aria-label={'Impact '+item} value={response}
            onChange={e=>change({response:e.target.value as ParticleCollision['response']})}>
            {particleResponses.map(r=><option key={r} value={r}>{r[0].toUpperCase()+r.slice(1)}</option>)}
          </select>
        </label>
        {response==='bounce' && <>
          <Slider label="Bounce" value={contact.bounce ?? .55} change={bounce=>change({bounce},'bounce')}/>
          <Slider label="Friction" value={contact.friction ?? .1} change={friction=>change({friction},'friction')}/>
        </>}
      </div>;
    })}
    <div className="actions particle-add">
      <button disabled={full} onClick={()=>save([...contacts,{type:'plane'}])}><Layers/>Add plane</button>
      <button disabled={full || !next} onClick={()=>next && save([...contacts,{type:'object',target:next.id}])}>
        <Box/>Add object</button>
    </div>
    {!next && !full && <p>Add a box or sphere to the scene to use it as a collision surface.</p>}
    {contacts.length>0 && <p>GPU collisions use the current pose of each surface. Hidden objects also work. Use fewer particles for faster playback.</p>}
  </details>;
}

export function ParticleFields({node,nodes,patch}:{
  node:GameNode; nodes:GameNode[]; patch:(fields:Partial<GameNode>,group?:string)=>boolean;
}) {
  const p=node.particles;
  const set=(update:Partial<ParticleSettings>,group?:string)=>patch({particles:{...p!,...update}},group);
  const seed=p?.seed ?? particleSeed(node.id);
  const appearance=p && particleAppearance(p);
  const assetLabel=(label:string)=>label[0].toUpperCase()+label.slice(1);
  return <details className="constraints particle-fields">
    <summary><Sparkles size={15}/>Particles{p && <small>{p.count.toLocaleString()}</small>}<ChevronDown size={14}/></summary>
    <div className="fields">
      <label className="field"><span>Emitter</span>
        <select aria-label="Emitter" value={p?.style ?? ''} onChange={e=>patch({particles:e.target.value ?
          createParticles(e.target.value as ParticleSettings['style']) : undefined})}>
          <option value="">Off</option>
          {particleStyles.map(s=><option key={s}>{s}</option>)}
        </select>
      </label>
      {p && appearance && <>
        <p>{hints[p.style]}</p>
        <Count value={p.count} change={count=>set({count},'particleCount')}/>
        <div className="field particle-seed">
          <span>Seed</span>
          <NumberField label="Particle seed" value={seed} step={1} min={0} max={2147483647}
            onChange={value=>set({seed:Math.round(value)},'particleSeed')}/>
          <button title="Shuffle particles" aria-label="Shuffle particles"
            onClick={()=>set({seed:(Math.imul(seed,1664525)+1013904223)&0x7fffffff})}><Dices/></button>
          <button title="Use object seed" aria-label="Use object seed" disabled={p.seed===undefined}
            onClick={()=>set({seed:undefined})}><RotateCcw/></button>
        </div>
        <div className="particle-ramp">
          <label>Start<input aria-label="Particle tint" type="color" value={p.color}
            onChange={e=>set({color:e.target.value},'particleTint')}/></label>
          <div style={{background:`linear-gradient(to right,${p.color},${p.endColor ?? p.color})`}}/>
          <label>End<input aria-label="End tint" type="color" value={p.endColor ?? p.color}
            onChange={e=>set({endColor:e.target.value},'particleEndTint')}/></label>
          <button title="Match start colour" aria-label="Match start colour" disabled={p.endColor===undefined}
            onClick={()=>set({endColor:undefined})}><RotateCcw/></button>
        </div>
        <Slider label="Size" min={.01} max={5} step={.005} value={p.size} change={size=>set({size},'pointSize')}/>
        <div className="field particle-end-size">
          <span>End size</span>
          <NumberField label="End size" value={p.endSize ?? p.size} min={0} max={5} step={.005}
            onChange={endSize=>set({endSize},'particleEndSize')}/>
          <button title="Match start size" aria-label="Match start size" disabled={p.endSize===undefined}
            onClick={()=>set({endSize:undefined})}><RotateCcw/></button>
        </div>
        <Slider label="Life (s)" min={.1} max={60} step={.1} value={p.lifetime} change={lifetime=>set({lifetime},'life')}/>
        <Slider label="Velocity" max={100} step={.05} value={p.speed} change={speed=>set({speed},'particleSpeed')}/>
        <Slider label="Gravity" min={-100} max={100} step={.05} value={p.gravity} change={gravity=>set({gravity},'accel')}/>
        <Slider label="Spread" max={100} step={.1} value={p.spread} change={spread=>set({spread},'spread')}/>
        <CollisionFields node={node} nodes={nodes} set={set}/>
        <details className="particle-extra">
          <summary>Motion &amp; wind<ChevronDown/></summary>
          <Vector title="Wind" value={p.wind ?? [0,0,0]} min={-100} max={100} step={.1}
            onChange={wind=>set({wind},'particleWind')}/>
          <Slider label="Vortex" min={-20} max={20} step={.01} value={p.vortex ?? 0}
            change={vortex=>set({vortex},'particleVortex')}/>
          <Slider label="Turbulence" max={20} step={.01} value={p.turbulence ?? 0}
            change={turbulence=>set({turbulence},'particleTurbulence')}/>
          <Slider label="Drag" max={20} step={.01} value={p.drag ?? 0} change={drag=>set({drag},'particleDrag')}/>
          <p>Wind follows the object’s axes. Vortex turns around Y in radians per second.</p>
        </details>
        <details className="particle-extra">
          <summary>Shape &amp; light<ChevronDown/></summary>
          <label className="field"><span>Shape</span>
            <select aria-label="Particle shape" value={appearance.shape}
              onChange={e=>set({shape:e.target.value as ParticleSettings['shape']})}>
              {particleShapes.map(s=><option key={s} value={s}>{assetLabel(s)}</option>)}
            </select>
          </label>
          <label className="field"><span>Blend</span>
            <select aria-label="Particle blend" value={appearance.blend}
              onChange={e=>set({blend:e.target.value as ParticleSettings['blend']})}>
              {particleBlends.map(s=><option key={s} value={s}>{assetLabel(s)}</option>)}
            </select>
          </label>
          <Slider label="Opacity" value={p.opacity ?? 1} change={opacity=>set({opacity},'particleOpacity')}/>
          <Slider label="Brightness" max={10} step={.05} value={p.brightness ?? 1}
            change={brightness=>set({brightness},'particleBrightness')}/>
        </details>
        <label className="field"><span>Single burst</span><input type="checkbox" checked={!!p.burst}
          onChange={e=>set({burst:e.target.checked})}/></label>
        <label className="field"><span>Start active</span><input type="checkbox" checked={!p.disabled}
          onChange={e=>set({disabled:!e.target.checked})}/></label>
        {(p.burst || p.disabled) && <p>Trigger in a script with <code>game.emit(&quot;{node.id}&quot;)</code>.</p>}
        {p.count>=16384 && <p>Large particles can overlap heavily. Reduce size or count if playback slows.</p>}
      </>}
    </div>
  </details>;
}
