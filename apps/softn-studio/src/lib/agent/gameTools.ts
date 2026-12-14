/**
 * Loaded only for a game. Both the wizard and the agent use Game Studio's
 * actual exporter and importer. They never run generated script in Studio.
 */
import type { GameNode, GameProject } from '@softn/game';
import {
  createGameBackend, createGrove, createProject, gameFileChanges, makeNode,
  gameScoreHook, maxNodes, models, movementYaw, playFiles, primitives, projectFromFiles, starterCode, validateBody, validateProject,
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

const settings = ['background', 'sun', 'bloom', 'speed', 'radius'];
const nodeFields = ['id', 'name', 'kind', 'position', 'scale', 'rotation', 'color', 'role', 'hidden', 'roughness', 'metalness'];
const bodyFields = ['type', 'shape', 'mass', 'friction', 'restitution', 'velocity'];

export function describeGame(project: GameProject, offset: unknown = 0) {
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > project.nodes.length) {
    throw new Error('Choose an object offset from 0 to ' + project.nodes.length + '.');
  }
  const next = offset + 32;
  const yaw = movementYaw(project.camera);
  const dx = Number(Math.sin(yaw).toFixed(5)), dz = Number(Math.cos(yaw).toFixed(5));
  return JSON.stringify({
    name: project.name, script: 'game.' + (project.language ?? 'js'),
    backend: project.backend ? 'backend/index.' + project.backend.language + ' + backend/schema.sql' : 'none',
    ...Object.fromEntries(settings.map((key) => [key, project[key as keyof GameProject]])),
    camera: project.camera && { position: project.camera.position, target: project.camera.target, fov: project.camera.fov },
    initialMovementXZ: { w: [-dx, -dz], d: [dz, -dx], s: [dx, dz], a: [-dz, dx] },
    gravity: project.physics?.gravity, tickRate: project.physics?.tickRate,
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
  fields(input, [...settings, 'nodes', 'remove', 'backend', 'camera', 'gravity', 'tickRate']);
  const before = projectFromFiles(files);
  const project: GameProject = { ...before, nodes: [...before.nodes] };
  const { nodes = [], remove = [], backend, camera, gravity, tickRate, ...changes } = input;
  if (!Array.isArray(nodes) || !Array.isArray(remove)) throw new Error('nodes and remove must be arrays.');
  if (nodes.length > maxNodes || remove.length > maxNodes) throw new Error('Too many object changes.');
  if (camera !== undefined) {
    fields(camera, ['position', 'target', 'fov']);
    if (!camera.position || !camera.target) throw new Error('Include camera position and target.');
    project.camera = { ...project.camera, ...camera } as GameProject['camera'];
  }
  if (gravity !== undefined || tickRate !== undefined) {
    project.physics = {
      ...project.physics, ...(gravity !== undefined ? { gravity } : {}), ...(tickRate !== undefined ? { tickRate } : {}),
    } as GameProject['physics'];
  }
  const ids = new Set<string>();
  for (const id of remove) {
    const index = project.nodes.findIndex((node) => node.id === id);
    if (index < 0) throw new Error('No such object to remove. Check ids with inspect_game.');
    project.nodes.splice(index, 1);
    ids.add(id);
  }
  for (const patch of nodes) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || typeof patch.id !== 'string') {
      throw new Error('Each object needs an id.');
    }
    fields(patch, [...nodeFields, 'body']);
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
  validateProject(project);
  const records = gameFileChanges(files, before, project);
  return { project, records };
}
