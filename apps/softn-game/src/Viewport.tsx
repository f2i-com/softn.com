import { useLayoutEffect, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { selectionMarks } from './selectionMarks';
import { shadowRefresh } from './shadowRefresh';
import { portraits } from './portraits';
import { dropBy, freeSpot, groundOf, meet, rest, toStep, type Placed } from './placement';
import { flatDrop, flatSpot, freeFlatSpot, meetPlane } from './flatEdit';
import { tilePainter, type TileBrush } from './tilePaint';
import { carriedPatch, carry, poseOf, type Pose } from './groupMove';
import { objectsInBox, screenAxes } from './viewMath';
import type { SnapSteps } from './editorSettings';
import { flatGroundHeight } from './projectChecks';
import { updateMotionPreview } from './motionPreview';
import { viewportFrames } from './viewportFrames';
import { browserBlocked, initialProfile, retryProfile, startViewport, type Failure, type GraphicsState, type ViewportLifetime } from './viewportGraphics';
import { previewGraphics } from './previewGraphics';
import { SceneMap } from './SceneMap';
import { createGameCamera, openingCamera, pictureHeight } from '@softn/game';
import { hudFrame, useHudPreview } from './HudOverlay';
import type { LightHandle } from './LightingFields';
import { gizmoPatch, vec } from './gizmo';
import { applyTransform, createModel, disposeObject, frameCamera, GameScene, polygonAt,
  sculptTerrain, settleFrames, terrainHeight, updateTerrain, renderGameFrame,
  type GameNode, type GameProject, type TerrainBrush, type TerrainData, type Vec3 } from '@softn/game';

export type Tool = 'select' | 'translate' | 'rotate' | 'scale';
export type View = 'Perspective' | 'Top' | 'Front' | 'Right' | 'Focus' | 'Game camera' | 'Save camera';
/** Where the author stood when the 3D view was taken down for Play or another tab. */
export interface KeptView {
  previewId: string;
  /** The game camera of that time. A new one is looked through first, as always. */
  shown: GameProject['camera'];
  camera: ReturnType<typeof createGameCamera>;
  target: THREE.Vector3;
  manual: boolean;
  insidePlayer: boolean;
}
/** A place in the window, as a pointer event has it. */
export interface Spot { x: number; y: number }
/** What the editor asks of the mounted 3D view. */
export interface Stage {
  /** Where a new object goes: under the pointer, or at the middle of the view where there is room. */
  place(node: GameNode, at?: Spot): Vec3 | undefined;
  /** Outline where a dragged object would stand. Leave the node out to end. */
  outline(node?: GameNode, at?: Spot): void;
  bounds(id: string): THREE.Box3 | undefined;
  /** The positions at which these objects stand on what is below them. */
  drop(ids: string[]): Map<string, Vec3>;
  /** The world axes nearest to right and up on the screen, for the arrow keys. */
  axes(): { right: Vec3; up: Vec3 };
  /** The scene as play opens on it, without the editor's marks. */
  picture(width: number, height: number): Promise<Uint8Array | undefined>;
  /** A small picture of these objects alone, or of a model that is not in the scene. Undefined while
   * the scene still reads them, and empty when there is nothing to see. */
  portrait(subject: string[] | THREE.Object3D[], width: number, height: number): Promise<string | undefined>;
}
interface Props {
  project: GameProject;
  previewId: string;
  kept: MutableRefObject<KeptView | undefined>;
  graphics: GraphicsState;
  setGraphics(state: GraphicsState): void;
  selected?: GameNode;
  /** Everything selected. The last one is `selected`. */
  group: GameNode[];
  onSelect: (id?: string, add?: boolean) => void;
  onSelectBox: (ids: string[]) => void;
  onTransform: (change: Partial<GameNode>) => void;
  onMove: (changes: Map<string, Partial<GameNode>>) => boolean;
  /** Draw the edge of the play area while nothing is selected. */
  playArea: boolean;
  onPlayArea: (radius: number) => void;
  /** The next tap puts down an asset instead of selecting. */
  placing: boolean;
  onPlace: (at: Spot) => void;
  onCamera: (pose: GameProject['camera']) => void;
  /** The view has changed by itself, not from the camera menu. */
  onView: (name: View) => void;
  handle?: LightHandle;
  moveLight: (lamp: LightHandle, position: Vec3) => boolean;
  tool: Tool;
  grid: boolean;
  /** Undefined while snapping is off. */
  snap?: SnapSteps;
  space: 'world' | 'local';
  face: number | null;
  brush: TerrainBrush | null;
  /** Paint the selected tile map. */
  tileBrush?: TileBrush | null;
  fail?: (reason: string) => void;
  setFace: (index: number) => void;
  view: MutableRefObject<((name: View) => void) | null>;
  stage: MutableRefObject<Stage | null>;
}

/** The space an object takes at its own position, before it is in the scene. */
function boundsOf(node: GameNode) {
  if (node.model) {
    const scale = new THREE.Vector3(...node.scale);
    const center = new THREE.Vector3(...node.model.center ?? [0, 0, 0]).multiply(scale);
    return new THREE.Box3().setFromCenterAndSize(center.add(new THREE.Vector3(...node.position)),
      new THREE.Vector3(...node.model.size).multiply(scale));
  }
  const object = createModel(node);
  applyTransform(object, node);
  const bounds = new THREE.Box3().setFromObject(object);
  disposeObject(object);
  return bounds;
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

/** What bodies land on where nothing is drawn. Seen between the objects, it says that nobody falls there. */
function flatGround() {
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(320, 320), new THREE.ShaderMaterial({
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
        gl_FragColor = vec4(0.36, 0.62, 1.0, 0.34 * (1.0 - smoothstep(12.0, 70.0, length(ground))));
      }`,
  }));
  ground.rotation.x = -Math.PI / 2;
  ground.name = 'flat-ground';
  return ground;
}

/** The play area is drawn on the ground the player starts on. */
function playHeight(project: GameProject) {
  return project.landscape ? project.landscape.level + .05 : .03;
}

// Static scenes draw only on changes. Animated assets request the next frame.
function mountViewport(canvas: HTMLCanvasElement, props: MutableRefObject<Props>, compass: SVGSVGElement, band: HTMLElement,
  { renderer, profile, cleanup, fail }: ViewportLifetime) {
  // While only the view turns, the shadow maps of the last picture still hold.
  const shadows = profile === 'software' ? undefined : shadowRefresh(renderer);
  if (shadows) cleanup(shadows.dispose);
  let changed = true, tiles = 0, settling = 0;
  const frames = viewportFrames(now => {
    try { return draw(now); }
    catch (error) { fail('frame', error); return false; }
  }, profile === 'standard' ? 0 : 1000 / 30);
  cleanup(frames.dispose);
  const render = () => {
    changed = true;
    frames.request();
  };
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
  // With shadows that follow the view, move their box seldom enough to keep the maps between.
  world.shadowStride(128);
  const { scene, objects } = world;
  let lastCamera = props.current.project.camera;
  const kept = props.current.kept.current;
  const back = kept?.previewId === props.current.previewId && kept.shown === lastCamera ? kept : undefined;
  let camera = back ? back.camera.clone() : createGameCamera();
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
  if (back) {
    // Both controls have just pointed the camera at the origin.
    camera.position.copy(back.camera.position);
    orbit.target.copy(back.target);
    orbit.update();
  }
  const grid = groundGrid(), ground = flatGround();
  const isFlat = () => !!props.current.project.flat;
  /** A 2D scene seen as in the game. Its left button moves the view, which has nothing to turn around. */
  const facesFlat = () => isFlat() && camera instanceof THREE.OrthographicCamera;
  const marks = selectionMarks();
  cleanup(marks.dispose);
  const selection = marks.group;
  // One gizmo for several objects holds on to this instead of an object.
  const pivot = new THREE.Object3D();
  let shared: { node: GameNode; object: THREE.Object3D; start: Pose }[] = [];
  let origin: Pose | undefined;
  scene.add(grid, ground, selection, pivot, controls.getHelper());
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
    if (dragged) outlineLanding();
    // The lines of a 2D scene go along with the view.
    if (isFlat()) grid.position.set(Math.round(orbit.target.x), Math.round(orbit.target.y), -.5);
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
    // Through the eyes of the player, its own model would fill the view, as in play.
    const player = insidePlayer ? props.current.project.nodes.find(n => n.role === 'player') : undefined;
    const model = player && objects.get(player.id);
    const shown = !!model?.visible;
    if (model) model.visible = false;
    // Landscape tiles come and go with the view, and animation moves what casts.
    const { generated } = world.landscapeStats;
    if (changed) settling = settleFrames(props.current.project.lens);
    shadows!.changed = changed || generated !== tiles || world.castersMove;
    tiles = generated;
    changed = false;
    renderGameFrame(renderer, scene, camera);
    if (model) model.visible = shown;
    // Edges and soft shadows get smooth over a few pictures.
    return world.animated || settling-- > 0;
  }

  let manual = !!back?.manual;
  let insidePlayer = !!back?.insidePlayer;
  let lens: GameProject['camera'];
  /** Show in the frame of the chosen screen what the game shows on that screen. */
  function fitLens() {
    if (!lens) return;
    const { aspect, share } = hudFrame(props.current.project, canvas.clientWidth, canvas.clientHeight) ?? { aspect: camera.aspect, share: 1 };
    const tall = pictureHeight(lens, aspect);
    if (camera instanceof THREE.OrthographicCamera) {
      camera.top = tall / 2 / share;
      camera.bottom = -camera.top;
      camera.right = camera.top * camera.aspect;
      camera.left = -camera.right;
    } else camera.fov = Math.atan(Math.tan(tall * Math.PI / 360) / share) * 360 / Math.PI;
    camera.updateProjectionMatrix();
  }
  function view(name: View) {
    if (name === 'Save camera') {
      props.current.onCamera({ position: vec(camera.position), target: vec(orbit.target), up:vec(camera.up),
        ...camera instanceof THREE.OrthographicCamera ? { orthoHeight:(lens?.orthoHeight ?? camera.top-camera.bottom)/camera.zoom } : { fov:lens?.fov ?? camera.fov } });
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
      const wide = Math.max(size.x / camera.aspect, size.y, size.z, 0.2);
      if (camera instanceof THREE.OrthographicCamera) {
        // Its distance changes nothing. A 2D view also has to stay in front of every layer.
        camera.zoom = Math.min(20, (camera.top - camera.bottom) / (wide * 2.2));
        if (isFlat()) offset.set(0, 0, Math.max(30, offset.z));
        camera.position.copy(orbit.target).add(offset);
        camera.updateProjectionMatrix();
      } else camera.position.copy(orbit.target).add(offset.setLength(wide * 3.3));
    } else {
      const flat = isFlat(), saved = props.current.project.camera;
      const pose: GameProject['camera'] = name === 'Game camera' ? openingCamera(props.current.project) : flat && name === 'Front' ?
        { position: [orbit.target.x, orbit.target.y, 60], target: [orbit.target.x, orbit.target.y, 0], orthoHeight: saved?.orthoHeight ?? 12 } : undefined;
      if (!!pose?.orthoHeight !== (camera instanceof THREE.OrthographicCamera)) {
        const aspect = camera.aspect;
        camera = createGameCamera(pose);
        camera.aspect = aspect;
        orbit.object = camera;
        controls.camera = camera;
      }
      camera.zoom = 1;
      const middle = orbit.target.clone();
      if (pose) orbit.target.set(...pose.target);
      else orbit.target.set(0, 0.3, 0);
      frameCamera(camera, camera.aspect, pose);
      lens = pose;
      fitLens();
      const distance = camera.position.length();
      if (flat && !pose) {
        // From the side of the layers, at the part of the level that was on show.
        orbit.target.copy(middle.setZ(0));
        camera.position.copy(orbit.target).add(offset.set(...({ Top: [0, 1, .001], Right: [1, 0, 0], Perspective: [.5, .3, 1], Front: [0, 0, 1] } as Record<string, Vec3>)[name] ?? [0, 0, 1])
          .setLength(distance * 1.6));
      } else if (!pose) {
        if (name === 'Top') camera.position.set(0, distance, 0.001);
        if (name === 'Front') camera.position.set(0, 0.3, distance);
        if (name === 'Right') camera.position.set(distance, 0.3, 0);
      }
    }
    steerView();
    manual = name !== 'Perspective';
    insidePlayer = name === 'Game camera' && props.current.project.camera?.follow?.mode === 'first-person';
    orbit.update();
    render();
  }
  function steerView() {
    const flat = facesFlat();
    orbit.enableRotate = !flat;
    orbit.mouseButtons.LEFT = flat ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    orbit.touches.ONE = flat ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    orbit.minZoom = .05;
    orbit.maxZoom = 60;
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
    fitLens();
    if (!manual) view('Perspective');
    render();
  }
  const observer = new ResizeObserver(() => {
    try { resize(); }
    catch (error) { fail('frame', error); }
  });
  cleanup(() => observer.disconnect());
  observer.observe(canvas);
  orbit.addEventListener('change', frames.request);
  orbit.addEventListener('start', () => {
    manual = true;
    if (insidePlayer) render();
    insidePlayer = false;
  });
  controls.addEventListener('change', render);
  controls.addEventListener('dragging-changed', event => {
    orbit.enabled = !event.value;
    selection.visible = !event.value;
    origin = poseOf(pivot);
  });
  controls.addEventListener('objectChange', () => {
    if (controls.object !== pivot || !origin) return;
    for (const { object, start } of shared) {
      const next = carry(start, origin, pivot);
      object.position.copy(next.position);
      object.quaternion.copy(next.quaternion);
      object.scale.copy(next.scale);
    }
  });
  controls.addEventListener('mouseUp', () => {
    const obj = controls.object;
    if (obj === pivot) {
      const { mode } = controls;
      const moved = new Map(shared.map(({ node, object }) => [node.id, carriedPatch(mode, object, node)]));
      if (!props.current.onMove(moved)) for (const { node, object } of shared) applyTransform(object, node);
      return update();
    }
    const handle = props.current.handle;
    if (obj && handle && !props.current.selected) {
      if (!props.current.moveLight(handle,vec(obj.position.clampScalar(-10000,10000)))) update();
      return;
    }
    const selected = props.current.selected;
    if (!obj || !selected) return;
    const patch = gizmoPatch(controls.mode, obj, selected);
    applyTransform(obj, { ...selected, ...patch });
    props.current.onTransform(patch);
  });

  let start: THREE.Vector2 | undefined;
  function aimAt(at: Spot) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(
      ((at.x - rect.left) / rect.width) * 2 - 1,
      1 - ((at.y - rect.top) / rect.height) * 2,
    ), camera);
  }
  const aim = (e: PointerEvent) => aimAt({ x: e.clientX, y: e.clientY });
  const visible = () => Array.from(objects.values()).filter(o => o.visible);
  const painter = portraits('getPixelRatio' in renderer ? renderer : undefined, profile === 'standard' ? 4 : 0);
  cleanup(painter.dispose);

  // One landing outline per frame, however often the pointer reports.
  let dragged: { node: GameNode; bounds: THREE.Box3; at: Spot; mark?: THREE.LineSegments } | undefined;
  function clearLanding() {
    if (!dragged?.mark) return;
    dragged.mark.removeFromParent();
    dragged.mark.geometry.dispose();
    dragged.mark = undefined;
  }
  function outlineLanding() {
    clearLanding();
    const { node, bounds, at } = dragged!;
    aimAt(at);
    if (isFlat()) {
      const point = meetPlane(ray.ray, node.position[2]);
      if (!point) return;
      const [x, y] = flatSpot(node, point, bounds, props.current.snap?.move);
      scene.add(dragged!.mark = marks.landing(bounds.clone().translate(new THREE.Vector3(x - node.position[0], y - node.position[1], 0))));
      return;
    }
    const surface = meet(ray, visible(), groundOf(props.current.project));
    if (!surface) return;
    const position = rest(node.position, bounds, surface, groundOf(props.current.project), props.current.snap?.move);
    const mark = marks.landing(bounds.clone().translate(new THREE.Vector3(...position).sub(new THREE.Vector3(...node.position))));
    dragged!.mark = mark;
    scene.add(mark);
  }
  const stage: Stage = {
    place(node, at) {
      const ground = groundOf(props.current.project), step = props.current.snap?.move, bounds = boundsOf(node);
      scene.updateMatrixWorld();
      if (at) aimAt(at);
      else ray.setFromCamera(new THREE.Vector2(), camera);
      if (isFlat()) {
        const point = meetPlane(ray.ray, node.position[2]) ?? orbit.target;
        return at ? flatSpot(node, point, bounds, step) : freeFlatSpot(node, point, bounds, props.current.project.nodes, step);
      }
      const surface = meet(ray, visible(), ground);
      if (at) return surface && rest(node.position, bounds, surface, ground, step);
      const placed: Placed[] = [];
      for (const { id, kind } of props.current.project.nodes) {
        const object = objects.get(id);
        if (object?.visible) placed.push({ id, kind, bounds: new THREE.Box3().setFromObject(object) });
      }
      // Looking at the sky, use the point the view turns around.
      return freeSpot(node, bounds, surface?.point ?? orbit.target, placed, visible(), ground, step);
    },
    outline(node, at) {
      if (!node || !at) {
        clearLanding();
        dragged = undefined;
      } else if (dragged?.node === node) dragged.at = at;
      else {
        clearLanding();
        dragged = { node, bounds: boundsOf(node), at };
      }
      frames.request();
    },
    bounds(id) {
      const object = objects.get(id);
      const box = object && new THREE.Box3().setFromObject(object);
      return box?.isEmpty() ? undefined : box;
    },
    drop(ids) {
      const ground = groundOf(props.current.project), falling = new Set(ids);
      const floors = Array.from(objects).filter(([id, o]) => o.visible && !falling.has(id)).map(([, o]) => o);
      const next = new Map<string, Vec3>();
      scene.updateMatrixWorld();
      for (const { id, position: [x, y, z] } of props.current.project.nodes) if (falling.has(id)) {
        if (isFlat()) {
          const by = flatDrop(id, new THREE.Box3().setFromObject(objects.get(id)!), props.current.project, stage.bounds);
          if (by !== undefined) next.set(id, [x, Math.round((y + by) * 1000) / 1000, z]);
          continue;
        }
        const by = dropBy(new THREE.Box3().setFromObject(objects.get(id)!), floors, ground);
        next.set(id, [x, Math.round((y + by) * 1000) / 1000, z]);
      }
      return next;
    },
    axes() { return screenAxes(camera); },
    async picture(width, height) {
      // A scene that has just been opened is still reading its models.
      const reading = () => props.current.project.nodes.some(n => n.model && !n.hidden && !objects.get(n.id)?.children.length);
      for (let i = 0; i < 100 && reading(); i++) await new Promise(resolve => setTimeout(resolve, 50));
      const pose = openingCamera(props.current.project);
      const eye = createGameCamera(pose);
      frameCamera(eye, width / height, pose);
      const marked = [grid, ground, selection, controls.getHelper(), outline, tiler.cursor].filter(o => o.visible);
      const copy = document.createElement('canvas');
      copy.width = width;
      copy.height = height;
      const gl = 'getPixelRatio' in renderer ? renderer : undefined, ratio = gl?.getPixelRatio();
      try {
        for (const mark of marked) mark.visible = false;
        gl?.setPixelRatio(1);
        renderer.setSize(width, height, false);
        if (shadows) shadows.changed = true;
        // A landscape can still lie around the view of the editor.
        world.updateWorld(eye);
        world.drawOpening(props.current.project, eye, () => {
          if (!gl) return renderer.render(scene, eye);
          for (let i = settleFrames(props.current.project.lens); i >= 0; i--) renderGameFrame(gl, scene, eye);
        });
        // The browser drops the drawing at the end of this task.
        copy.getContext('2d')?.drawImage(canvas, 0, 0, width, height);
      } finally {
        for (const mark of marked) mark.visible = true;
        if (ratio) gl!.setPixelRatio(ratio);
        resize();
      }
      const blob = await new Promise<Blob | null>(resolve => copy.toBlob(resolve, 'image/webp', .86));
      return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
    },
    async portrait(subject, width, height) {
      const parts: THREE.Object3D[] = [];
      for (const one of subject) {
        if (typeof one !== 'string') { parts.push(one); continue; }
        const object = objects.get(one), node = props.current.project.nodes.find(n => n.id === one);
        if (!node) return '';
        if (!object || node.model && !object.children.length) return;
        parts.push(object);
      }
      scene.updateMatrixWorld();
      return painter.draw(parts, width, height, scene.environment);
    },
  };
  props.current.stage.current = stage;
  const stageRef = props.current.stage;
  cleanup(() => {
    clearLanding();
    stageRef.current = null;
  });

  const outline = new THREE.LineLoop(new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false, transparent: true }));
  const points = new THREE.BufferAttribute(new Float32Array(96 * 3), 3);
  outline.geometry.setAttribute('position', points);
  outline.frustumCulled = false;
  outline.renderOrder = 10;
  outline.visible = false;
  scene.add(outline);
  const tiler = tilePainter({
    canvas,
    target: () => ({ node: props.current.selected, brush: props.current.tileBrush ?? null }),
    aim: e => { aim(e); return ray.ray; },
    show: (node, tiles, shift) => world.showTiles(node.id, tiles, shift),
    done: fields => props.current.onTransform(fields),
    changed: render,
    refuse: reason => props.current.fail?.(reason),
  });
  scene.add(tiler.cursor);
  cleanup(tiler.dispose);
  const tile = (e: PointerEvent) => { if (tiler.handle(e)) start = undefined; };
  const finishTiles = (e: PointerEvent) => tiler.finish(e);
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
  // Shift and drag draws a box. Ctrl and drag, or the right button, still pans.
  let box: { pointer: number; from: Spot; to: Spot } | undefined;
  let resizing: { pointer: number; radius: number } | undefined;
  const groundPoint = new THREE.Vector3(), floor = new THREE.Plane(new THREE.Vector3(0, 1, 0));
  function onGrip(e: PointerEvent) {
    const grip = selection.getObjectByName('play-area-grip');
    if (!grip || e.button !== 0) return false;
    aim(e);
    // As easy to hit from far away as from near by.
    const reach = Math.max((grip as THREE.Mesh<THREE.SphereGeometry>).geometry.parameters.radius * 1.5,
      ray.ray.origin.distanceTo(grip.position) * (e.pointerType === 'touch' ? .035 : .015));
    return ray.ray.distanceToPoint(grip.position) < reach;
  }
  function hold(e: PointerEvent) {
    if (props.current.face !== null || props.current.brush || props.current.tileBrush && !e.altKey) return;
    const grip = onGrip(e);
    if (!grip && !(e.shiftKey && !e.ctrlKey && !e.metaKey && e.button === 0 && e.pointerType !== 'touch' && profile !== 'software' && !controls.axis)) return;
    // Before OrbitControls sees this press.
    e.stopImmediatePropagation();
    canvas.setPointerCapture(e.pointerId);
    start = grip ? undefined : new THREE.Vector2(e.clientX, e.clientY);
    if (grip) resizing = { pointer: e.pointerId, radius: props.current.project.radius };
    else box = { pointer: e.pointerId, from: { x: e.clientX, y: e.clientY }, to: { x: e.clientX, y: e.clientY } };
  }
  function drag(e: PointerEvent) {
    if (box?.pointer === e.pointerId) {
      box.to = { x: e.clientX, y: e.clientY };
      const rect = canvas.getBoundingClientRect(), { from, to } = box;
      Object.assign(band.style, { left: Math.min(from.x, to.x) - rect.left + 'px', top: Math.min(from.y, to.y) - rect.top + 'px',
        width: Math.abs(from.x - to.x) + 'px', height: Math.abs(from.y - to.y) + 'px' });
      band.hidden = false;
    } else if (resizing?.pointer === e.pointerId) {
      aim(e);
      if (!ray.ray.intersectPlane(floor, groundPoint)) return;
      const radius = toStep(Math.hypot(groundPoint.x, groundPoint.z), props.current.snap?.move);
      resizing.radius = Math.min(500, Math.max(.5, Math.round(radius * 100) / 100));
      marks.clear();
      marks.playArea(resizing.radius, playHeight(props.current.project));
      render();
    } else if (!e.buttons) canvas.style.cursor = onGrip(e) ? 'grab' : props.current.brush || props.current.tileBrush ? 'crosshair' : '';
  }
  function release(e: PointerEvent) {
    if (resizing?.pointer === e.pointerId) {
      const { radius } = resizing;
      resizing = undefined;
      if (e.type === 'pointerup' && radius !== props.current.project.radius) props.current.onPlayArea(radius);
      else update();
    }
    if (box?.pointer !== e.pointerId) return;
    const { from, to } = box;
    box = undefined;
    band.hidden = true;
    if (e.type !== 'pointerup' || Math.hypot(from.x - to.x, from.y - to.y) <= 4) return;
    const rect = canvas.getBoundingClientRect();
    const inside = objectsInBox(camera, objects, {
      left: (Math.min(from.x, to.x) - rect.left) / rect.width * 2 - 1, right: (Math.max(from.x, to.x) - rect.left) / rect.width * 2 - 1,
      top: 1 - (Math.min(from.y, to.y) - rect.top) / rect.height * 2, bottom: 1 - (Math.max(from.y, to.y) - rect.top) / rect.height * 2 });
    props.current.onSelectBox(props.current.project.nodes.filter(n => !n.hidden && inside.has(n.id)).map(n => n.id));
  }
  function down(e: PointerEvent) {
    start = e.button === 0 && !controls.dragging ? new THREE.Vector2(e.clientX, e.clientY) : undefined;
  }
  function up(e: PointerEvent) {
    if (!start || start.distanceTo(new THREE.Vector2(e.clientX, e.clientY)) > 4) return;
    if (props.current.placing) return props.current.onPlace({ x: e.clientX, y: e.clientY });
    if (props.current.tileBrush && props.current.selected?.tiles && !e.altKey) return;
    aim(e);
    const { face, selected, onSelect, setFace } = props.current;
    const targets = Array.from(objects.values()).filter(o => o.visible && (face === null || o.userData.nodeId === selected?.id));
    // A map or a background covers the screen. What stands in front of it comes first in any case.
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
    onSelect(root?.userData.nodeId, e.shiftKey || e.ctrlKey || e.metaKey);
  }
  canvas.addEventListener('pointerdown', hold, true);
  canvas.addEventListener('pointermove', drag);
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerdown', tile, true);
  canvas.addEventListener('pointermove', tile);
  canvas.addEventListener('pointerleave', tiler.hide);
  canvas.addEventListener('pointerup', finishTiles);
  canvas.addEventListener('pointercancel', finishTiles);
  canvas.addEventListener('lostpointercapture', finishTiles);
  canvas.addEventListener('pointerdown', paint, true);
  canvas.addEventListener('pointermove', paint);
  canvas.addEventListener('pointerleave', hideBrush);
  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);
  canvas.addEventListener('lostpointercapture', finishStroke);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointerup', up);
  cleanup(() => {
    canvas.removeEventListener('pointerdown', hold, true);
    canvas.removeEventListener('pointermove', drag);
    canvas.removeEventListener('pointerup', release);
    canvas.removeEventListener('pointercancel', release);
    canvas.removeEventListener('pointerdown', tile, true);
    canvas.removeEventListener('pointermove', tile);
    canvas.removeEventListener('pointerleave', tiler.hide);
    canvas.removeEventListener('pointerup', finishTiles);
    canvas.removeEventListener('pointercancel', finishTiles);
    canvas.removeEventListener('lostpointercapture', finishTiles);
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
  cleanup(() => {
    // Editing a face moves in close. The view to come back to is the one from before.
    const { position, target, manual: chosen } = priorView ?? { position: camera.position, target: orbit.target, manual };
    const eye = camera.clone();
    eye.position.copy(position);
    props.current.kept.current = { previewId: props.current.previewId, shown: lastCamera, camera: eye, target: target.clone(), manual: chosen, insidePlayer };
  });
  function update() {
    try { syncScene(); }
    catch (error) { fail('scene', error); }
  }
  function syncScene() {
    modelsChanged = false;
    const { project, selected, group, tool, face, brush, grid: showGrid, snap, space } = props.current;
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
    const flat = !!project.flat, tiling = !!props.current.tileBrush && !!selected?.tiles && !selected.hidden;
    tiler.cancel();
    if (!tiling) tiler.hide();
    canvas.style.cursor = sculpting || tiling ? 'crosshair' : '';
    controls.detach();
    marks.clear();
    shared = [];
    // Undo face-isolation before sampling keyed visibility.
    for (const node of project.nodes) {
      const object = objects.get(node.id);
      if (object) object.visible = !node.hidden;
    }
    world.sync(preview(face!==null && selected?.mesh && project.landscape ? {...project,landscape:undefined} : project));
    if (lastCamera !== project.camera) {
      lastCamera = project.camera;
      const name = lastCamera ? 'Game camera' : flat ? 'Front' : 'Perspective';
      view(name);
      props.current.onView(name);
    }
    steerView();
    grid.visible = showGrid;
    grid.rotation.x = flat ? 0 : -Math.PI / 2;
    if (!flat) grid.position.set(0, 0, 0);
    const obj = selected && objects.get(selected.id);
    const editing = face !== null && obj?.visible && selected?.mesh?.faces[face];
    if(!editing && project.navigation?.show)marks.navigation(project);
    if (!selected && !props.current.handle && props.current.playArea && !flat) marks.playArea(project.radius, playHeight(project));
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
    if (!flat) grid.position.y = editing ? new THREE.Box3().setFromObject(obj!).min.y - 0.02 :
      project.nodes.some(n => n.kind === 'island' && !n.hidden) ? -2.85 : -0.005;
    if (!editing && !flat && project.landscape) grid.position.y=project.landscape.level+.008;
    if (!editing) {
      for (const node of project.nodes) {
        if (!node.hidden && node.terrain) {
          const min = node.position[1] + Math.min(...node.terrain.heights) * node.scale[1];
          grid.position.y = Math.min(grid.position.y, min - .02);
        }
      }
    }
    const height = editing ? undefined : flatGroundHeight(project);
    // A little lower, for a floor of the author's own at the same height hides it.
    ground.visible = showGrid && height !== undefined && !flat;
    ground.position.y = (height ?? 0) - .004;
    const handle = props.current.handle;
    const lamp = handle && !selected && world.lights.get(handle.id);
    controls.showX = controls.showY = controls.showZ = true;
    world.holdLight(lamp || undefined);
    if (handle && lamp) {
      controls.setMode('translate');
      controls.setSpace('world');
      controls.setTranslationSnap(snap?.move ?? null);
      controls.attach(handle.part === 'target' && 'target' in lamp ? lamp.target : lamp);
      if ('target' in lamp) marks.aim(lamp.position, lamp.target.position, lamp.color);
    }
    if (obj?.visible && selected && !sculpting) {
      if (face !== null && selected.mesh && selected.mesh.faces[face]) marks.face(selected, face);
      else {
        // A tile map stands upright, one square beside the other.
        if (tool !== 'select' && !tiling && !(flat && tool !== 'translate' && group.some(n => n.tiles))) {
          const parts = group.filter(node => objects.get(node.id)?.visible);
          const upright = parts.some(node => node.terrain);
          controls.showX = controls.showZ = tool !== 'rotate' || !upright;
          controls.showY = true;
          // Seen from the front, depth is the layer. The inspector has it.
          if (facesFlat()) {
            controls.showX = controls.showY = tool !== 'rotate';
            controls.showZ = tool === 'rotate';
          }
          controls.setMode(tool);
          controls.setSpace(space);
          controls.setTranslationSnap(snap?.move ?? null);
          controls.setRotationSnap(snap ? THREE.MathUtils.degToRad(snap.turn) : null);
          controls.setScaleSnap(snap ? 0.1 : null);
          if (parts.length > 1) {
            shared = parts.map(node => ({ node, object: objects.get(node.id)!, start: poseOf(objects.get(node.id)!) }));
            // The main object stays on the grid while moving. Turn and scale around the middle.
            pivot.position.copy(obj.position);
            if (tool !== 'translate') {
              const all = new THREE.Box3();
              for (const { object } of shared) all.expandByObject(object);
              if (!all.isEmpty()) all.getCenter(pivot.position);
            }
            if (space === 'local') pivot.quaternion.copy(obj.quaternion);
            else pivot.quaternion.identity();
            pivot.scale.set(1, 1, 1);
            controls.attach(pivot);
          } else controls.attach(obj);
        }
        for (const node of group) {
          const object = objects.get(node.id);
          if (!object?.visible) continue;
          if (node === selected && node.body?.colliders) marks.colliders(node, object);
          const bounds = new THREE.Box3().setFromObject(object);
          if (bounds.isEmpty()) continue;
          if (flat) marks.frame(bounds, node === selected);
          else marks.ring(bounds, node === selected);
        }
      }
    }
    render();
  }

  try { resize(); }
  catch (error) { fail('frame', error); }
  if (!back) {
    const name = lastCamera ? 'Game camera' : isFlat() ? 'Front' : 'Perspective';
    if (name !== 'Perspective') view(name);
    props.current.onView(name);
  }
  return { update, fit() { fitLens(); render(); } };
}

const drawn = ['project', 'selected', 'group', 'handle', 'tool', 'grid', 'snap', 'space', 'face', 'brush', 'tileBrush', 'playArea'] as const satisfies readonly (keyof Props)[];
const sameNodes = (a: GameNode[], b: GameNode[]) => a.length === b.length && a.every((node, i) => node === b[i]);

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
  const band = useRef<HTMLDivElement>(null);
  const current = useRef(props);
  const viewport = useRef<ReturnType<typeof mountViewport>>();
  const { graphics, setGraphics } = props;
  const profile = graphics.mode === 'webgl' ? graphics.profile : graphics.mode;
  useLayoutEffect(() => {
    if (profile === 'map') return;
    const dispose = startViewport(canvas.current!, profile, lifetime => {
      viewport.current = mountViewport(canvas.current!, current, compass.current!, band.current!, lifetime);
      viewport.current.update();
    }, failure => {
      const retry = profile !== 'software' && retryProfile(profile, failure);
      setGraphics(retry ? { mode: 'webgl', profile: retry } : { mode: 'map', failure });
    });
    return () => {
      viewport.current = undefined;
      dispose();
    };
  }, [profile, setGraphics]);
  const { shape, visible } = useHudPreview(), hud = !!props.project.hud;
  useLayoutEffect(() => {
    const before = current.current;
    current.current = props;
    // The editor also draws itself again when a draft is saved or a menu opens.
    if (drawn.some(name => name === 'group' ? !sameNodes(before.group, props.group) : before[name] !== props[name])) viewport.current?.update();
  }, [props]);
  useLayoutEffect(() => viewport.current?.fit(), [shape, visible, hud]);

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
    <canvas key={profile} className="viewport" data-profile={profile} aria-label="3D scene" tabIndex={0} id="scene" ref={canvas}/>
    <div className="select-box" ref={band} hidden/>
    <svg className="compass" viewBox="-40 -40 80 80" ref={compass} aria-hidden="true">
      {['#fb7184','#74d59a','#72afff'].map((color, index) => <g key={color} fill={color}>
        <line x1="0" y1="0" stroke={color} strokeWidth="2" />
        <g><circle r="8"/><text textAnchor="middle" y="3.5" fill="#151920" fontSize="10" fontWeight="700">{'XYZ'[index]}</text></g>
      </g>)}
      <circle r="3" fill="#dddddd"/>
    </svg>
  </>;
}
