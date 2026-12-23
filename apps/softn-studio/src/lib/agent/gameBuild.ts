/**
 * What the agent builds in one step: objects made of shapes, copies of them, 2D
 * levels written as text, sprite sheets and sounds. Loaded with gameTools.ts.
 */
import type { FlatPiece, GameNode, GameProject, KitSprite, ModelPart, SoundWave, SpriteSheet, TileKind, Vec3 } from '../../../../shared/gameStudio';
import {
  attachedTo, carryAttached, chime, copyNodes, createFlatPiece, flatPieces, freeName, kitSheet, kitSprites, levelFromText, makeNode, maxNodes, modelFromParts,
  surfaceFields, surfaceKinds,
} from '../../../../shared/gameStudio';

export type Input = Record<string, unknown>;

export function fields(input: unknown, allowed: readonly string[], what = 'game field'): asserts input is Input {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected game properties as a JSON object.');
  const extra = Object.keys(input).filter((key) => !allowed.includes(key));
  if (extra.length) throw new Error('Unsupported ' + what + ' ' + extra.join(', ') + '. Allowed fields are ' + allowed.join(', ') + '.');
}

const vector = (value: unknown, lo = -10000, hi = 10000): value is Vec3 =>
  Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number' && n >= lo && n <= hi);

/** A material by name brings its colour and shine, which the same patch can change. */
export function dress(patch: Input): Input {
  if (patch.surface === undefined) return patch;
  const surface = (typeof patch.surface === 'string' ? { kind: patch.surface } : patch.surface) as NonNullable<GameNode['surface']>;
  if (!surfaceKinds.includes(surface?.kind)) throw new Error('Surfaces are ' + surfaceKinds.join(', ') + '.');
  return { ...surfaceFields(surface.kind), ...patch, surface };
}

/** Take an object with everything attached to it from `pivot` to `at`, turned and sized around it. */
function place(project: GameProject, id: string, { at, turn, size }: { at?: unknown; turn?: unknown; size?: unknown }, pivot: Vec3): GameProject {
  if (at !== undefined && !vector(at)) throw new Error('at is [x, y, z].');
  if (turn !== undefined && !(typeof turn === 'number' && Math.abs(turn) <= 36000)) throw new Error('turn is degrees around Y.');
  if (size !== undefined && !(typeof size === 'number' && size >= 0.01 && size <= 100)) throw new Error('size is a factor from 0.01 to 100.');
  let nodes = project.nodes;
  if (size !== undefined && size !== 1) {
    const all = attachedTo(nodes, id).add(id);
    nodes = nodes.map((node) => all.has(node.id) ? {
      ...node, scale: node.scale.map((n) => n * size) as Vec3,
      position: node.position.map((n, i) => pivot[i] + (n - pivot[i]) * size) as Vec3,
    } : node);
  }
  if (at !== undefined || turn !== undefined) {
    // Hang it on a point that moves, and take what follows from it.
    const point = 'pivot-of-' + id;
    const changes = carryAttached(
      [makeNode('box', point, { position: pivot }), ...nodes.map((node) => node.id === id ? { ...node, attach: point } : node)],
      new Map([[point, { position: at ?? ([...pivot] as Vec3), rotation: [0, turn ?? 0, 0] as Vec3 }]]),
    );
    nodes = nodes.map((node) => changes.has(node.id) ? { ...node, ...changes.get(node.id) } : node);
  }
  return { ...project, nodes };
}

/** Copies of objects with what is attached to them. Returns the IDs of the new ones.
 * `at` is where the copy goes, or where the point `pivot` of the original goes. */
export function addCopies(project: GameProject, copies: unknown, pivot?: Vec3): { project: GameProject; added: string[] } {
  if (!Array.isArray(copies) || copies.length > maxNodes) throw new Error('copies is an array of {of, id?, at?, turn?, size?}.');
  const added: string[] = [];
  for (const copy of copies) {
    fields(copy, ['of', 'id', 'at', 'turn', 'size'], 'copy field');
    const from = project.nodes.find((node) => node.id === copy.of);
    if (!from) throw new Error('No object ' + copy.of + ' to copy. Check ids with inspect_game.');
    const family = attachedTo(project.nodes, from.id);
    let made = copyNodes(project, [from, ...project.nodes.filter((node) => family.has(node.id))]);
    if (copy.id !== undefined) {
      if (typeof copy.id !== 'string' || project.nodes.some((node) => node.id === copy.id)) throw new Error('The id ' + copy.id + ' of a copy is taken.');
      const old = made[0].id, next = copy.id;
      made = made.map((node, i) => ({ ...node, ...(!i && { id: next }), ...(node.attach === old && { attach: next }) }));
    }
    project = place({ ...project, nodes: [...project.nodes, ...made] }, made[0].id, copy, pivot ?? from.position);
    added.push(made[0].id);
  }
  return { project, added };
}

const material = ['color', 'roughness', 'metalness', 'surface', 'glow', 'coat'];
const modelFields = ['id', 'name', 'parts', 'modifiers', 'smooth', 'position', 'rotation', 'scale', 'attach', 'role', 'body', 'group', 'hidden', ...material];

/** Objects of shapes. The first is what the others hang on, unless they say otherwise. */
export function buildModel(project: GameProject, input: Input) {
  fields(input, ['objects', 'at', 'turn', 'size', 'copies']);
  const { objects, copies = [], ...where } = input;
  if (!Array.isArray(objects) || !objects.length || objects.length > 64) throw new Error('objects is an array of 1 to 64 objects with an id and parts.');
  if (!Array.isArray(copies)) throw new Error('copies is an array of {at, turn?, size?}.');
  const made: GameNode[] = [], root = objects[0]?.id;
  for (const object of objects) {
    fields(object, modelFields, 'model field');
    const { id, parts, modifiers, attach, ...own } = dress(object) as Input & { id: string };
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) throw new Error('Each object needs an id of letters, digits, underscore or hyphen.');
    if (made.some((node) => node.id === id)) throw new Error('The id ' + id + ' is used twice.');
    const before = project.nodes.find((node) => node.id === id);
    if (before && !['mesh', 'box', 'sphere', 'cone', 'cylinder', 'fox'].includes(before.kind)) throw new Error('The object ' + id + ' cannot become a model. Use another id.');
    try {
      const { smooth, ...mesh } = modelFromParts(parts as ModelPart[], modifiers as []);
      const kept = before && { ...before, model: undefined, kind: undefined };
      made.push(makeNode('mesh', id, {
        ...kept, name: id[0].toUpperCase() + id.slice(1).replace(/[-_]/g, ' '), ...(before && { name: before.name }), smooth, ...mesh,
        ...own, attach: (attach as string | undefined) ?? (id === root ? before?.attach : root),
        ...((own.role === 'player' || before?.role === 'player') && { attach: undefined }),
      } as Partial<GameNode>));
    } catch (error) {
      throw new Error('Object ' + id + ': ' + (error instanceof Error ? error.message : error));
    }
  }
  const ids = new Set(made.map((node) => node.id));
  const model: GameProject = { ...project, nodes: [...project.nodes.filter((node) => !ids.has(node.id)), ...made] };
  // It is modelled around the origin, and goes from there to each place.
  const { project: done, added } = addCopies(model, copies.map((copy) => ({ ...(copy as object), of: root })), [0, 0, 0]);
  return { project: place(done, root, where, [0, 0, 0]), added: [...ids, ...added] };
}

/** Sheets by name: rows of characters, or the name of a ready one. */
export function editSprites(project: GameProject, input: Input): GameProject {
  fields(input, ['sheets', 'remove']);
  const { sheets = {}, remove = [] } = input;
  if (!sheets || typeof sheets !== 'object' || Array.isArray(sheets) || !Array.isArray(remove)) throw new Error('sheets is {name: sheet} and remove is an array of names.');
  const sprites: Record<string, SpriteSheet> = { ...project.sprites };
  for (const name of remove) {
    if (!Object.hasOwn(sprites, name)) throw new Error('There is no sheet ' + name + '.');
    delete sprites[name];
  }
  for (const [name, sheet] of Object.entries(sheets as Record<string, unknown>)) {
    if (typeof sheet === 'string') {
      if (!kitSprites.includes(sheet as KitSprite)) throw new Error('Ready sheets are ' + kitSprites.join(', ') + '.');
      sprites[name] = kitSheet(sheet as KitSprite);
      continue;
    }
    fields(sheet, ['width', 'height', 'palette', 'frames', 'clips', 'smooth'], 'sheet field');
    const before = sprites[name];
    const frames = (sheet.frames ?? before?.frames) as string[][] | undefined;
    // An imported picture stays when only its clips are changed.
    sprites[name] = { ...before, ...sheet, ...(sheet.frames !== undefined && { image: undefined }) } as SpriteSheet;
    if (frames && Array.isArray(frames[0])) {
      const target = sprites[name];
      target.height = (sheet.height ?? (sheet.frames ? frames[0].length : target.height)) as number;
      target.width = (sheet.width ?? (sheet.frames ? Math.max(...frames.flat().map((row) => String(row).length)) : target.width)) as number;
    }
  }
  return { ...project, sprites: Object.keys(sprites).length ? sprites : undefined };
}

/** A level written as rows of characters, in place of the one with the same id. */
export function buildLevel(project: GameProject, input: Input) {
  fields(input, ['rows', 'id', 'size', 'key', 'at']);
  const { rows, id = 'map', size, key, at = [0, 0] } = input;
  if (typeof id !== 'string' || !/^[a-zA-Z][\w-]{0,39}$/.test(id)) throw new Error('Choose a level id of letters, digits, underscore or hyphen.');
  if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite)) throw new Error('at is [x, y].');
  if (!project.flat) throw new Error('This is a 3D game. Start a 2D scene with create_game {"template":"blank-2d","replaceScene":true}.');
  const { view } = project.flat;
  const level = levelFromText({ rows: rows as string[], view, id, size: size as number | undefined, key: key as Record<string, TileKind> | undefined }, project.sprites);
  const old = project.nodes.filter((node) => node.id === id || node.id.startsWith(id + '-'));
  const player = project.nodes.find((node) => node.role === 'player');
  const nodes = level.nodes.flatMap((node) => {
    const position: Vec3 = [node.position[0] + (at[0] as number), node.position[1] + (at[1] as number), node.position[2]];
    // The player there is keeps its picture and settings, and goes to the new P.
    if (node.role === 'player' && player) return [{ ...player, position: [position[0], position[1], player.position[2]] as Vec3 }];
    return [{ ...node, position }];
  });
  const moved = nodes.some((node) => node === player || node.id === player?.id);
  const kept = project.nodes.filter((node) => !old.includes(node) || (node === player && !moved)).filter((node) => !(moved && node.id === player?.id));
  const counts = new Map<string, number>();
  for (const { kind, name } of level.nodes) if (kind === 'sprite') counts.set(name, (counts.get(name) ?? 0) + 1);
  return {
    project: { ...project, sprites: level.sprites, nodes: [...kept, ...nodes] },
    counts: [...counts].map(([name, count]) => count + ' ' + name),
    columns: Math.max(...(rows as string[]).map((row) => row.length)), high: (rows as string[]).length,
  };
}

/** A ready 2D object under the agent's own id. */
export function addPiece(project: GameProject, piece: unknown, id: string, patch: Partial<GameNode>) {
  if (!flatPieces.includes(piece as FlatPiece)) throw new Error('Ready 2D objects are ' + flatPieces.join(', ') + '.');
  if (!project.flat) throw new Error('Ready 2D objects are for a 2D game. Set flat first.');
  const { node, sprites } = createFlatPiece(piece as FlatPiece, project.flat.view, project.sprites);
  const position = patch.position && [patch.position[0], patch.position[1], patch.position[2] || node.position[2]] as Vec3;
  project.sprites = sprites;
  return { ...node, name: freeName(node.name, new Set(project.nodes.map((each) => each.name))), ...patch, ...(position && { position }), id, kind: node.kind } as GameNode;
}

/** Sounds from notes. A person adds recordings in Game Studio. */
export function addSounds(project: GameProject, input: unknown): GameProject['sounds'] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('sounds is {name: {notes: [[hertz, seconds]], wave?}}.');
  const sounds = { ...project.sounds };
  for (const [name, sound] of Object.entries(input)) {
    if (sound === null) { delete sounds[name]; continue; }
    fields(sound, ['notes', 'wave'], 'sound field');
    sounds[name] = chime(sound.notes as [number, number][], sound.wave as SoundWave | undefined);
  }
  return Object.keys(sounds).length ? sounds : undefined;
}
