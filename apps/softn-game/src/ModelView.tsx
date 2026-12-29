import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { disposeGameRenderer, disposeModel, safeMipmaps } from '@softn/game';

type Boxed = { part: THREE.Object3D; box: THREE.Box3; home: THREE.Vector3 };

/** The things a model file holds: what lies directly under its scene, or under the one group that is there. */
export function modelParts(scene: THREE.Object3D): Boxed[] {
  let root = scene;
  while (root.children.length === 1 && !(root.children[0] instanceof THREE.Mesh) && root.children[0].children.length) root = root.children[0];
  root.updateWorldMatrix(true, true);
  return root.children.map(part => ({ part, box: new THREE.Box3().setFromObject(part), home: part.position.clone() }))
    .filter(({ box }) => !box.isEmpty());
}

/** Many games keep all their models in one file, each at the same place. Those are shown beside each other. */
export function lieOnTopOfEachOther(parts: Boxed[]) {
  return parts.length > 2 && parts.filter((one, i) => i && one.box.intersectsBox(parts[i - 1].box)).length > parts.length / 2;
}

/** The parts of a whole world are specks when they are all in view. The one with the most to see in it, then. */
export function densestOfFar(parts: Boxed[]) {
  if (parts.length < 3) return -1;
  const long = ({ box }: Boxed) => box.getSize(new THREE.Vector3()).length() || 1e-6, whole = new THREE.Box3();
  for (const one of parts) whole.union(one.box);
  const sizes = parts.map(long), usual = [...sizes].sort((a, b) => a - b)[parts.length >> 1];
  if (usual > whole.getSize(new THREE.Vector3()).length() * .08) return -1;
  const rich = parts.map((one, i) => triangles(one.part) / sizes[i] * (triangles(one.part) > 300 ? 1 : .01));
  return rich.indexOf(Math.max(...rich));
}

/** Put the parts in rows, tallest rows at the back, each on the ground with room around it. */
export function sideBySide(parts: Boxed[]) {
  const sized = parts.map(one => ({ ...one, size: one.box.getSize(new THREE.Vector3()) })).sort((a, b) => b.size.y - a.size.y);
  const width = Math.sqrt(sized.reduce((sum, { size }) => sum + (size.x + 1e-6) * (size.z + 1e-6) * 2.2, 0)) * 1.25;
  let x = 0, z = 0, deep = 0;
  for (const { part, box, home, size } of sized) {
    const room = Math.max(size.x, size.z) * .18;
    if (x && x + size.x > width) { x = 0; z += deep; deep = 0; }
    // The file may have turned or scaled the group around its parts.
    const move = new THREE.Vector3(x - box.min.x, -box.min.y, z - box.min.z);
    part.position.copy(home).add(part.parent ? move.applyMatrix3(new THREE.Matrix3().setFromMatrix4(part.parent.matrixWorld).invert()) : move);
    x += size.x + room;
    deep = Math.max(deep, size.z + room);
  }
}

const triangles = (part: THREE.Object3D) => {
  let count = 0;
  part.traverse(mesh => { if (mesh instanceof THREE.Mesh) count += (mesh.geometry.index ?? mesh.geometry.attributes.position).count / 3; });
  return Math.round(count);
};

/** Read a .glb without letting it fetch anything: what it holds comes as data or as a blob of its own. */
export function readModel(bytes: Uint8Array) {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(url => {
    if (/^(?:data|blob):/.test(url)) return url;
    throw new Error('This model needs the file ' + url + '.');
  });
  return new GLTFLoader(manager).parseAsync(bytes.slice().buffer as ArrayBuffer, '');
}

/** A model file to look at from all sides, whole or one part at a time. */
export default function ModelView({ name, content, facts, failed }: { name: string; content: Uint8Array; facts: (text: string) => void; failed: (why: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), stage = useRef<{ show: (part: string) => void; play: (clip: string) => void }>();
  const [parts, setParts] = useState<{ names: string[]; heap: boolean }>(), [clips, setClips] = useState<string[]>([]);
  const [part, setPart] = useState(''), [clip, setClip] = useState('');
  const told = useRef({ facts, failed });
  told.current = { facts, failed };
  useEffect(() => {
    let renderer: THREE.WebGLRenderer;
    const element = canvas.current!;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, canvas: element }); safeMipmaps(renderer.getContext()); }
    catch { told.current.failed('No 3D preview in this browser.'); return; }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.toneMapping = THREE.NeutralToneMapping;
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, .01, 1000), controls = new OrbitControls(camera, element), sun = new THREE.DirectionalLight('#fff4e4', 2.6);
    scene.background = new THREE.Color('#262d38');
    scene.add(new THREE.HemisphereLight('#dfeaff', '#6d655c', 1.9), sun, sun.target);
    let gone = false, frame = 0, model: THREE.Group | undefined, all: Boxed[] = [], mixer: THREE.AnimationMixer | undefined, last = 0, moving = false;
    // A still model costs nothing while nobody turns it.
    const draw = (now: number) => {
      frame = 0;
      if (moving) { mixer!.update(Math.min(.1, last ? (now - last) / 1000 : 0)); last = now; ask(); }
      renderer.render(scene, camera);
    };
    const ask = () => { frame ||= requestAnimationFrame(draw); };
    const fit = () => {
      if (!element.clientWidth || !element.clientHeight) return;
      renderer.setSize(element.clientWidth, element.clientHeight, false);
      camera.aspect = element.clientWidth / element.clientHeight;
      camera.updateProjectionMatrix();
      ask();
    };
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    controls.addEventListener('change', ask);
    fit();
    readModel(content).then(gltf => {
      if (gone) { disposeModel(gltf.scene); return; }
      model = gltf.scene;
      scene.add(model);
      all = modelParts(model);
      const heap = lieOnTopOfEachOther(all), label = (one: Boxed, i: number) => one.part.name || 'Part ' + (i + 1);
      const show = (wanted: string) => {
        for (const one of all) { one.part.position.copy(one.home); one.part.visible = !/^\d+$/.test(wanted) || one === all[Number(wanted)]; }
        if (wanted === 'rows') sideBySide(all);
        model!.updateWorldMatrix(true, true);
        const box = new THREE.Box3();
        for (const one of all) if (one.part.visible) box.expandByObject(one.part);
        const size = Math.max(1e-4, box.getSize(new THREE.Vector3()).length());
        box.getCenter(controls.target);
        sun.target.position.copy(controls.target);
        sun.position.set(.55, 1, .7).multiplyScalar(size).add(controls.target);
        camera.near = size / 500; camera.far = size * 12;
        camera.position.set(.62, .5, 1).setLength(size * (wanted === 'rows' ? 1.25 : 1.6)).add(controls.target);
        camera.updateProjectionMatrix();
        controls.update();
        const seen = all.filter(one => one.part.visible);
        const count = seen.reduce((sum, one) => sum + triangles(one.part), 0);
        told.current.facts((seen.length === 1 ? '' : seen.length + ' parts, ') + count.toLocaleString('en') + (count === 1 ? ' triangle' : ' triangles'));
        ask();
      };
      mixer = new THREE.AnimationMixer(model);
      stage.current = { show, play(wanted) {
        mixer!.stopAllAction();
        const chosen = gltf.animations[Number(wanted)];
        moving = wanted !== '' && !!chosen;
        last = 0;
        if (moving) mixer!.clipAction(chosen).play();
        ask();
      } };
      setClips(gltf.animations.map((one, i) => one.name || 'Animation ' + (i + 1)));
      setClip('');
      setParts({ names: all.map(label), heap });
      const far = heap ? -1 : densestOfFar(all), first = heap ? 'rows' : far < 0 ? 'all' : String(far);
      setPart(first);
      show(first);
    }).catch(error => { if (!gone) told.current.failed(error instanceof Error ? error.message : String(error)); });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      stage.current = undefined;
      observer.disconnect();
      controls.dispose();
      if (model) disposeModel(model);
      disposeGameRenderer(renderer);
      renderer.forceContextLoss();
    };
  }, [content]);
  const listed = useMemo(() => parts?.names.map((label, i) => ({ label, i })).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })) ?? [], [parts]);
  return <div className="model-view">
    <canvas ref={canvas} role="img" aria-label={'Model ' + name}/>
    {(listed.length > 1 || clips.length > 0) && <div className="model-tools">
      {listed.length > 1 && <select aria-label="Part to show" value={part} onChange={e => { setPart(e.target.value); stage.current?.show(e.target.value); }}>
        {parts!.heap && <option value="rows">All, side by side</option>}
        <option value="all">All{parts!.heap ? ', where the file puts them' : ' parts'}</option>
        {listed.map(({ label, i }) => <option key={i} value={i}>{label}</option>)}
      </select>}
      {clips.length > 0 && <select aria-label="Animation to play" value={clip} onChange={e => { setClip(e.target.value); stage.current?.play(e.target.value); }}>
        <option value="">Standing still</option>{clips.map((label, i) => <option key={i} value={i}>{label}</option>)}
      </select>}
    </div>}
  </div>;
}
