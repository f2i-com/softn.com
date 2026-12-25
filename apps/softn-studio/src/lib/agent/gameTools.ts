/**
 * Loaded only for a game. Both the wizard and the agent use Game Studio's
 * actual exporter and importer. They never run generated script in Studio.
 */
import type { CameraFollow, GameNode, GameProject, GraphNode, LandscapeBiome, LookOptions, SceneLight } from '@softn/game';
import {
  attachedTo, carryAttached, createFlatProject, createGameBackend, createGrove, createLandscape, createParticles, createProject, createShader, followDefaults,
  followModes, gameFileChanges, makeNode, gameScoreHook, maxNodes, models, movementYaw, openingCamera, particleStyles, playFiles, primitives,
  projectFromFiles, shaderStyles, sheetFrames, starterCode, upgradeRendering, validateBody, validateProject, type FlatTemplate,
} from '../../../../shared/gameStudio';
import { GAME_TEMPLATES, type Blueprint, type ProjectBrief, type VFSFile } from '../../types/studio';
import type { VFSChangeRecord } from '../../stores/vfsStore';
import { isPrivatePath } from '../paths';
import { accentFor, appIconSvg, APP_ICON_PATH, scaffoldProjectFiles } from '../studioProject';
import { addCopies, addPiece, addSounds, buildLevel, buildModel, dress, editSprites, fields, type Input } from './gameBuild';

type Files = ReadonlyMap<string, VFSFile>;

function language(value: unknown) {
  if (value !== 'js' && value !== 'ts') throw new Error('Choose js or ts.');
  return value;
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


function fromTemplate(template: unknown, name: string): GameProject {
  if (template !== undefined && !GAME_TEMPLATES.some((known) => known === template)) throw new Error('Choose ' + GAME_TEMPLATES.join(', ') + '.');
  if (typeof template === 'string' && template.endsWith('-2d')) {
    const project = createFlatProject(template.slice(0, -3) as FlatTemplate, name);
    if (project.nodes.length) project.sounds = addSounds(project, { pickup: { notes: [[988, 0.07], [1319, 0.2]] } });
    for (const node of project.nodes) if (node.role === 'pickup') node.sound = { clip: 'pickup', on: 'pickup', volume: 0.7 };
    return project;
  }
  return { ...(template === 'grove' ? createGrove() : arena()), name };
}

function starter(input: Input, brief: ProjectBrief | null): GameProject {
  fields(input, ['name', 'template', 'language', 'backend', 'replaceScene']);
  const name = input.name ?? brief?.appName ?? 'New game';
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 64) throw new Error('Choose a game title of 1 to 64 characters.');
  const project = fromTemplate(input.template ?? brief?.gameTemplate, name.trim());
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

/** Another scene for a game that is there already. Its script, API and sounds stay. */
export function replaceScenePlan(input: Input, files: Files) {
  fields(input, ['name', 'template', 'replaceScene']);
  if (input.replaceScene !== true) throw new Error('There is already a game here. Use inspect_game and edit_game, or pass replaceScene true to begin again with another scene.');
  const before = projectFromFiles(files);
  const { code, language: written, backend, sounds, agent, files: own, preload, manifest, settings: values } = before;
  const next = fromTemplate(input.template, typeof input.name === 'string' ? input.name : before.name);
  const project = validateProject({ ...next, code, language: written, backend, agent, files: own, preload, manifest, settings: values, sounds: { ...sounds, ...next.sounds } });
  return { project, records: gameFileChanges(files, before, project) };
}

/** What a project can do without. `clear` takes them away again. */
const extras = ['graph', 'hud', 'controls', 'environment', 'sunDirection', 'sunColor', 'shadows', 'music', 'lens', 'fog', 'lights', 'landscape', 'weather',
  'motion', 'fill', 'occlusion'];
const settings = ['background', 'sun', 'bloom', 'speed', 'radius', 'flat', ...extras];
const nodeExtras = ['interaction', 'sound', 'group', 'surface', 'glow', 'coat', 'smooth', 'attach', 'particles', 'shader'];
const nodeFields = ['id', 'name', 'kind', 'position', 'scale', 'rotation', 'color', 'role', 'hidden', 'roughness', 'metalness', 'sprite', 'flat', ...nodeExtras];
/** Changed field by field, so that one can be set without repeating the others. */
const merged = ['lens', 'fog', 'flat'] as const;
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

/** A mesh and a long program are told in numbers. */
function describeNode(node: GameNode, whole = false) {
  const { mesh, tiles, particles, shader, modifiers } = node;
  return {
    ...Object.fromEntries(nodeFields.map((key) => [key, node[key as keyof GameNode]])),
    body: node.body && Object.fromEntries(bodyFields.map((key) => [key, node.body?.[key as keyof NonNullable<GameNode['body']>]])),
    mesh: mesh && { vertices: mesh.vertices.length, faces: mesh.faces.length, modifiers: modifiers?.items.map(({ kind }) => kind) },
    tiles: tiles && (whole ? tiles : { size: tiles.size, columns: Math.max(...tiles.rows.map((row) => row.length)), rows: tiles.rows.length }),
    particles: particles && (whole ? particles : { style: particles.style }),
    shader: shader && { ...shader, program: shader.program && '(GLSL program)', graph: undefined },
  };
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
    sprites: project.sprites && Object.fromEntries(Object.entries(project.sprites).map(([name, sheet]) => [name, {
      size: sheet.width + 'x' + sheet.height, frames: sheetFrames(sheet), clips: sheet.clips && Object.keys(sheet.clips), imported: !!sheet.image || undefined,
    }])),
    camera: project.camera && { position: project.camera.position, target: project.camera.target, fov: project.camera.fov, orthoHeight: project.camera.orthoHeight, follow: project.camera.follow },
    initialMovementXZ: project.flat ? undefined : { w: [-dx, -dz], d: [dz, -dx], s: [dx, dz], a: [-dz, dx] },
    gravity: project.physics?.gravity, tickRate: project.physics?.tickRate, openSpace: project.physics?.floor === null || undefined,
    objects: project.nodes.length, player: project.nodes.find((n) => n.role === 'player')?.id ?? null,
    pickups: project.nodes.filter((n) => n.role === 'pickup').length,
    levels: project.levels?.map(({ id }) => id),
    nodes: project.nodes.slice(offset, next).map((node) => describeNode(node)),
    nextOffset: next < project.nodes.length ? next : undefined,
  });
}

export function inspectGame(files: Files, input: Input) {
  const project = projectFromFiles(files);
  if (input.id === undefined && input.sheet === undefined) return describeGame(project, input.offset);
  if (input.sheet !== undefined) {
    const sheet = project.sprites?.[String(input.sheet)];
    if (!sheet) throw new Error('No sheet ' + input.sheet + '. There ' + (project.sprites ? 'are ' + Object.keys(project.sprites).join(', ') : 'are none') + '.');
    return JSON.stringify({ sheet: input.sheet, ...sheet, image: sheet.image && '(imported picture)' });
  }
  const node = project.nodes.find(({ id }) => id === input.id);
  if (!node) throw new Error('No object ' + input.id + '.');
  return JSON.stringify({ ...describeNode(node, true), attached: [...attachedTo(project.nodes, node.id)] });
}

/** Settings that a patch adds to rather than replaces, and lists with their usual values. */
function completeSettings(changes: Input, project: GameProject) {
  for (const key of merged) if (changes[key] !== undefined) {
    if (key === 'flat' && !project.flat) throw new Error('This is a 3D game. Start a 2D scene with create_game {"template":"blank-2d","replaceScene":true}.');
    if (!changes[key] || typeof changes[key] !== 'object') throw new Error(key + ' is an object.');
    changes[key] = { ...(key === 'fog' && { color: project.background, density: 0.01 }), ...project[key], ...changes[key] };
  }
  if (changes.landscape !== undefined) {
    const patch = changes.landscape as { biome?: LandscapeBiome; seed?: number };
    const last = project.landscape;
    changes.landscape = { ...(last && (!patch?.biome || patch.biome === last.biome) ? last : createLandscape(patch?.biome, patch?.seed)), ...patch };
  }
  if (Array.isArray(changes.lights)) {
    changes.lights = changes.lights.map((light: Partial<SceneLight>, i) => ({
      id: 'light-' + (i + 1), name: 'Light ' + (i + 1), type: 'point', color: '#ffffff', intensity: 20,
      target: Array.isArray(light?.position) ? [light.position[0], light.position[1] - 1, light.position[2]] : undefined, ...light,
    }));
  }
}

/** A patch with the usual values of the effects it names. */
function completeNode(patch: Input): Input {
  const next = dress(patch);
  const { particles, shader } = next as { particles?: { style?: string }; shader?: { style?: string } };
  if (particles) {
    const style = particleStyles.find((known) => known === (particles.style ?? 'Fireflies'));
    if (!style) throw new Error('Particle styles are ' + particleStyles.join(', ') + '.');
    next.particles = { ...createParticles(style), ...particles };
  }
  if (shader) {
    const style = shaderStyles.find((known) => known === shader.style);
    if (!style || style === 'Program') throw new Error('Shader styles are ' + shaderStyles.filter((name) => name !== 'Program').join(', ') + '.');
    next.shader = { ...createShader(style), ...shader };
  }
  return next;
}

/** Every tool that changes the scene of a game, by name. */
export function sceneToolPlan(name: string, input: Input, files: Files) {
  if (name === 'edit_game') return { ...editGamePlan(input, files), note: '' };
  if (name === 'create_game') return { ...replaceScenePlan(input, files), note: 'The old scene is gone, and undo brings it back.' };
  const before = projectFromFiles(files);
  let project = before, note = '';
  if (name === 'upgrade_graphics') {
    fields(input, ['style', 'time', 'surfaces']);
    const upgraded = upgradeRendering(before, input as LookOptions);
    project = upgraded.project;
    note = 'Done:\n- ' + upgraded.changes.join('\n- ') + '\nRules, controls, physics and scripts are as they were.';
  } else if (name === 'model_object') {
    const { project: built, added } = buildModel(before, input);
    project = built;
    note = 'Built ' + added.map((id) => {
      const mesh = built.nodes.find((node) => node.id === id)?.mesh;
      return id + (mesh ? ' (' + mesh.faces.length + ' faces)' : '');
    }).join(', ') + '.';
  } else if (name === 'edit_sprites') {
    project = editSprites(before, input);
    note = 'Sheets now: ' + Object.keys(project.sprites ?? {}).join(', ') + '.';
  } else {
    const level = buildLevel(before, input);
    project = level.project;
    note = 'A level of ' + level.columns + ' columns and ' + level.high + ' rows' + (level.counts.length ? ' with ' + level.counts.join(', ') : '') + '.';
  }
  validateProject(project);
  return { project, note, records: gameFileChanges(files, before, project) };
}

export function editGamePlan(input: Input, files: Files) {
  fields(input, [...settings, 'nodes', 'copies', 'remove', 'clear', 'backend', 'camera', 'gravity', 'tickRate', 'openSpace', 'sounds']);
  const before = projectFromFiles(files);
  let project: GameProject = { ...before, nodes: [...before.nodes] };
  const { nodes = [], copies = [], remove = [], clear: cleared, backend, camera, gravity, tickRate, openSpace, sounds, ...changes } = input;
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
  if (sounds !== undefined) project.sounds = addSounds(project, sounds);
  completeSettings(changes, before);
  const ids = new Set<string>();
  for (const id of remove) {
    const index = project.nodes.findIndex((node) => node.id === id);
    if (index < 0) {
      // It went with the object it was attached to.
      if (ids.has(id) && before.nodes.some((node) => node.id === id)) continue;
      throw new Error('No such object to remove. Check ids with inspect_game.');
    }
    const gone = attachedTo(project.nodes, id).add(id);
    project.nodes = project.nodes.filter((node) => !gone.has(node.id));
    for (const each of gone) ids.add(each);
  }
  for (const item of nodes) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string') {
      throw new Error('Each object needs an id.');
    }
    fields(item, [...nodeFields, 'body', 'tiles', 'piece', 'clear']);
    const { clear: gone, piece, ...patch } = completeNode(item) as Input & { id: string };
    if (patch.body !== undefined) {
      fields(patch.body, bodyFields);
      validateBody(patch.body);
    }
    if (ids.has(patch.id)) throw new Error('Specify each object id once per call.');
    ids.add(patch.id);
    const index = project.nodes.findIndex((node) => node.id === patch.id);
    if (index < 0) {
      if (piece !== undefined) {
        project.nodes.push(addPiece(project, piece, patch.id, patch));
        continue;
      }
      const kinds: GameNode['kind'][] = [...primitives, ...models, 'terrain', 'sprite', 'tiles'];
      const kind = kinds.find((item) => item === patch.kind);
      if (!kind) throw new Error('New objects need a supported kind' + (project.flat ? ' or piece' : '') + '. Use model_object for a shape of your own.');
      project.nodes.push(makeNode(kind, patch.id, patch));
    } else {
      if (piece !== undefined) throw new Error('piece is for a new object. ' + patch.id + ' exists.');
      const original = project.nodes[index];
      if (patch.kind !== undefined && patch.kind !== original.kind) throw new Error('Use a new id when changing an object kind.');
      for (const key of ['flat', 'sprite', 'tiles'] as const) if (patch[key] && original[key]) patch[key] = { ...original[key], ...patch[key] };
      project.nodes[index] = { ...original, ...patch };
      if (patch.body !== undefined) project.nodes[index].body = { ...original.body, ...patch.body };
      clear(project.nodes[index], gone, [...nodeExtras, 'flat', 'body']);
    }
  }
  // What is attached goes along, except for what this call puts in a place itself.
  const patched = new Map((nodes as Partial<GameNode>[]).filter(({ id }) => before.nodes.some((node) => node.id === id))
    .map((patch) => [patch.id!, { ...patch, ...(patch.position && { position: patch.position }) }]));
  if ([...patched.values()].some((patch) => patch.position || patch.rotation)) {
    const carried = carryAttached(before.nodes, patched);
    project.nodes = project.nodes.map((node) => {
      const to = patched.get(node.id)?.position || patched.get(node.id)?.rotation || !before.nodes.some(({ id }) => id === node.id) ? undefined : carried.get(node.id);
      return to?.position ? { ...node, position: to.position, ...(to.rotation && { rotation: to.rotation }) } : node;
    });
  }
  if (project.nodes.length > maxNodes) throw new Error('A scene can have ' + maxNodes + ' objects.');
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
  const copied = addCopies(project, copies);
  project = copied.project;
  for (const id of copied.added) ids.add(id);
  validateProject(project);
  // The game leaves out a clip that is not there without a word.
  const clips = Object.keys(project.sounds ?? {});
  const wanted = [...changes.music ? [project.music] : [], ...project.nodes.filter(({ id }) => ids.has(id)).map((node) => node.sound),
    ...changes.graph ? project.graph!.nodes.filter((node) => node.kind === 'sound') : []];
  for (const sound of wanted) {
    if (sound && !clips.includes(sound.clip)) throw new Error('No sound clip ' + sound.clip + '. This project has ' + (clips.join(', ') || 'none') + '. Make one with sounds.');
  }
  const records = gameFileChanges(files, before, project);
  return { project, records };
}
