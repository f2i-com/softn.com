/**
 * Loaded only for a game. Both the wizard and the agent use Game Studio's
 * actual exporter and importer. They never run generated script in Studio.
 */
import type { CameraFollow, GameNode, GameProject, GraphNode } from '@softn/game';
import {
  createGameBackend, createGrove, createProject, followDefaults, followModes, gameFileChanges, makeNode,
  gameScoreHook, maxNodes, models, movementYaw, openingCamera, playFiles, primitives, projectFromFiles, starterCode, validateBody, validateProject,
} from '../../../../shared/gameStudio';
import type { Blueprint, ProjectBrief, VFSFile } from '../../types/studio';
import type { VFSChangeRecord } from '../../stores/vfsStore';
import { isPrivatePath } from '../paths';
import { accentFor, appIconSvg, APP_ICON_PATH, scaffoldProjectFiles } from '../studioProject';

type Input = Record<string, unknown>;
type Files = ReadonlyMap<string, VFSFile>;

function language(value: unknown) {
  if (value !== 'js' && value !== 'ts') throw new Error('Choose js or ts.');
  return value;
}

function fields(input: unknown, allowed: string[]): asserts input is Input {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected game properties as a JSON object.');
  const extra = Object.keys(input).filter((key) => !allowed.includes(key));
  if (extra.length) throw new Error('Unsupported game field ' + extra.join(', ') + '. Allowed fields are ' + allowed.join(', ') + '.');
}

function arena(): GameProject {
  const scene = createProject();
  scene.background = '#193447';
  scene.nodes = [
    makeNode('cylinder', 'arena', { name: 'Arena', color: '#448a78', position: [0, -0.2, 0], scale: [10, 0.4, 10] }),
    makeNode('fox', 'player', { role: 'player', position: [0, 0, 1.6] }),
    ...[-1, 0, 1].map((x) => makeNode('coin', 'coin' + (x + 2), {
      role: 'pickup', name: 'Coin ' + (x + 2), position: [x * 2.4, 0.75, Math.abs(x) * 2 - 2.5],
    })),
  ];
  return scene;
}

function starter(input: Input, brief: ProjectBrief | null): GameProject {
  fields(input, ['name', 'template', 'language', 'backend']);
  if (input.template !== undefined && input.template !== 'grove' && input.template !== 'arena') throw new Error('Choose grove or arena.');
  const project = (input.template ?? brief?.gameTemplate) === 'grove' ? createGrove() : arena();
  const name = input.name ?? brief?.appName ?? 'New game';
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 64) throw new Error('Choose a game title of 1 to 64 characters.');
  project.name = name.trim();
  project.language = language(input.language ?? (brief?.logicLanguage === 'typescript' ? 'ts' : 'js'));
  const backend = input.backend ?? (brief?.containerBackend === 'javascript' ? 'js' : brief?.containerBackend === 'typescript' ? 'ts' : undefined);
  if (backend !== undefined) {
    project.backend = createGameBackend(language(backend));
    project.code = starterCode.replace(/export function win\(game\) \{[\s\S]*$/, gameScoreHook);
  }
  return validateProject(project);
}

function starterFiles(project: GameProject, brief: ProjectBrief | null) {
  const files = playFiles(project);
  files['manifest.json'] = JSON.stringify({
    ...JSON.parse(String(files['manifest.json'])),
    description: brief?.description,
    icon: APP_ICON_PATH,
  }, null, 2);
  files[APP_ICON_PATH] = appIconSvg(accentFor(brief?.style ?? 'clean'));
  files['permission.json'] = JSON.stringify({ permissions: {} }, null, 2);
  return files;
}

/** Keep the brief, Studio-only notes, and any XDB collections requested by the person. */
export function gameStarterFiles(brief: ProjectBrief, blueprint: Blueprint) {
  const generated = starterFiles(starter({}, brief), brief);
  const notes = scaffoldProjectFiles(brief, blueprint)
    .filter(({ path }) => isPrivatePath(path) || path.startsWith('xdb/'));
  return [...notes, ...Object.entries(generated).map(([path, content]) => ({ path, content }))];
}

export function createGamePlan(input: Input, files: Files, brief: ProjectBrief | null, blueprint: Blueprint | null) {
  if (files.has('scene.json') || files.has('sdk.js')) throw new Error('There is already a scene or SDK. Use inspect_game and edit_game on an existing game.');
  if (brief?.logicLanguage === 'python' || brief?.containerBackend === 'php' || brief?.containerBackend === 'formlogic') {
    throw new Error('Choose a JavaScript or TypeScript Game Studio project with an optional JS or TS API in New app.');
  }
  const publicFiles = [...files].filter(([path]) => !isPrivatePath(path));
  if (publicFiles.length) {
    const pristine = brief && blueprint ? scaffoldProjectFiles(brief, blueprint).filter(({ path }) => !isPrivatePath(path)) : [];
    if (publicFiles.length !== pristine.length || !pristine.every(({ path, content }) => files.get(path)?.content === content)) {
      throw new Error('create_game only replaces an untouched Web Container starter. Keep this project and start a new Game Studio project.');
    }
  }
  const project = starter(input, brief);
  const records = Object.entries(starterFiles(project, brief)).flatMap<VFSChangeRecord>(([path, content]) => {
    const current = files.get(path);
    return current?.content === content ? [] : [{ path, op: current ? 'update' : 'create', content }];
  });
  return { project, records };
}

/** What a project can do without. `clear` takes them away again. */
const extras = ['graph', 'hud', 'controls', 'environment', 'sunDirection', 'sunColor', 'shadows', 'music'];
const settings = ['background', 'sun', 'bloom', 'speed', 'radius', ...extras];
const nodeExtras = ['interaction', 'sound', 'group'];
const nodeFields = ['id', 'name', 'kind', 'position', 'scale', 'rotation', 'color', 'role', 'hidden', 'roughness', 'metalness', ...nodeExtras];
const bodyFields = ['type', 'shape', 'mass', 'friction', 'restitution', 'velocity'];

function clear(target: object, names: unknown, allowed: string[]) {
  if (names === undefined) return;
  if (!Array.isArray(names) || !names.every((name) => allowed.includes(name))) throw new Error('Clear only ' + allowed.join(', ') + '.');
  for (const name of names) Reflect.deleteProperty(target, name);
}

/** The camera of a patch. A follow mode brings the distances and the view angle that suit it. */
function cameraFrom(input: unknown, before: GameProject['camera']): GameProject['camera'] {
  fields(input, ['position', 'target', 'fov', 'follow']);
  const { follow, ...pose } = input;
  if (follow === undefined) {
    if (!pose.position || !pose.target) throw new Error('Include camera position and target.');
    return { ...before, ...pose } as GameProject['camera'];
  }
  fields(follow, ['mode', 'distance', 'height', 'smoothing', 'angle', 'avoidWalls']);
  const mode = followModes.find((item) => item === follow.mode);
  if (!mode && follow.mode !== 'fixed') throw new Error('Follow with mode ' + [...followModes, 'fixed'].join(', ') + '.');
  const camera = { position: [8, 8.5, 15], target: [0, 0.3, 0], ...before, ...pose } as NonNullable<GameProject['camera']>;
  const last = camera.follow;
  delete camera.follow;
  if (!mode) return camera;
  if (last?.mode !== mode && pose.fov === undefined) camera.fov = mode === 'first-person' ? 70 : 50;
  if (mode === 'first-person') delete camera.orthoHeight;
  camera.follow = { ...followDefaults[mode], ...(last?.mode === mode ? last : {}), ...follow } as CameraFollow;
  return camera;
}

/** Blocks need a place in the Logic tab. Those without one keep the place they had, or
 * go in a row for each event, below the blocks that have one. */
function placeBlocks(input: unknown, before: GameProject['graph']) {
  fields(input, ['nodes']);
  if (!Array.isArray(input.nodes) || !input.nodes.every((node) => node && typeof node === 'object')) throw new Error('graph needs an array of nodes.');
  const old = new Map(before?.nodes.map((node) => [node.id, node]));
  const nodes: GraphNode[] = input.nodes.map((node: GraphNode) => {
    const { x, y } = old.get(node.id) ?? {};
    return { ...(x !== undefined && { x, y }), ...node };
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const led = new Set(nodes.flatMap((node) => [node.next, node.otherwise]));
  let y = 130 + Math.max(-50, ...nodes.map((node) => node.y).filter(Number.isFinite));
  const walked = new Set<GraphNode>();
  function walk(node: GraphNode | undefined, x: number) {
    if (!node || walked.has(node)) return;
    walked.add(node);
    if (node.x === undefined || node.y === undefined) Object.assign(node, { x: Math.min(x, 10000), y: Math.min(y, 10000) });
    if (node.next) walk(byId.get(node.next), x + 280);
    if (node.otherwise) {
      y += 130;
      walk(byId.get(node.otherwise), x + 280);
    }
  }
  for (const node of [...nodes.filter(({ id }) => !led.has(id)), ...nodes]) {
    if (walked.has(node)) continue;
    walk(node, 60);
    y += 130;
  }
  return { nodes };
}

export function describeGame(project: GameProject, offset: unknown = 0) {
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > project.nodes.length) {
    throw new Error('Choose an object offset from 0 to ' + project.nodes.length + '.');
  }
  const next = offset + 32;
  const yaw = movementYaw(openingCamera(project));
  const dx = Number(Math.sin(yaw).toFixed(5)), dz = Number(Math.cos(yaw).toFixed(5));
  return JSON.stringify({
    name: project.name, script: 'game.' + (project.language ?? 'js'),
    backend: project.backend ? 'backend/index.' + project.backend.language + ' + backend/schema.sql' : 'none',
    ...Object.fromEntries(settings.map((key) => [key, project[key as keyof GameProject]])),
    // An imported panorama is a picture of 700 kB.
    environment: project.environment && { ...project.environment, rgbe: undefined },
    sounds: project.sounds && Object.keys(project.sounds),
    camera: project.camera && { position: project.camera.position, target: project.camera.target, fov: project.camera.fov, follow: project.camera.follow },
    initialMovementXZ: { w: [-dx, -dz], d: [dz, -dx], s: [dx, dz], a: [-dz, dx] },
    gravity: project.physics?.gravity, tickRate: project.physics?.tickRate, openSpace: project.physics?.floor === null || undefined,
    objects: project.nodes.length, player: project.nodes.find((n) => n.role === 'player')?.id ?? null,
    pickups: project.nodes.filter((n) => n.role === 'pickup').length,
    levels: project.levels?.map(({ id }) => id),
    nodes: project.nodes.slice(offset, next).map((node) => ({
      ...Object.fromEntries(nodeFields.map((key) => [key, node[key as keyof GameNode]])),
      body: node.body && Object.fromEntries(bodyFields.map((key) => [key, node.body?.[key as keyof NonNullable<GameNode['body']>]])),
    })),
    nextOffset: next < project.nodes.length ? next : undefined,
  });
}

export function inspectGame(files: Files, input: Input) {
  return describeGame(projectFromFiles(files), input.offset);
}

export function editGamePlan(input: Input, files: Files) {
  fields(input, [...settings, 'nodes', 'remove', 'clear', 'backend', 'camera', 'gravity', 'tickRate', 'openSpace']);
  const before = projectFromFiles(files);
  const project: GameProject = { ...before, nodes: [...before.nodes] };
  const { nodes = [], remove = [], clear: cleared, backend, camera, gravity, tickRate, openSpace, ...changes } = input;
  if (!Array.isArray(nodes) || !Array.isArray(remove)) throw new Error('nodes and remove must be arrays.');
  if (nodes.length > maxNodes || remove.length > maxNodes) throw new Error('Too many object changes.');
  if (camera !== undefined) project.camera = cameraFrom(camera, project.camera);
  if (openSpace !== undefined && typeof openSpace !== 'boolean') throw new Error('openSpace is true or false.');
  if (gravity !== undefined || tickRate !== undefined || openSpace !== undefined) {
    project.physics = {
      ...project.physics, ...(gravity !== undefined ? { gravity } : {}), ...(tickRate !== undefined ? { tickRate } : {}),
      ...(openSpace !== undefined ? { floor: openSpace ? null : 0 } : {}),
    } as GameProject['physics'];
  }
  if (changes.graph !== undefined) changes.graph = placeBlocks(changes.graph, before.graph);
  const ids = new Set<string>();
  for (const id of remove) {
    const index = project.nodes.findIndex((node) => node.id === id);
    if (index < 0) throw new Error('No such object to remove. Check ids with inspect_game.');
    project.nodes.splice(index, 1);
    ids.add(id);
  }
  for (const item of nodes) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string') {
      throw new Error('Each object needs an id.');
    }
    fields(item, [...nodeFields, 'body', 'clear']);
    const { clear: gone, ...patch } = item as Input & { id: string };
    if (patch.body !== undefined) {
      fields(patch.body, bodyFields);
      validateBody(patch.body);
    }
    if (ids.has(patch.id)) throw new Error('Specify each object id once per call.');
    ids.add(patch.id);
    const index = project.nodes.findIndex((node) => node.id === patch.id);
    if (index < 0) {
      const kinds: GameNode['kind'][] = [...primitives, ...models, 'terrain'];
      const kind = kinds.find((item) => item === patch.kind);
      if (!kind) throw new Error('New objects need a supported kind.');
      project.nodes.push(makeNode(kind, patch.id, patch));
    } else {
      const original = project.nodes[index];
      if (patch.kind !== undefined && patch.kind !== original.kind) throw new Error('Use a new id when changing an object kind.');
      project.nodes[index] = { ...original, ...patch };
      if (patch.body !== undefined) project.nodes[index].body = { ...original.body, ...patch.body };
      clear(project.nodes[index], gone, nodeExtras);
    }
  }
  if (backend !== undefined) {
    const manifest = JSON.parse(String(files.get('manifest.json')?.content));
    if (project.backend || manifest.databases?.some((db: { name?: string; file?: string }) => db.name === 'game' || db.file === 'game.db')
      || [...files.keys()].some((path) => path.startsWith('backend/') || path === 'game.db')) {
      throw new Error('A backend or database already exists. Read and edit its files directly.');
    }
    project.backend = createGameBackend(language(backend));
  }
  Object.assign(project, changes);
  clear(project, cleared, extras);
  validateProject(project);
  // The game leaves out a clip that is not there without a word.
  const clips = Object.keys(project.sounds ?? {});
  const wanted = [...changes.music ? [project.music] : [], ...project.nodes.filter(({ id }) => ids.has(id)).map((node) => node.sound),
    ...changes.graph ? project.graph!.nodes.filter((node) => node.kind === 'sound') : []];
  for (const sound of wanted) {
    if (sound && !clips.includes(sound.clip)) throw new Error('No sound clip ' + sound.clip + '. This project has ' + (clips.join(', ') || 'none') + '. A person adds clips in Game Studio.');
  }
  const records = gameFileChanges(files, before, project);
  return { project, records };
}
