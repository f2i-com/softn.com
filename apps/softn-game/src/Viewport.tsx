import { useLayoutEffect, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { partColors } from './ColliderFields';
import { navigationOverlay } from './NavigationFields';
import { updateMotionPreview } from './motionPreview';
import { viewportFrames } from './viewportFrames';
import { browserBlocked, initialProfile, retryProfile, startViewport, type Failure, type GraphicsState, type ViewportLifetime } from './viewportGraphics';
import { previewGraphics } from './previewGraphics';
import { SceneMap } from './SceneMap';
import { createGameCamera } from '@softn/game';
import type { LightHandle } from './LightingFields';
import { applyTransform, disposeObject, frameCamera, GameScene, meshGeometry, polygonAt,
  sculptTerrain, terrainHeight, updateTerrain, renderGameFrame,
  type GameNode, type GameProject, type TerrainBrush, type TerrainData, type Vec3 } from '@softn/game';

export type Tool = 'select' | 'translate' | 'rotate' | 'scale';
export type View = 'Perspective' | 'Top' | 'Front' | 'Right' | 'Focus' | 'Game camera' | 'Save camera';
interface Props {
  project: GameProject;
  graphics: GraphicsState;
  setGraphics(state: GraphicsState): void;
  selected?: GameNode;
  onSelect: (id?: string) => void;
  onTransform: (change: Partial<GameNode>) => void;
  onCamera: (pose: GameProject['camera']) => void;
  onViewCamera: () => void;
  handle?: LightHandle;
  moveLight: (lamp: LightHandle, position: Vec3) => boolean;
  tool: Tool;
  grid: boolean;
  snap: boolean;
  face: number | null;
  brush: TerrainBrush | null;
  setFace: (index: number) => void;
  view: MutableRefObject<((name: View) => void) | null>;
}

const rounded = (v: number) => Math.round(v * 1000) / 1000;
const vec = (v: THREE.Vector3) => v.toArray().map(rounded) as Vec3;

function colliderOutlines(node: GameNode, object: THREE.Object3D) {
  const group = new THREE.Group();
  group.position.copy(object.position);
  if (node.role !== 'player') group.quaternion.copy(object.quaternion);
  node.body?.colliders?.forEach((part,i) => {
    const geometry = part.shape === 'box' ? new THREE.BoxGeometry(...part.size)
      : part.shape === 'sphere' ? new THREE.SphereGeometry(part.radius, 12, 8)
        : new THREE.CapsuleGeometry(part.radius, part.height - 2 * part.radius, 4, 12);
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geometry),
      new THREE.LineBasicMaterial({ color: partColors[i], transparent: true, opacity: .85, depthTest: false, depthWrite: false }));
    geometry.dispose();
    lines.renderOrder = 8;
    if (part.offset) lines.position.fromArray(part.offset);
    if (part.rotation) {
      const [x,y,z] = part.rotation.map(THREE.MathUtils.degToRad);
      lines.rotation.set(x,y,z);
    }
    group.add(lines);
  });
  return group;
}

// Screen-space line width stays readable at grazing angles and while zooming.
function groundGrid() {
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(320, 320), new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 ground;
      void main() {
        ground = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 ground;
      void main() {
        vec2 pixel = max(fwidth(ground), vec2(0.0001));
        vec2 line = abs(fract(ground - 0.5) - 0.5) / pixel;
        float edge = 1.0 - smoothstep(0.0, 1.1, min(line.x, line.y));
        float fade = 1.0 - smoothstep(5.0, 35.0, length(ground));
        gl_FragColor = vec4(0.45, 0.52, 0.66, 0.23 * edge * fade);
      }`,
  }));
  grid.rotation.x = -Math.PI / 2;
  return grid;
}

// Static scenes draw only on changes. Animated assets request the next frame.
function mountViewport(canvas: HTMLCanvasElement, props: MutableRefObject<Props>, compass: SVGSVGElement,
  { renderer, profile, cleanup, fail }: ViewportLifetime) {
  const frames = viewportFrames(now => {
    try { return draw(now); }
    catch (error) { fail('frame', error); return false; }
  }, profile === 'standard' ? 0 : 1000 / 30);
  cleanup(frames.dispose);
  const render = frames.request;
  let startTime = performance.now();
  let previousAnimation = props.current.selected?.animation;
  let previousMotion = props.current.project.motion;
  let previousLayers = props.current.project.motionLayers;
  let previousEmitters = new Map(props.current.project.nodes.map(n => [n.id,n.particles]));
  const preview = (project: GameProject) => profile === 'standard' ? project : previewGraphics(project);
  // A large glTF scene can resolve hundreds of models together. Recompute
  // selection bounds once before drawing, not once for every model.
  let modelsChanged = false;
  const world = new GameScene(preview(props.current.project), () => {
    modelsChanged = true;
    render();
  });
  cleanup(() => world.dispose());
  const { scene, objects } = world;
  let camera = createGameCamera();
  let lastCamera = props.current.project.camera;
  const controls = new TransformControls(camera, canvas);
  cleanup(() => {
    controls.getHelper().removeFromParent();
    controls.dispose();
  });
  controls.setSize(0.83);
  const orbit = new OrbitControls(camera, canvas);
  cleanup(() => orbit.dispose());
  orbit.minDistance = 0.6;
  orbit.maxDistance = 150;
  orbit.zoomToCursor = true;
  const grid = groundGrid();
  const selection = new THREE.Group();
  scene.add(grid, selection, controls.getHelper());
  const ray = new THREE.Raycaster();
  const offset = new THREE.Vector3();
  const axes = [new THREE.Vector3(1,0,0), new THREE.Vector3(0,1,0), new THREE.Vector3(0,0,1)];
  const drawCompass = () => {
    const inverse = camera.quaternion.clone().invert();
    axes.forEach((axis, i) => {
      const { x, y } = axis.clone().applyQuaternion(inverse).multiplyScalar(26);
      const group = compass.children[i];
      group.children[0].setAttribute('x2', String(x));
      group.children[0].setAttribute('y2', String(-y));
      group.children[1].setAttribute('transform', 'translate(' + x + ' ' + (-y) + ')');
    });
  };
  function draw(now: number) {
    if (modelsChanged) syncScene();
    drawCompass();
    world.updateEffects(profile === 'software' ? 0 : Math.max(0, now - startTime) / 1000,camera);
    const motion = props.current.project.motion;
    if (motion) updateMotionPreview(world,motion);
    for (const { id,graph } of props.current.project.motionLayers ?? []) {
      updateMotionPreview(world,graph,id);
    }
    if (profile === 'software') {
      renderer.render(scene, camera);
      return false;
    }
    renderGameFrame(renderer, scene, camera);
    return world.animated;
  }

  let manual = false;
  function view(name: View) {
    if (name === 'Save camera') {
      props.current.onCamera({ position: vec(camera.position), target: vec(orbit.target), up:vec(camera.up),
        ...camera instanceof THREE.OrthographicCamera ? { orthoHeight:(camera.top-camera.bottom)/camera.zoom } : { fov:camera.fov } });
      return;
    }
    const selected = props.current.selected;
    const object = selected && objects.get(selected.id);
    if (name === 'Focus' && object) {
      const bounds = new THREE.Box3().setFromObject(object);
      if (bounds.isEmpty()) return;
      offset.copy(camera.position).sub(orbit.target);
      bounds.getCenter(orbit.target);
      const size = bounds.getSize(new THREE.Vector3());
      camera.position.copy(orbit.target).add(offset.setLength(Math.max(size.x / camera.aspect, size.y, size.z, 0.2) * 3.3));
    } else {
      const pose = name === 'Game camera' ? props.current.project.camera : undefined;
      if (!!pose?.orthoHeight !== (camera instanceof THREE.OrthographicCamera)) {
        const aspect = camera.aspect;
        camera = createGameCamera(pose);
        camera.aspect = aspect;
        orbit.object = camera;
        controls.camera = camera;
      }
      camera.zoom = 1;
      if (pose) orbit.target.set(...pose.target);
      else orbit.target.set(0, 0.3, 0);
      frameCamera(camera, camera.aspect, pose);
      const distance = camera.position.length();
      if (name === 'Top') camera.position.set(0, distance, 0.001);
      if (name === 'Front') camera.position.set(0, 0.3, distance);
      if (name === 'Right') camera.position.set(distance, 0.3, 0);
    }
    manual = name !== 'Perspective';
    orbit.update();
    render();
  }
  props.current.view.current = view;
  const viewRef = props.current.view;
  cleanup(() => { viewRef.current = null; });
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (w < 1 || h < 1) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    if (camera instanceof THREE.OrthographicCamera) {
      camera.right = camera.top * camera.aspect;
      camera.left = -camera.right;
    }
    camera.updateProjectionMatrix();
    if (!manual) view('Perspective');
    render();
  }
  const observer = new ResizeObserver(() => {
    try { resize(); }
    catch (error) { fail('frame', error); }
  });
  cleanup(() => observer.disconnect());
  observer.observe(canvas);
  orbit.addEventListener('change', render);
  orbit.addEventListener('start', () => { manual = true; });
  controls.addEventListener('change', render);
  controls.addEventListener('dragging-changed', event => {
    orbit.enabled = !event.value;
    selection.visible = !event.value;
  });
  controls.addEventListener('mouseUp', () => {
    const obj = controls.object;
    const handle = props.current.handle;
    if (obj && handle && !props.current.selected) {
      if (!props.current.moveLight(handle,vec(obj.position.clampScalar(-10000,10000)))) update();
      return;
    }
    const selected = props.current.selected;
    if (!obj || !selected) return;
    const rotation: Vec3 = selected.terrain
      ? [0, rounded(2 * Math.atan2(obj.quaternion.y, obj.quaternion.w) * 180 / Math.PI), 0]
      : vec(new THREE.Vector3(obj.rotation.x, obj.rotation.y, obj.rotation.z).multiplyScalar(180 / Math.PI));
    const patch = {
      position: vec(obj.position.clampScalar(-10000, 10000)),
      scale: vec(obj.scale.clampScalar(0.01, 100)), rotation,
    };
    applyTransform(obj, { ...selected, ...patch });
    props.current.onTransform(patch);
  });

  let start: THREE.Vector2 | undefined;
  function aim(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((e.clientY - rect.top) / rect.height) * 2,
    ), camera);
  }

  const outline = new THREE.LineLoop(new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false, transparent: true }));
  const points = new THREE.BufferAttribute(new Float32Array(96 * 3), 3);
  outline.geometry.setAttribute('position', points);
  outline.frustumCulled = false;
  outline.renderOrder = 10;
  outline.visible = false;
  scene.add(outline);
  let stroke: {
    pointer: number; node: GameNode; mesh: THREE.Mesh; terrain: TerrainData;
    target: number; last: THREE.Vector3;
  } | undefined;

  function hideBrush() {
    if (outline.visible) {
      outline.visible = false;
      render();
    }
  }
  function paint(e: PointerEvent) {
    const { brush, selected } = props.current;
    if (!brush || !selected?.terrain || (stroke && e.pointerId !== stroke.pointer)) return;
    const down = e.type === 'pointerdown';
    const mesh = objects.get(selected.id);
    if (!(mesh instanceof THREE.Mesh) || !mesh.visible ||
        (!stroke && (e.altKey || (down ? e.button !== 0 : !!e.buttons)))) return hideBrush();
    aim(e);
    const hit = ray.intersectObject(mesh, false)[0];
    if (!hit) return hideBrush();
    const point = mesh.worldToLocal(hit.point);
    let data = stroke?.terrain ?? selected.terrain;
    if (down && !stroke) {
      // Capture before OrbitControls sees this press. Alt-drag still orbits.
      e.stopImmediatePropagation();
      canvas.setPointerCapture(e.pointerId);
      start = undefined;
      const target = point.y;
      data = sculptTerrain(data, brush, point.x, point.z, target);
      stroke = { pointer: e.pointerId, node: selected, mesh, terrain: data, target, last: point };
      updateTerrain(mesh, data, selected.color);
    } else if (stroke) {
      // Space stamps by distance rather than input event rate.
      const { last, target } = stroke;
      const spacing = Math.max(data.size / data.resolution * .33, brush.radius * .22);
      const distance = Math.hypot(point.x - last.x, point.z - last.z);
      const steps = Math.floor(distance / spacing);
      if (steps) {
        const dx = (point.x - last.x) * spacing / distance;
        const dz = (point.z - last.z) * spacing / distance;
        for (let i = 0; i < steps; i++) {
          last.x += dx;
          last.z += dz;
          data = sculptTerrain(data, brush, last.x, last.z, target);
        }
        stroke.terrain = data;
        updateTerrain(mesh, data, selected.color);
      }
    }
    outline.visible = true;
    outline.material.color.set(brush.mode === 'lower' ? 0xffb1af : 0xffffff);
    for (let i = 0; i < points.count; i++) {
      const a = 2 * Math.PI * i / points.count;
      const x = point.x + brush.radius * Math.cos(a), z = point.z + brush.radius * Math.sin(a);
      offset.set(x, terrainHeight(data, x, z), z).applyMatrix4(mesh.matrixWorld);
      points.setXYZ(i, offset.x, offset.y, offset.z);
    }
    points.needsUpdate = true;
    render();
  }
  function finishStroke(e?: PointerEvent) {
    if (!stroke || (e && stroke.pointer !== e.pointerId)) return;
    const { pointer, node, mesh, terrain } = stroke;
    stroke = undefined;
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    if (e?.type === 'pointerup') {
      if (terrain.heights.some((h, i) => h !== node.terrain!.heights[i])) props.current.onTransform({ terrain });
    } else {
      updateTerrain(mesh, node.terrain!, node.color);
      hideBrush();
      render();
    }
  }
  function down(e: PointerEvent) {
    start = e.button === 0 && !controls.dragging ? new THREE.Vector2(e.clientX, e.clientY) : undefined;
  }
  function up(e: PointerEvent) {
    if (!start || start.distanceTo(new THREE.Vector2(e.clientX, e.clientY)) > 4) return;
    aim(e);
    const { face, selected, onSelect, setFace } = props.current;
    const targets = Array.from(objects.values()).filter(o => o.visible && (face === null || o.userData.nodeId === selected?.id));
    const hit = ray.intersectObjects(targets, true)[0];
    if (face !== null) {
      if (hit && hit.object instanceof THREE.Mesh && hit.faceIndex != null) {
        const index = polygonAt(hit.object.geometry, hit.faceIndex);
        if (index >= 0) setFace(index);
      }
      return;
    }
    let root = hit?.object;
    while (root?.parent && root.parent !== scene) root = root.parent;
    onSelect(root?.userData.nodeId);
  }
  canvas.addEventListener('pointerdown', paint, true);
  canvas.addEventListener('pointermove', paint);
  canvas.addEventListener('pointerleave', hideBrush);
  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);
  canvas.addEventListener('lostpointercapture', finishStroke);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointerup', up);
  cleanup(() => {
    canvas.removeEventListener('pointerdown', paint, true);
    canvas.removeEventListener('pointermove', paint);
    canvas.removeEventListener('pointerleave', hideBrush);
    canvas.removeEventListener('pointerup', finishStroke);
    canvas.removeEventListener('pointercancel', finishStroke);
    canvas.removeEventListener('lostpointercapture', finishStroke);
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointerup', up);
  });

  let priorView: { position: THREE.Vector3; target: THREE.Vector3; manual: boolean } | undefined;
  function update() {
    try { syncScene(); }
    catch (error) { fail('scene', error); }
  }
  function syncScene() {
    modelsChanged = false;
    const { project, selected, tool, face, brush, grid: showGrid, snap } = props.current;
    if (selected?.animation !== previousAnimation || project.motion !== previousMotion || project.motionLayers !== previousLayers ||
        project.nodes.some(n => previousEmitters.get(n.id) !== n.particles)) {
      previousMotion = project.motion;
      previousLayers = project.motionLayers;
      previousAnimation = selected?.animation;
      startTime = performance.now();
    }
    previousEmitters = new Map(project.nodes.map(n => [n.id,n.particles]));
    const sculpting = !!brush && !!selected?.terrain && !selected.hidden;
    if (!sculpting || stroke?.node !== selected) {
      finishStroke();
      hideBrush();
    }
    canvas.style.cursor = sculpting ? 'crosshair' : '';
    controls.detach();
    for (const child of [...selection.children]) disposeObject(child);
    // Undo face-isolation before sampling keyed visibility.
    for (const node of project.nodes) {
      const object = objects.get(node.id);
      if (object) object.visible = !node.hidden;
    }
    world.sync(preview(face!==null && selected?.mesh && project.landscape ? {...project,landscape:undefined} : project));
    if (lastCamera !== project.camera) {
      lastCamera = project.camera;
      if (lastCamera) { view('Game camera'); props.current.onViewCamera(); }
      else view('Perspective');
    }
    grid.visible = showGrid;
    const obj = selected && objects.get(selected.id);
    const editing = face !== null && obj?.visible && selected?.mesh?.faces[face];
    if(!editing && project.navigation?.show)selection.add(navigationOverlay(project));
    // Isolate the edited mesh. Other objects shouldn't block a face pick.
    if (editing) for (const node of project.nodes) objects.get(node.id)!.visible = !node.hidden && node === selected;
    if (editing && !priorView) {
      priorView = { position: camera.position.clone(), target: orbit.target.clone(), manual };
      view('Focus');
    } else if (!editing && priorView) {
      camera.position.copy(priorView.position);
      orbit.target.copy(priorView.target);
      manual = priorView.manual;
      priorView = undefined;
      orbit.update();
    }
    grid.position.y = editing ? new THREE.Box3().setFromObject(obj!).min.y - 0.02 :
      project.nodes.some(n => n.kind === 'island' && !n.hidden) ? -2.85 : -0.005;
    if (!editing && project.landscape) grid.position.y=project.landscape.level+.008;
    if (!editing) {
      for (const node of project.nodes) {
        if (!node.hidden && node.terrain) {
          const min = node.position[1] + Math.min(...node.terrain.heights) * node.scale[1];
          grid.position.y = Math.min(grid.position.y, min - .02);
        }
      }
    }
    const handle = props.current.handle;
    const lamp = handle && !selected && world.lights.get(handle.id);
    if (handle && lamp) {
      const pivot = handle.part === 'target' && 'target' in lamp ? lamp.target : lamp;
      controls.setMode('translate');
      controls.setTranslationSnap(snap ? 0.25 : null);
      controls.attach(pivot);
      if ('target' in lamp) {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([lamp.position,lamp.target.position]),
          new THREE.LineBasicMaterial({color:lamp.color, transparent:true, depthTest:false, depthWrite:false}));
        line.renderOrder = 9;
        selection.add(line);
      }
    }
    if (obj?.visible && selected && !sculpting) {
      if (face !== null && selected.mesh && selected.mesh.faces[face]) {
        const highlight = new THREE.Mesh(meshGeometry(selected.mesh, face), new THREE.MeshBasicMaterial({
          color: 0xffac54, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2,
          polygonOffsetUnits: -2, opacity: 0.85, transparent: true,
        }));
        const { vertices, faces } = selected.mesh;
        const edges: number[] = [];
        for (const polygon of faces) {
          polygon.forEach((at, i) => edges.push(at, polygon[(i + 1) % polygon.length]));
        }
        const wire = new THREE.BufferGeometry();
        wire.setIndex(edges);
        wire.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flat(), 3));
        const lines = new THREE.LineSegments(wire, new THREE.LineBasicMaterial({ color: 0x182330 }));
        highlight.add(lines);
        applyTransform(highlight, selected);
        selection.add(highlight);
      } else {
        if (tool !== 'select') {
          controls.showX = controls.showZ = tool !== 'rotate' || !selected.terrain;
          controls.setMode(tool);
          controls.setTranslationSnap(snap ? 0.25 : null);
          controls.setRotationSnap(snap ? Math.PI / 12 : null);
          controls.setScaleSnap(snap ? 0.1 : null);
          controls.attach(obj);
        }
        if (selected.body?.colliders) selection.add(colliderOutlines(selected, obj));
        const bounds = new THREE.Box3().setFromObject(obj);
        if (bounds.isEmpty()) return render();
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        const radius = Math.max(size.x, size.z) * 0.56;
        const ring = new THREE.Mesh(new THREE.RingGeometry(radius, radius + 0.045, 72),
          new THREE.MeshBasicMaterial({ color: 0x73ffe2, side: THREE.DoubleSide, transparent: true, opacity: 0.98 }));
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(center.x, bounds.min.y + 0.075, center.z);
        selection.add(ring);
      }
    }
    render();
  }

  try { resize(); }
  catch (error) { fail('frame', error); }
  if (lastCamera) { view('Game camera'); props.current.onViewCamera(); }
  return { update };
}

const failureTitle: Record<Failure['stage'], string> = {
  context: 'WebGL 2 did not start.',
  renderer: '3D renderer setup failed.',
  scene: '3D scene setup failed.',
  frame: 'Drawing the 3D scene failed.',
  lost: 'The WebGL 2 context was lost.',
  software: 'Software 3D could not start.',
};

export function Viewport(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const compass = useRef<SVGSVGElement>(null);
  const current = useRef(props);
  const viewport = useRef<ReturnType<typeof mountViewport>>();
  const { graphics, setGraphics } = props;
  const profile = graphics.mode === 'webgl' ? graphics.profile : graphics.mode;
  useLayoutEffect(() => {
    if (profile === 'map') return;
    const dispose = startViewport(canvas.current!, profile, lifetime => {
      viewport.current = mountViewport(canvas.current!, current, compass.current!, lifetime);
      // The optional software renderer mounts after its chunk arrives.
      if (profile === 'software') viewport.current.update();
    }, failure => {
      const retry = profile !== 'software' && retryProfile(profile, failure);
      setGraphics(retry ? { mode: 'webgl', profile: retry } : { mode: 'map', failure });
    });
    return () => {
      viewport.current = undefined;
      dispose();
    };
  }, [profile, setGraphics]);
  useLayoutEffect(() => {
    current.current = props;
    viewport.current?.update();
  }, [props]);

  if (graphics.mode === 'map') {
    const { failure } = graphics;
    const blocked = browserBlocked(failure);
    return <>
      <SceneMap project={props.project} selected={props.selected} onSelect={props.onSelect}/>
      <div className="viewport-error" role="alert">
        <div>{blocked ? 'Browser blocked WebGL after a graphics reset.' : failureTitle[failure.stage]}
          <details><summary>Details</summary>
            {failure.detail && <div>{failure.detail}</div>}
            {blocked && <div>Use Software 3D to view models without WebGL. Save a copy before reopening this tab.</div>}
          </details>
        </div>
        <div className="viewport-recovery">
          {failure.stage !== 'scene' && failure.stage !== 'software' &&
            <button onClick={() => setGraphics({ mode: 'software', failure })}>Software 3D</button>}
          <button onClick={() => setGraphics({ mode: 'webgl', profile: initialProfile() })}>Retry 3D</button>
        </div>
      </div>
    </>;
  }

  return <>
    <canvas key={profile} className="viewport" data-profile={profile} aria-label="3D scene" ref={canvas}/>
    <svg className="compass" viewBox="-40 -40 80 80" ref={compass} aria-hidden="true">
      {['#fb7184','#74d59a','#72afff'].map((color, index) => <g key={color} fill={color}>
        <line x1="0" y1="0" stroke={color} strokeWidth="2" />
        <g><circle r="8"/><text textAnchor="middle" y="3.5" fill="#151920" fontSize="10" fontWeight="700">{'XYZ'[index]}</text></g>
      </g>)}
      <circle r="3" fill="#dddddd"/>
    </svg>
  </>;
}
