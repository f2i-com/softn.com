import { useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { disposeObject, rigBounds, safeMipmaps, setWeight, triangulate, type Rig, type Vec3 } from '@softn/game';

export interface RigViewProps {
  rig: Rig;
  bone: number;
  end: 'head' | 'tail';
  paint: boolean;
  radius: number;
  value: number;
  select: (i: number, end: 'head' | 'tail') => void;
  move: (p: Vec3) => void;
  change: (rig: Rig) => void;
}

function mount(canvas: HTMLCanvasElement, live: MutableRefObject<RigViewProps>, available: (yes: boolean) => void) {
  const { mesh } = live.current.rig;
  const { span, center, box } = rigBounds(mesh);
  let renderer: THREE.WebGLRenderer;
  // The fields beside the view place, weight and bind the skeleton without it.
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); safeMipmaps(renderer.getContext()); }
  catch { available(false); return; }
  const lost = () => available(false), restored = () => { available(true); render(); };
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#202735');
  const camera = new THREE.PerspectiveCamera(38, 1, span * .001, span * 100);
  const orbit = new OrbitControls(camera, canvas);
  orbit.target.fromArray(center);
  camera.position.set(.37, .27, 1).setLength(2.2 * span).add(orbit.target);
  orbit.update();
  const transform = new TransformControls(camera, canvas);
  transform.setSize(.65);
  const pivot = new THREE.Object3D();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh.vertices.flat(), 3));
  geometry.setIndex(mesh.faces.flatMap(face => triangulate(mesh.vertices, face).flat()));
  const colors = new THREE.Float32BufferAttribute(new Float32Array(mesh.vertices.length * 3), 3);
  geometry.setAttribute('color', colors);
  geometry.computeVertexNormals();
  const surface = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  const wire = new THREE.LineSegments(new THREE.WireframeGeometry(geometry),
    new THREE.LineBasicMaterial({ color: '#c7deff', transparent: true, opacity: .23 }));
  const joints = new THREE.Group();
  const grid = new THREE.GridHelper(span * 4, 32, 0x516381, 0x354157);
  grid.position.set(center[0], box.min.y - span * .02, center[2]);
  scene.add(grid, surface, wire, joints, pivot, transform.getHelper());
  const ray = new THREE.Raycaster();
  const axis = new THREE.Vector3(0,1,0);
  const low = new THREE.Color('#264bb4'), mid = new THREE.Color('#4affdc'), hot = new THREE.Color('#ff7040');
  let pending = 0;
  function render() {
    if (!pending) pending = requestAnimationFrame(() => { pending = 0; renderer.render(scene, camera); });
  }
  function resize() {
    if (!canvas.clientHeight || !canvas.clientWidth) return;
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    render();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  orbit.addEventListener('change', render);
  transform.addEventListener('change', render);
  transform.addEventListener('dragging-changed', event => { orbit.enabled = !event.value; });
  transform.addEventListener('mouseUp', () => {
    live.current.move(pivot.position.toArray().map(v => +v.toFixed(5)) as Vec3);
  });
  function shade(rig: Rig) {
    const { bone, paint } = live.current;
    const c = new THREE.Color('#53658b');
    rig.weights.forEach((row, i) => {
      const w = row.find(([b]) => b === bone)?.[1] ?? 0;
      if (paint) c.copy(w < .5 ? low : mid).lerp(w < .5 ? mid : hot, w < .5 ? w * 2 : w * 2 - 1);
      colors.setXYZ(i, c.r, c.g, c.b);
    });
    colors.needsUpdate = true;
    render();
  }
  function update() {
    const { rig, bone, end, paint } = live.current;
    shade(rig);
    transform.detach();
    for (const child of [...joints.children]) disposeObject(child);
    if (paint) return;
    rig.bones.forEach(({ head, tail }, i) => {
      const a = new THREE.Vector3(...head), b = new THREE.Vector3(...tail);
      const dir = b.clone().sub(a);
      const length = dir.length();
      const r = Math.min(.055 * span, length * .15);
      const handle = (shape: THREE.BufferGeometry, p: THREE.Vector3, part: 'head' | 'tail') => {
        const color = i === bone ? '#78ffe0' : '#c5d2ee';
        const obj = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({
          color, depthTest: false, depthWrite: false, transparent: true, opacity: i === bone ? 1 : .8,
        }));
        obj.position.copy(p);
        obj.userData = { index: i, end: part };
        obj.renderOrder = i === bone ? 3 : 2;
        joints.add(obj);
        return obj;
      };
      const shaft = handle(new THREE.CylinderGeometry(.004 * span, r, length || .0001, 5), a.clone().lerp(b, .5), 'tail');
      if (length) shaft.quaternion.setFromUnitVectors(axis, dir.normalize());
      handle(new THREE.SphereGeometry(span * .021, 16, 10), a, 'head');
      handle(new THREE.SphereGeometry(span * .018, 16, 10), b, 'tail');
    });
    pivot.position.fromArray(rig.bones[bone][end]);
    transform.attach(pivot);
  }
  function aim(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(2 * (e.clientX - rect.left) / rect.width - 1,
      1 - 2 * (e.clientY - rect.top) / rect.height), camera);
  }
  let stroke: Rig | undefined;
  function paint(e: PointerEvent) {
    const { rig, bone, radius, value } = live.current;
    aim(e);
    const hit = ray.intersectObject(surface, false)[0];
    if (!hit) return;
    const weights = (stroke ?? rig).weights.slice();
    const v = new THREE.Vector3();
    let nearest = 0, distance = Infinity;
    const fallback = rig.bones[bone].parent >= 0 ? rig.bones[bone].parent : bone === 0 && rig.bones.length > 1 ? 1 : 0;
    mesh.vertices.forEach((p, i) => {
      const d = v.fromArray(p).distanceTo(hit.point);
      if (d < distance) { nearest = i; distance = d; }
      if (d <= radius * span) weights[i] = setWeight(weights[i], bone, value, fallback);
    });
    if (distance > radius * span) weights[nearest] = setWeight(weights[nearest], bone, value, fallback);
    stroke = { ...rig, weights };
    shade(stroke);
  }
  function down(e: PointerEvent) {
    if (e.button !== 0 || e.altKey) return;
    if (live.current.paint) {
      e.stopImmediatePropagation();
      canvas.setPointerCapture(e.pointerId);
      paint(e);
    } else if (!transform.axis) {
      aim(e);
      const hit = ray.intersectObjects(joints.children)[0]?.object;
      if (hit) live.current.select(hit.userData.index, hit.userData.end);
    }
  }
  function drag(e: PointerEvent) { if (stroke) paint(e); }
  function end() {
    if (stroke) live.current.change(stroke);
    stroke = undefined;
  }
  canvas.addEventListener('pointerdown', down, true);
  canvas.addEventListener('pointermove', drag);
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  resize();
  return { update, dispose() {
    observer.disconnect();
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', restored);
    canvas.removeEventListener('pointerdown', down, true);
    canvas.removeEventListener('pointermove', drag);
    canvas.removeEventListener('pointerup', end);
    canvas.removeEventListener('pointercancel', end);
    orbit.dispose();
    transform.detach();
    transform.getHelper().removeFromParent();
    transform.dispose();
    disposeObject(scene);
    renderer.dispose();
    renderer.forceContextLoss();
    cancelAnimationFrame(pending);
  } };
}

export function RigView(props: RigViewProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(props);
  const view = useRef<ReturnType<typeof mount>>();
  const [shown, setLive] = useState(true);
  useLayoutEffect(() => {
    view.current = mount(canvas.current!, live, setLive);
    return () => view.current?.dispose();
  }, []);
  useLayoutEffect(() => {
    live.current = props;
    view.current?.update();
  }, [props]);
  return <div className="dialog-view">
    <canvas ref={canvas} aria-label="Rig viewport"/>
    {!shown && <p className="no-preview">No 3D preview in this browser. Use the fields to edit and bind the rig.</p>}
    {shown && <p className="dialog-note">{props.paint ? 'Paint on the mesh · Alt-drag to orbit' :
      'Pick a joint or drag the axes · Drag empty space to orbit · Scroll to zoom'}</p>}
  </div>;
}
