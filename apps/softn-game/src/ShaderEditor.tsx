import { useLayoutEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Check, RefreshCw } from 'lucide-react';
import { createModel, createShader, defaultProgram, disposeObject, safeMipmaps, shaderSamplers, validateShader,
  renderGameFrame, disposeGameRenderer,
  type GameNode, type ShaderProgram, type SurfaceShader } from '@softn/game';
import { StudioDialog } from './StudioDialog';
import { TextureField } from './TextureField';
import './program.css';

// A contrasting studio wall makes the displacement at glass edges readable,
// even in a preview containing only a single unlit object.
function previewWall() {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0,0,0,480);
  sky.addColorStop(0,'#172843');
  sky.addColorStop(.6,'#53738a');
  sky.addColorStop(.6,'#263047');
  sky.addColorStop(1,'#121c33');
  ctx.fillStyle = sky;
  ctx.fillRect(0,0,640,480);
  for (let i=0; i<10; i++) {
    const x = i*70-12;
    ctx.fillStyle = i%3 === 0 ? '#f6aa69' : '#a7d7d9';
    ctx.fillRect(x,0,i%3 === 0 ? 12 : 5,288);
    ctx.fillStyle = '#19293d';
    ctx.fillRect(x+15,0,20,288);
  }
  ctx.fillStyle = '#e7dcc5';
  ctx.fillRect(0,282,640,6);
  const wall = new THREE.CanvasTexture(canvas);
  wall.colorSpace = THREE.SRGBColorSpace;
  return wall;
}

export const noPreview = 'No 3D preview in this browser. You can still edit and apply.';

/** Without WebGL the dialogs still edit, check and apply. Only the picture is
 * missing, and `available` says so whenever the browser takes the context away. */
export function mountShaderPreview(canvas: HTMLCanvasElement, node: GameNode, available: (yes: boolean) => void) {
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, canvas }); safeMipmaps(renderer.getContext()); }
  catch {
    available(false);
    return { compile(shader: SurfaceShader) { validateShader(shader); }, dispose() {} };
  }
  const lost = () => available(false), restored = () => available(true);
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  const camera = new THREE.PerspectiveCamera(38, 1, .001, 50000);
  const controls = new OrbitControls(camera, canvas);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const scene = new THREE.Scene();
  const background = new THREE.Color('#202735');
  let wall: THREE.CanvasTexture | undefined;
  scene.background = background;
  const resize = () => {
    if (!canvas.clientHeight || !canvas.clientWidth) return;
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  let frame = 0;
  let current: THREE.Object3D | undefined;
  let framed: GameNode | undefined;
  let speed = 1;
  function animate(ms: number) {
    current?.traverse(obj => {
      if (obj instanceof THREE.Mesh && obj.material.uniforms?.time) obj.material.uniforms.time.value = speed * ms / 1000;
    });
    renderGameFrame(renderer, scene, camera);
    frame = requestAnimationFrame(animate);
  }
  frame = requestAnimationFrame(animate);
  function compile(shader: SurfaceShader, target: GameNode = node) {
    validateShader(shader);
    const trial = createModel({ ...target, position: [0,0,0], rotation: [0,0,0], hidden: false, shader });
    if (framed !== target) {
      const bounds = new THREE.Box3().setFromObject(trial);
      const size = bounds.getSize(new THREE.Vector3());
      bounds.getCenter(controls.target);
      camera.position.set(.52,.42,1).setLength(size.length() * 1.35).add(controls.target);
      controls.update();
      framed = target;
    }
    const errors: string[] = [];
    renderer.debug.onShaderError = (gl, program, vs, fs) => {
      for (const [label, obj] of [['Vertex', vs], ['Fragment', fs]] as const) {
        if (!gl.getShaderParameter(obj, gl.COMPILE_STATUS)) {
          const full = gl.getShaderSource(obj) ?? '';
          const lines = shader.program![label === 'Vertex' ? 'vertex' : 'fragment'].split('\n').length;
          const offset = full.split('\n').length - lines;
          const msg = (gl.getShaderInfoLog(obj) || 'Could not compile.').replace(/ERROR: 0:(\d+):/g,
            (_, line) => 'Line ' + Math.max(1, Number(line) - offset) + ' ·');
          errors.push(label + '\n' + msg);
        }
      }
      if (!errors.length) errors.push('Linker\n' + (gl.getProgramInfoLog(program) || 'Could not link shaders.'));
    };
    if (current) scene.remove(current);
    scene.add(trial);
    const previous = scene.background;
    scene.background = shader.program?.sceneColor ? (wall ??= previewWall()) : background;
    try {
      renderGameFrame(renderer, scene, camera);
      // A lost context fails every program, including the good ones.
      if (errors.length && !renderer.getContext().isContextLost()) throw new Error(errors.join('\n'));
    } catch (e) {
      scene.background = previous;
      disposeObject(trial);
      if (current) scene.add(current);
      throw e;
    } finally { renderer.debug.onShaderError = null; }
    if (current) disposeObject(current);
    current = trial;
    speed = shader.speed;
  }
  return { compile, dispose() {
    cancelAnimationFrame(frame);
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', restored);
    observer.disconnect();
    controls.dispose();
    disposeObject(scene);
    wall?.dispose();
    disposeGameRenderer(renderer);
    renderer.forceContextLoss();
  } };
}

export function ShaderEditor({ node, apply, cancel }: {
  node: GameNode; apply: (shader: SurfaceShader) => void; cancel: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [slot, setSlot] = useState(0);
  const preview = useRef<ReturnType<typeof mountShaderPreview>>();
  const [tab, select] = useState<'vertex'|'fragment'|'uniforms'>('fragment');
  const [program, setProgram] = useState(() => node.shader?.program ?? defaultProgram());
  const [uniforms, setUniforms] = useState(() => JSON.stringify(program.uniforms, null, 2));
  const [issue, report] = useState('');
  const [dirty, mark] = useState(false);
  const [live, setLive] = useState(true);
  const update = (patch: Partial<ShaderProgram>) => { setProgram({ ...program, ...patch }); mark(true); };
  function check(save: boolean) {
    try {
      const surface: SurfaceShader = { ...createShader('Program'), accent: node.shader?.accent ?? '#52ffff',
        speed: node.shader?.speed ?? 1, strength: node.shader?.strength ?? .7,
        program: { ...program, uniforms: JSON.parse(uniforms) } };
      preview.current!.compile(surface);
      report('');
      mark(false);
      if (save) apply(surface);
    } catch (e) { report(e instanceof Error ? e.message : String(e)); }
  }
  useLayoutEffect(() => {
    preview.current = mountShaderPreview(canvas.current!, node, setLive);
    const surface = node.shader?.program ? node.shader : createShader('Program');
    try { preview.current.compile(surface); }
    catch (e) { report(e instanceof Error ? e.message : String(e)); }
    return () => preview.current?.dispose();
  }, [node]);
  const code = tab === 'uniforms' ? uniforms : program[tab];
  return <StudioDialog title={'GLSL · ' + node.name} cancel={cancel} className="program-editor" actions={<>
    <button title="Compile and link (Ctrl+Enter)" onClick={() => check(false)}><RefreshCw/>Compile</button>
    <button className="play" onClick={() => check(true)}><Check/>Apply program</button>
  </>}>
    <div className="dialog-body">
      <div className="source-pane">
        <div className="bar">{(['vertex','fragment','uniforms'] as const).map(name =>
          <button key={name} aria-pressed={tab === name} onClick={() => select(name)}>{name[0].toUpperCase()+name.slice(1)}</button>)}
        </div>
        <textarea aria-label={tab + ' source'} key={tab} wrap="off" spellCheck={false} maxLength={65536}
          value={code} onChange={e => {
            if (tab === 'uniforms') { setUniforms(e.target.value); mark(true); }
            else update({ [tab]: e.target.value });
          }} onKeyDown={e => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); check(false); }
          }}/>
        <div className={'compiler-output' + (issue ? ' issue' : '')} aria-live="polite">
          {issue || (dirty ? 'Changes pending · Ctrl + Enter to ' + (live ? 'preview' : 'check') :
            live ? 'Compiled and linked · WebGL 2' : 'Not compiled · Play reports GLSL errors')}
        </div>
      </div>
      <aside>
        <div className="shader-preview"><canvas aria-label="Shader preview" ref={canvas}/>
          {!live && <p className="no-preview">{noPreview}</p>}</div>
        <div className="fields">
          {node.shader?.graph && <p className="issue">Applying raw GLSL detaches this material from its node graph. Close to keep editing the graph.</p>}
          <label className="field"><span>Syntax</span>
            <select aria-label="GLSL version" value={program.glsl3 ? '3' : '1'}
              onChange={e => update({ glsl3: e.target.value === '3' })}>
              <option value="3">GLSL ES 3.00</option><option value="1">Compatibility</option>
            </select>
          </label>
          <div className="surface-flags">
            <label><input type="checkbox" checked={!!program.transparent} onChange={e => update({ transparent: e.target.checked })}/> Blend</label>
            <label><input type="checkbox" checked={program.depthWrite ?? true} onChange={e => update({ depthWrite: e.target.checked })}/> Depth write</label>
            <label><input type="checkbox" checked={!!program.wireframe} onChange={e => update({ wireframe: e.target.checked })}/> Wire</label>
          </div>
          <label><input type="checkbox" checked={!!program.sceneLights}
            onChange={e => update({ sceneLights:e.target.checked })}/> Scene lights and fog uniforms</label>
          <label><input type="checkbox" checked={!!program.sceneColor}
            onChange={e => update({ sceneColor:e.target.checked })}/> Sample scene colour</label>
          {program.sceneColor && <p>Declare <code>sampler2D softnSceneColor</code>, <code>vec2 softnViewport</code> and <code>float softnSceneReady</code> as uniforms. Sample at <code>gl_FragCoord.xy / softnViewport</code> when ready.</p>}
          <TextureField program={program} slot={slot} select={setSlot} change={update} report={report}/>
          <p>Declare <code>uniform sampler2D {shaderSamplers[slot]};</code> for this image (up to 512 px). Drag the preview to orbit.</p>
          <h3>Shader inputs</h3>
          <p>Three.js supplies position, normal, uv and transform matrices. Declare <code>float time, strength</code> or <code>vec3 pigment, accent</code> as uniforms to use the material controls.</p>
          <p>Use the Uniforms tab for JSON values. Numbers, booleans, hex colours and 2–4 component arrays map to GLSL inputs.</p>
          <button onClick={() => { const p = defaultProgram(); setProgram(p); setUniforms(JSON.stringify(p.uniforms,null,2)); mark(true); }}>Restore example</button>
        </div>
      </aside>
    </div>
  </StudioDialog>;
}
