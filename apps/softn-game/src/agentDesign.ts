import { createProject, followDefaults, makeNode, startingLight, validateProject, type GameProject, type Vec3 } from '@softn/game';
import { chooseSky, skies } from './skies';

// The tool advertises the same closed shapes that it reads. Only take data
// properties from JSON records. Never copy arbitrary fields into a GameProject.
interface Field<T> {
  schema: Record<string, unknown>;
  read(value: unknown, path: string): T;
}

function number(minimum: number, maximum: number, description: string): Field<number> {
  return {
    schema: { type: 'number', minimum, maximum, description },
    read(value, path) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum)
        throw Error(`${path} must be a number from ${minimum} to ${maximum}.`);
      return value;
    },
  };
}

function text(maxLength: number, description: string, pattern?: RegExp): Field<string> {
  return {
    schema: { type: 'string', minLength: 1, maxLength, description, ...(pattern && { pattern: pattern.source }) },
    read(value, path) {
      if (typeof value !== 'string' || value.length > maxLength || !value.trim() ||
          /[\p{Cc}\p{Cf}\p{Cs}]/u.test(value) || (pattern && !pattern.test(value)))
        throw Error(`${path} needs visible text up to ${maxLength} characters. ${description}`);
      return value.trim();
    },
  };
}

function kinds<const K extends string>(...options: K[]): Field<K> {
  return {
    schema: { type: 'string', enum: options },
    read(value, path) {
      const kind = options.find(k => k === value);
      if (!kind) throw Error(`${path} must be one of ${options.join(', ')}.`);
      return kind;
    },
  };
}

function flag(description: string): Field<boolean> {
  return {
    schema: { type: 'boolean', description },
    read(value, path) {
      if (typeof value !== 'boolean') throw Error(`${path} must be a boolean.`);
      return value;
    },
  };
}

const explained = <T>(field: Field<T>, description: string): Field<T> => ({ ...field, schema: { ...field.schema, description } });

function property(value: object, key: string, path: string) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor?.enumerable || !('value' in descriptor)) throw Error(`${path} must contain only JSON data.`);
  return descriptor.value as unknown;
}

function object<P extends Record<string, Field<unknown>>, K extends keyof P & string>(
  properties: P, required: K[], description: string,
) {
  type Values = { [Key in keyof P]: ReturnType<P[Key]['read']> };
  return {
    schema: {
      type: 'object', required, additionalProperties: false, description,
      properties: Object.fromEntries(Object.entries(properties).map(([key, field]) => [key, field.schema])),
    },
    read(value: unknown, path: string) {
      if (!value || typeof value !== 'object' || ![null, Object.prototype].includes(Object.getPrototypeOf(value)))
        throw Error(`${path} must be an object.`);
      const data: Record<string, unknown> = Object.create(null);
      for (const key of Reflect.ownKeys(value)) {
        if (typeof key !== 'string' || !Object.hasOwn(properties, key))
          throw Error(`${path} only accepts ${Object.keys(properties).join(', ')}.`);
        data[key] = properties[key].read(property(value, key, path), path + '.' + key);
      }
      for (const key of required) if (!Object.hasOwn(data, key)) throw Error(`${path}.${key} is required.`);
      return data as Pick<Values, K> & Partial<Omit<Values, K>>;
    },
  };
}

function list<T>(item: Field<T>, minItems: number, maxItems: number): Field<T[]> {
  return {
    schema: { type: 'array', items: item.schema, minItems, maxItems },
    read(value, path) {
      if (!Array.isArray(value) || value.length < minItems || value.length > maxItems ||
          Reflect.ownKeys(value).length !== value.length + 1)
        throw Error(`${path} must be an array of ${minItems} to ${maxItems} objects.`);
      return Array.from({length: value.length}, (_, i) => item.read(property(value, String(i), path), `${path}[${i}]`));
    },
  };
}

const color = text(7, 'Use #RRGGBB.', /^#[a-fA-F0-9]{6}$/);
const id = text(32, 'Unique ID starting with a letter. Reserve player, ground and rim.', /^[a-zA-Z][\w-]*$/);
const position = {
  x: number(-16, 16, 'Positive is right.'),
  z: number(-16, 16, 'Negative is forward.'),
  y: number(0, 8, 'Base height above floor. Defaults to 0.'),
  color,
};
const footprint = {
  width: number(0.1, 16, 'Full size on X.'),
  depth: number(0.1, 16, 'Full size on Z.'),
};
/** In the order of `skies`. */
const skyNames = ['clear', 'clouds', 'sunset', 'night'] as const;
const design = object({
  name: text(64, 'Give the game a title.'),
  speed: number(1, 8, 'Player speed in units per second. Defaults to 3.'),
  background: color,
  ground: color,
  terrain: explained(kinds('meadow', 'plain', 'none'), 'With none only blocks carry the player, and falling below them loses.'),
  camera: explained(kinds('overview', 'behind', 'side', 'above', 'first-person'), 'All but overview follow the player. Defaults to overview.'),
  sky: explained(kinds(...skyNames), 'Sky with matching light, in place of the background.'),
  screens: object({
    title: text(80, 'Shown before play, over a Play button.'), win: text(80, 'Shown after a win.'), lose: text(80, 'Shown after a loss.'),
  }, [], 'Titles of the screens around the game.'),
  player: object(position, ['x', 'z'], 'Start position and fox colour. Defaults to the origin.'),
  // Keep every gameplay target within the 64-entry public observation.
  pickups: list(object({
    id, ...position, kind: kinds('coin', 'sphere', 'box', 'cone'),
  }, ['id', 'x', 'z'], 'Collect all to win. Hover above y. Defaults to coin.'), 1, 20),
  blocks: list(object({
    id, ...position, ...footprint,
    height: number(0.1, 8, 'Full size on Y. Use steps up to 1 unit high for jumping.'),
  }, ['id', 'x', 'z', 'width', 'height', 'depth'], 'Solid wall or platform centred on x,z. Set y to the bottom.'), 0, 32),
  hazards: list(object({
    id, x: position.x, z: position.z, y: position.y, ...footprint,
  }, ['id', 'x', 'z', 'width', 'depth'], 'Red pad 0.18 high. Contact restarts the run. Jump over it or go around.'), 0, 12),
  unlockFinal: flag('If true, hide the last pickup until all quests are complete. Defaults to false.'),
  quests: list(object({
    id, ...position, kind: kinds('fox', 'lantern', 'gate'),
    message: text(80, 'Message on completing this objective.'),
    requires: text(32, 'Optional ID of an earlier quest in the list.'),
    radius: number(0.5, 4, 'Interaction range. Defaults to 1.5.'),
    again: flag('If true, it can be used again and repeats its message. Defaults to false.'),
  }, ['id', 'x', 'z', 'message'], 'Optional side quest. Interact with its ID before taking the final pickup.'), 0, 12),
  decorations: list(object({
    id, ...position, kind: kinds('maple', 'gate', 'lantern', 'fox', 'box', 'sphere', 'cone', 'cylinder'),
    scale: number(0.1, 3, 'Uniform scale. Defaults to 1.'),
    yaw: number(-360, 360, 'Rotation around Y in degrees.'),
  }, ['id', 'x', 'z', 'kind'], 'Scenery without collision.'), 0, 32),
}, ['name', 'pickups'], 'Design a collection game. Move at 60 ticks per second and collect all pickups to win.');

export const designSchema = design.schema;

// Only trusted source goes into game.js. All author input stays in scene.json.
// Sensors, objectives and pickup visibility work in the same Game in either
// mode. The optional HUD reads those rules and never drives simulation time.
const rules = `
function pending(game) {
  if (!unlockFinal) return [];
  return game.project.nodes.filter(n => n.interaction && !game.objectives.has(n.interaction.objective))
    .map(n => n.id);
}

function prize(game) {
  return game.pickups[game.pickups.length - 1];
}

function hint(text) {
  const node = typeof document !== 'undefined' && document.getElementById('message');
  if (node) node.textContent += '   ·   ' + text;
}

export function start(game) {
  if (unlockFinal && prize(game)) {
    game.objects.get(prize(game).id).visible = pending(game).length === 0;
    hint('Interact with every guide to reveal the final pickup');
  }
  if (game.project.nodes.some(n => n.body?.sensor)) hint('Jump over red pads or restart');
  if (game.project.physics.floor === null) hint('Do not fall');
}

export function interact(game) {
  if (unlockFinal && prize(game) && !pending(game).length && !game.inventory.has(prize(game).id)) {
    game.objects.get(prize(game).id).visible = true;
    hint('Final pickup unlocked!');
  }
}

export function contact(game, event) {
  if (game.terminal || !event.sensor || event.phase !== 'begin') return;
  const hit = event.a === game.playerId ? event.b : event.b === game.playerId ? event.a : null;
  if (hit) {
    game.restart();
    game.temporary.set('lastHazard', hit);
    hint('You hit a red pad. Try again!');
  }
}

export function publicState(game) {
  return {
    goal: 'Collect all pickups',
    outcome: game.outcome || null,
    lockedPickup: pending(game).length && prize(game) ? prize(game).id : null,
    requiredInteractions: pending(game),
    restartPads: game.project.nodes.filter(n => n.body?.sensor).map(n => ({
      id: n.id, centre: n.position, size: n.scale,
    })),
    lastHazard: game.temporary.get('lastHazard') || null,
  };
}

export function update(game) {
  const camera = game.camera;
  if (!camera.isOrthographicCamera) return;
  const zoom = Math.min(1, camera.aspect);
  if (camera.zoom !== zoom) {
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
  }
}
`;

const scale = (size: number): Vec3 => [size, size, size];

export function compileDesign(input: unknown): GameProject {
  const data = design.read(input, 'design');
  if (data.unlockFinal && !data.quests?.length) throw Error('unlockFinal needs at least one quest.');
  const player = data.player ?? {x: 0, z: 0};
  const floating = data.terrain === 'none';
  if (floating) {
    const under = (data.blocks ?? []).filter(b => Math.abs(player.x - b.x) <= b.width / 2 && Math.abs(player.z - b.z) <= b.depth / 2)
      .map(b => (b.y ?? 0) + b.height).filter(top => player.y === undefined || top <= player.y + 0.05);
    if (!under.length) throw Error('Without ground the player has to start over a block. Move one under it.');
    player.y ??= Math.max(...under);
  }
  const ids = new Set(['player', 'ground', 'rim', 'constructor', 'prototype']);
  const quests = new Set<string>();
  let radius = Math.max(3, Math.hypot(player.x, player.z));
  for (const list of [data.pickups, data.blocks, data.hazards, data.quests, data.decorations]) {
    for (const item of list ?? []) {
      if (ids.has(item.id)) throw Error(`ID ${item.id} is reserved or repeated. Choose another ID.`);
      ids.add(item.id);
      radius = Math.max(radius, Math.hypot(Math.abs(item.x) + ('width' in item ? item.width / 2 : 0),
        Math.abs(item.z) + ('depth' in item ? item.depth / 2 : 0)));
    }
  }
  radius += 1;
  const plain = data.terrain === 'plain';
  const diameter = plain ? 2 * radius + 0.8 : radius * 2.35;
  const project = createProject(data.name);
  const {nodes} = project;
  const ground = data.ground ?? '#8fbd70';
  if (floating) project.graph = { nodes: [
    { id: 'fall', kind: 'fall', below: Math.min(...data.blocks!.map(b => b.y ?? 0)) - 4, next: 'lost', x: 60, y: 80 },
    { id: 'lost', kind: 'end', result: 'lose', x: 340, y: 80 },
  ] };
  else if (plain) {
    nodes.push(
      makeNode('cylinder', 'rim', { name: 'Island base', color: '#48506e',
        position: [0, -0.5, 0], scale: [diameter - 0.25, 0.55, diameter - 0.25] }),
      makeNode('cylinder', 'ground', { name: 'Ground', color: ground,
        position: [0, -0.12, 0], scale: [diameter, 0.24, diameter] }),
    );
  } else {
    // Scale the grove's walkable radius. Keep the plants low on large maps.
    const size = radius / 4.45;
    nodes.push(makeNode('island', 'ground', { name: 'Meadow', color: ground, scale: [size, Math.min(size, 1), size] }));
  }
  nodes.push(makeNode('fox', 'player', { name: 'Player', role: 'player', color: player.color ?? '#fc773b',
    position: [player.x, player.y ?? 0, player.z], scale: scale(0.7),
    body: { type: 'dynamic', friction: 0, lockRotation: true,
      colliders: [{ shape: 'capsule', radius: 0.22, height: 0.9, offset: [0, 0.45, 0] }] } }));
  for (const item of data.pickups) {
    const kind = item.kind ?? 'coin';
    nodes.push(makeNode(kind, item.id, { name: item.id, role: 'pickup', color: item.color ?? '#ffc533',
      position: [item.x, (item.y ?? 0) + 0.58, item.z], scale: scale(kind === 'coin' ? 1 : 0.46) }));
  }
  for (const block of data.blocks ?? []) {
    nodes.push(makeNode('box', block.id, { name: block.id, role: 'solid', color: block.color ?? '#758dc0',
      position: [block.x, (block.y ?? 0) + block.height / 2, block.z], scale: [block.width, block.height, block.depth] }));
  }
  for (const pad of data.hazards ?? []) {
    const base = pad.y ?? 0;
    if (Math.abs(player.x - pad.x) <= pad.width / 2 + 0.22 && Math.abs(player.z - pad.z) <= pad.depth / 2 + 0.22 &&
        (player.y ?? 0) <= base + 0.18 && (player.y ?? 0) + 0.9 >= base)
      throw Error(`Move hazard ${pad.id} away from the starting position.`);
    nodes.push(makeNode('box', pad.id, { name: pad.id, color: '#ff3142', body: {type: 'static', sensor: true},
      position: [pad.x, base + 0.09, pad.z], scale: [pad.width, 0.18, pad.depth] }));
  }
  for (const npc of data.quests ?? []) {
    if (npc.requires && !quests.has(npc.requires)) throw Error(`Quest ${npc.id} must require an earlier quest ID.`);
    quests.add(npc.id);
    nodes.push(makeNode(npc.kind ?? 'fox', npc.id, { name: npc.id, color: npc.color ?? '#535577',
      position: [npc.x, npc.y ?? 0, npc.z], scale: scale(0.75),
      interaction: { message: npc.message, objective: npc.id, radius: npc.radius ?? 1.5,
        ...(npc.requires && {requires: npc.requires}), ...(npc.again && {again: true}) } }));
  }
  for (const prop of data.decorations ?? []) {
    const size = prop.scale ?? 1;
    const height = ['box', 'cone', 'sphere', 'cylinder'].includes(prop.kind) ? size / 2 : 0;
    nodes.push(makeNode(prop.kind, prop.id, { name: prop.id, ...(prop.color && {color: prop.color}),
      position: [prop.x, (prop.y ?? 0) + height, prop.z], rotation: [0, prop.yaw ?? 0, 0], scale: scale(size) }));
  }
  const { camera, screens } = data;
  if (camera && camera !== 'overview') {
    const inside = camera === 'behind' || camera === 'first-person';
    Object.assign(project, startingLight, {
      camera: { position: [player.x, 3, player.z + 8], target: [player.x, 1, player.z], fov: camera === 'first-person' ? 70 : 50,
        follow: { ...followDefaults[camera], ...(camera === 'behind' && {avoidWalls: true}) } },
      ...(inside && {controls: {look: 'drag', stick: true}}),
    });
    // Forward is away from the camera, as it is in the overview.
    nodes.find(n => n.id === 'player')!.rotation = [0, 180, 0];
  } else project.camera = {position: [0, 40, 28], target: [0, 0.3, 0], orthoHeight: diameter * 1.12};
  if (screens) project.hud = { items: [{id: 'score', kind: 'score', at: 'top-left'}],
    ...Object.fromEntries(Object.entries(screens).map(([name, title]) => [name, {title}])) };
  project.background = data.background ?? '#b4dfea';
  const sky = data.sky && skies[skyNames.indexOf(data.sky)];
  if (sky) Object.assign(project, chooseSky(sky, project));
  return validateProject({
    ...project, agent: true, speed: data.speed ?? 3, radius,
    code: (data.unlockFinal ? 'const unlockFinal = true;' : 'const unlockFinal = false;') + rules,
    physics: {floor: floating ? null : 0, tickRate: 120},
  });
}
