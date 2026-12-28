import { useMemo, useState } from 'react';
import { Euler, Quaternion } from 'three';
import { Diamond, Pause, Play, Trash2, Workflow } from 'lucide-react';
import { surfaceFields, surfaceKinds, surfaceLooks, clipLength, createAnimation, createShader, fragmentSource, samplePose, shaderStyles,
  type AnimationSettings, type GameNode, type SurfaceShader, type Vec3 } from '@softn/game';
import { ColorField, NumberField, Slider, Vector } from './Fields';
import { useAnimationCursor } from './Timeline';
import { laterPart } from './laterPart';
// The styles of the two dialogs below, ahead of the editor's own (App.tsx).
import './program.css';
import './material.css';

const ShaderEditor = laterPart('the GLSL editor', async () => (await import('./ShaderEditor')).ShaderEditor, true);
const MaterialEditor = laterPart('the material nodes', async () => (await import('./MaterialEditor')).MaterialEditor, true);

interface Props {
  node: GameNode;
  patch: (fields: Partial<GameNode>, group?: string) => boolean;
}

function compile(surface: SurfaceShader) {
  const source = fragmentSource(surface).replace('#include <colorspace_fragment>', '');
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) throw new Error('WebGL 2 is unavailable.');
  const shader = gl.createShader(gl.FRAGMENT_SHADER)!;
  try {
    gl.shaderSource(shader, '#version 300 es\nprecision highp float;\n#define varying in\nout vec4 frag;\n#define gl_FragColor frag\n' + source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'Invalid GLSL.');
  } finally {
    gl.deleteShader(shader);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

function Expression({ shader, apply }: { shader: SurfaceShader; apply: (value: string) => void }) {
  const [value, set] = useState(shader.expression!);
  const [error, report] = useState('');
  function check() {
    try {
      compile({ ...shader, expression: value });
      apply(value);
      report('');
    } catch (e) { report(String(e)); }
  }
  return <>
    <p>Write a GLSL vec3 using base, accent, p, n, time, strength, light or rim.</p>
    <textarea aria-label="Colour expression" className="glsl" rows={5} spellCheck={false} maxLength={1024}
      value={value} onChange={e => set(e.target.value)}/>
    {error && <p className="glsl-error" aria-live="polite">{error}</p>}
    <div className="actions"><button onClick={check}>Apply shader</button></div>
  </>;
}

const spaced = (kind: string) => kind[0].toUpperCase() + kind.slice(1);
/** Realistic materials with colour, relief and roughness of their own. */
function SurfaceFields({ node, patch }: Props) {
  const { surface } = node, look = surface && surfaceLooks[surface.kind];
  const set = (fields: Partial<NonNullable<GameNode['surface']>>, group: string) => patch({ surface: { ...surface!, ...fields } }, group);
  return <>
    <label className="field"><span>Surface</span><select aria-label="Surface" value={surface?.kind ?? ''} onChange={e => patch(e.target.value ?
      surfaceFields(e.target.value as NonNullable<GameNode['surface']>['kind']) : { surface: undefined })}>
      <option value="">Plain</option>{surfaceKinds.map(kind => <option key={kind} value={kind}>{spaced(kind)}</option>)}</select></label>
    {surface && look && <>
      <Slider label="Pattern size" min={.05} max={20} step={.05} value={surface.size ?? look.size} change={size => set({ size }, 'surface-size')}/>
      <Slider label="Relief" max={3} step={.05} value={surface.relief ?? 1} change={relief => set({ relief }, 'surface-relief')}/>
      {'second' in look && <ColorField label="Second" color={surface.second ?? look.second} change={second => set({ second }, 'surface-second')}/>}
      <label className="field"><span>Turn pattern</span><input type="checkbox" checked={!!surface.turn} onChange={e => patch({ surface: { ...surface, turn: e.target.checked || undefined } })}/></label>
    </>}
  </>;
}

export function MaterialFields({ node, patch }: Props) {
  const [editing, edit] = useState(false);
  const [graph, showGraph] = useState(false);
  const shader = node.shader;
  const set = (value: Partial<SurfaceShader>, group?: string) => patch({ shader: { ...shader!, ...value } }, group);
  return <>
    {!shader?.graph && <ColorField color={node.color} change={color => patch({ color }, 'color')}/>}
    {!shader && <SurfaceFields node={node} patch={patch}/>}
    <label className="field"><span>Shader</span>
      <select aria-label="Shader" value={shader?.style ?? 'Standard'} onChange={e => patch({ shader: e.target.value === 'Standard'
        ? undefined : createShader(e.target.value as SurfaceShader['style']) })}>
        <option>Standard</option>
        {shaderStyles.map(style => <option key={style} value={style}>{style === 'Program' ? (shader?.graph ? 'Material nodes' : 'Full GLSL') : style}</option>)}
      </select>
    </label>
    <div className="actions"><button onClick={() => showGraph(true)}><Workflow/>{shader?.graph ? 'Edit material nodes' : 'Create material nodes'}</button></div>
    {graph && <MaterialEditor node={node} apply={next => {
      if (!patch({ shader: next })) return false;
      showGraph(false);
      return true;
    }} cancel={() => showGraph(false)}/>}
    <div className="actions"><button onClick={() => edit(true)}>Open GLSL editor</button></div>
    {editing && <ShaderEditor node={node} apply={shader => { patch({ shader }); edit(false); }} cancel={() => edit(false)}/>}
    {shader?.graph ? <Slider label="Rate" value={shader.speed} max={10} step={0.05}
      change={speed => set({ speed }, 'rate')}/> : shader ? <>
      {shader.mirror ? <>
        <label className="field"><span>Mirror face</span><select value={shader.mirror.face}
          onChange={e=>set({mirror:{...shader.mirror!,face:e.target.value as NonNullable<SurfaceShader['mirror']>['face']}})}>
          {['+Z','-Z','+Y','-Y','+X','-X'].map(face=><option key={face}>{face}</option>)}
        </select></label>
        <Slider label="Mirror blur" value={shader.mirror.roughness}
          change={roughness=>set({mirror:{...shader.mirror!,roughness}},'mirror-blur')}/>
        <p>Reflect objects outside the camera view on a flat local face. Adjust the plane budget in Scene settings.</p>
      </> : <ColorField label="Accent" color={shader.accent} change={accent => set({ accent }, 'accent')}/>}

      <Slider label="Strength" value={shader.strength} change={strength => set({ strength }, 'strength')}/>
      {!shader.mirror && shader.style !== 'Toon' && <Slider label="Rate" value={shader.speed} max={10} step={0.05}
        change={speed => set({ speed }, 'rate')}/>}
      {shader.style === 'Water' && <>
        <label className="field"><span>Reflect scene</span><input type="checkbox" checked={!!shader.water}
          onChange={e => set({water:e.target.checked ? createShader('Water').water : undefined})}/></label>
        {shader.water && <>
          <Slider label="Reflection" value={shader.water.reflectivity}
            change={reflectivity => set({water:{...shader.water!,reflectivity}},'reflection')}/>
          <Slider label="Clarity" value={shader.water.clarity}
            change={clarity => set({water:{...shader.water!,clarity}},'clarity')}/>
          <small>Use a flat box. Matching surfaces share a reflection. Adjust the plane limit in Scene settings.</small>
        </>}
      </>}
      {shader.style === 'Custom' && <Expression key={shader.expression} shader={shader} apply={expression => set({ expression })}/>}
    </> : <>
      <Slider label="Roughness" value={node.roughness} change={roughness => patch({ roughness }, 'roughness')}/>
      <Slider label="Metalness" value={node.metalness} change={metalness => patch({ metalness }, 'metalness')}/>
      <Slider label="Clear coat" value={node.coat ?? 0} change={coat => patch({ coat: coat || undefined }, 'coat')}/>
      <Slider label="Glow" max={20} step={.1} value={node.glow ?? 0} change={glow => patch({ glow: glow || undefined }, 'glow')}/>
      {node.mesh && <Slider label="Smooth below °" max={180} step={1} value={node.smooth ?? 0} change={smooth => patch({ smooth: smooth || undefined }, 'smooth')}/>}
    </>}
  </>;
}

function anglesAt(q?: number[]): Vec3 {
  if (!q) return [0, 0, 0];
  const e = new Euler().setFromQuaternion(new Quaternion().fromArray(q, 1));
  return [e.x, e.y, e.z].map(x => x * 180 / Math.PI) as Vec3;
}

export function AnimationFields({ node, patch, bone, selectBone }: Props & { bone: number; selectBone: (i: number) => void }) {
  const model = node.model!;
  const a = useMemo(() => node.animation ?? createAnimation(model), [node.animation, model]);
  const time = useAnimationCursor(model, a);
  const duration = clipLength(model, a);
  const set = (value: Partial<AnimationSettings>, group?: string) => patch({ animation: { ...a, ...value } }, group);
  const keys = a.keys.filter(k => k.bone === bone).sort((l, r) => l.time - r.time);
  const key = keys.find(k => k.time === time);
  const sample = samplePose(keys, time)[0];
  const rotation = key?.rotation ?? anglesAt(sample);
  const translation = key?.translation ?? (sample?.length === 11 ? sample.slice(5,8) as Vec3 : undefined);
  const scale = key?.scale ?? (sample?.length === 11 ? sample.slice(8,11) as Vec3 : undefined);
  const insert = (change: { rotation?: Vec3; translation?: Vec3; scale?: Vec3 }) => set({ playing: false, time, keys: [
    ...a.keys.filter(k => k !== key), { time, rotation, translation, scale, bone, ...change },
  ] }, 'pose-' + bone + '-' + time);
  const scrub = (value: number) => set({ playing: false, time: value }, 'scrub');
  return <>
    <p>glTF 2.0 · {model.bones.length} {model.bones.length === 1 ? 'bone' : 'bones'} · {model.clips.length} {model.clips.length === 1 ? 'clip' : 'clips'}</p>
    {(!!model.clips.length || !!model.bones.length) && <>
      <label className="field"><span>Clip</span>
        <select aria-label="Clip" value={a.clip} onChange={e => set({ clip: Number(e.target.value), playing: false, time: 0 })}>
          {model.clips.map((c,i) => <option key={i} value={i}>{c.name}</option>)}
          <option value={-1}>{model.bones.length ? 'Custom pose' : 'Rest pose'}</option>
        </select>
      </label>
      {(a.clip !== -1 || !!model.bones.length) && <>
        <div className="actions">
          <button onClick={() => set({ playing: !a.playing, time: !a.playing && time >= duration ? 0 : time })}>
            {a.playing ? <><Pause/>Pause</> : <><Play/>Preview</>}
          </button>
          <button aria-pressed={a.loop} onClick={() => set({ loop: !a.loop, time })}>Loop</button>
        </div>
        <Slider label="Time (s)" value={time} max={duration || 0.01} step={0.001} change={scrub}/>
        <Slider label="Speed" value={a.speed} max={8} step={0.05} change={speed => set({ speed, time }, 'rate')}/>
        <p>Play starts from the saved time and follows the preview and loop settings.</p>
      </>}
      {a.clip === -1 && !!model.bones.length && <>
        <div className="field"><span>Length (s)</span>
          <NumberField label="Clip length" value={a.duration} min={Math.max(0.1,...a.keys.map(k => k.time),
            ...(a.constraints?.map(c => c.weights?.at(-1)?.[0] ?? 0) ?? []))} max={300}
            onChange={duration => set({ duration, time: Math.min(duration, time) }, 'duration')}/>
        </div>
        <label className="field"><span>Bone</span>
          <select aria-label="Bone" value={bone} onChange={e => selectBone(Number(e.target.value))}>
            {model.bones.map((name,i) => <option key={i} value={i}>{name}</option>)}
          </select>
        </label>
        <Vector title="Pose rotation" min={-3600} max={3600} step={1} value={rotation} onChange={rotation => insert({ rotation })}/>
        <Vector title="Pose translation" step={.05} value={translation ?? [0,0,0]} onChange={translation => insert({ translation })}/>
        <Vector title="Pose scale" step={.05} value={scale ?? [1,1,1]} onChange={scale => insert({ scale })}/>
        <div className="actions">
          <button onClick={() => insert({})}><Diamond/>Key pose</button>
          <button disabled={!key} onClick={() => set({ keys: a.keys.filter(k => k !== key) })}><Trash2/>Remove</button>
        </div>
        <div className="pose-keys">{keys.map(k => <button key={k.time} aria-pressed={k === key} onClick={() => scrub(k.time)}>
          <Diamond size={11} fill="currentColor"/>{k.time}s</button>)}</div>
        <p>Adjust the local bone transform to add a key. Translation offsets the bind position. Scale multiplies the bind scale.</p>
      </>}
    </>}
  </>;
}
