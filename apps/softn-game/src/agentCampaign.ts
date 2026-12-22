import {
  createGameBackend, createProject, levelIdPattern, makeNode, validateProject, type GameBackend, type GameProject,
} from '@softn/game';
import { compileDesign } from './agentDesign';
import { bundleGame, embeddedLevel } from './bundle';

export const campaignGuide = [
  'Home and each levels/<id>/ folder need one design.json (compact collection design) or <name>.game.json (editable GameProject version 1).',
  'Choose a unique lowercase level id, start with a letter and reserve home. To travel use game.travel("summit", {hasKey:true}). Read game.levelId, game.previousLevel, game.stats and game.totalScore. Observe until the new scene is ready.',
  'Use game.ts or game.js per scene. Optional same-language src/*.ts or src/*.js fragments concatenate in filename order before game.*, in one module without imports. Each module allows 100000 characters.',
  'A separate script replaces the default design hooks, including hazards, touch E and locked prizes. Alternatively a .game.json may contain code and language. Omit levels, backend and worldCells from the JSON.',
  'Keep assets inline. To share one model between objects, prefabs and levels, use model.source = "assets/fox.gltf" with a root assets/fox.gltf text file. Embed buffers and images as data URLs. Up to 128 files, 16 MiB of sources, 32 MiB after resolving models.',
  'Export start(game), update(game, dt), collect(game, node), interact(game, node), win(game) or contact(game, event). Publish JSON with publicState(game). Extra game.interact targets use commands(game) returning [{id, available}] and use(game, target) returning true on success.',
  'In a .game.json, camera.follow = {mode, distance, height, smoothing} keeps the camera on the player. Modes: behind, side, above, first-person. controls = {look:"lock"} turns a behind or first-person view with the mouse after a click, and look:"drag" while dragging. Gamepads work unless controls.gamepad is false.',
  'Read game.input in update(game, dt) for keys, touch and gamepads alike: moveX, moveY, lookX, lookY, drive, brake, held("jump") and pressed("use"). Actions: left, right, forward, backward, jump, use. In a hint, game.input.nameOf("use") is the key or button the player has in hand. A vehicle takes game.physics.setVehicleInput(id, game.input.drive, game.input.moveX, game.input.brake).',
  'interaction = {radius, objective, message, requires?, again?} on a scenery object makes it usable, once or each time with again:true. game.finish("win") or game.finish("lose") ends the run, and game.outcome tells which. Export lose(game) to hear of a loss. Named numbers: game.setNumber("lives", 3), game.numbers.get("lives"). game.say(text) shows a message.',
  'In a .game.json, graph = {nodes:[{id, kind, x, y, next?, otherwise?, ...}]} holds rules without script. Events include start, collect, timer{seconds, repeat}, enter{target, radius}, interact{target} and fall{below}. Conditions include number{name, compare, value}. Actions include set{name, mode:"set" or "add", value}, message{text}, sound{clip}, wait{seconds}, end{result:"win" or "lose"}, restart and travel{level}. To let the player fall between solid bodies, set physics.floor = null and a radius past their edges, then {"id":"gap","kind":"fall","below":-5,"x":60,"y":80,"next":"lost"} with {"id":"lost","kind":"end","result":"lose","x":340,"y":80}.',
  'Look and sound in a .game.json: environment.sky = {style:"clear" or "clouds", zenith, horizon, cover, drift}, sunDirection = {elevation, azimuth}, sunColor, shadows = {distance} for a scene wider than 14 units, sounds = {name: "data:audio/..."}, sound = {clip, on:"start", "pickup", "touch" or "interact", volume} on an object, music = {clip, volume}. hud = {items:[{id, kind:"score", at:"top-left"}], title, win, lose} draws screens for people. Headless runs have no hud and no title to wait for.',
  'Collect all pickups or return true from terminal(game) to finish. Call game.travel before finishing an intermediate scene. At 60 ticks/s, forward is -Z with the starter camera. No graphics or browser clock in headless runs.',
  'Optional shared API uses backend/main.ts or .js and backend/schema.sql. Define handleRequest(req), sqlite.open("game.db") and fetch("/api/...") from the guest. Use async start for initial data. The temporary DB follows travel and resets on softn_reset.',
].join('\n');

// One editable scene becomes one sandbox module. These helpers neither evaluate
// source nor resolve file imports against the editor, local disk or network.
type Source = Map<string, string>;
const scriptPath = /^(?:game|src\/[A-Za-z0-9_-]{1,64})\.(?:js|ts)$/;
const scenePath = /^(?:design\.json|[A-Za-z0-9_-]{1,64}\.game\.json)$/;
const modelPath = /^assets\/[A-Za-z0-9_-]{1,64}\.gltf$/;
const localAsset = /^data:(?:application\/(?:octet-stream|gltf-buffer)|image\/(?:png|jpeg|webp));base64,[A-Za-z0-9+/]+={0,2}$/i;
type ModelSources = {assets: Map<string, {source:string; size:number; used:boolean}>; remaining:number};

function parse(source: string, file: string, gltf = false): unknown {
  let root: unknown;
  try { root = JSON.parse(source); }
  catch { throw new Error('Invalid JSON in ' + file + '.'); }
  function inspect(value: unknown, depth: number) {
    if (depth > 48) throw new Error('Too much nesting in ' + file + '.');
    if (Array.isArray(value)) {
      for (const item of value) inspect(item, depth + 1);
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (['__proto__', 'constructor', 'prototype'].includes(key))
          throw new Error('Reserved JSON property in ' + file + '.');
        if (gltf && key === 'uri' && (typeof child !== 'string' || !localAsset.test(child)))
          throw new Error('Embed glTF buffers and images as data URLs in ' + file + '.');
        inspect(child, depth + 1);
      }
    } else if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('Use finite numbers in ' + file + '.');
    }
  }
  inspect(root, 0);
  return root;
}

function editableScene(input: unknown, file: string, models: ModelSources) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected a GameProject in ' + file + '.');
  if ('backend' in input || 'worldCells' in input || 'levels' in input)
    throw new Error('Omit backend, levels and worldCells from ' + file + '. Use source files for levels and backend.');
  const project = validateProject(input);
  if (project.agent === false) throw new Error('This scene disables agent testing. Check the agent setting in ' + file + '.');
  for (const node of [...project.nodes, ...(project.prefabs?.flatMap(p => p.nodes) ?? [])]) {
    if (node.model) {
      if (node.model.archiveId !== undefined) throw new Error('Use an editable model with inline source in ' + file + '.');
      if (modelPath.test(node.model.source)) {
        const asset = models.assets.get(node.model.source);
        if (!asset) throw new Error('Missing shared model ' + node.model.source + ' for ' + file + '.');
        // Charge every expansion before validating and serializing this level.
        // Many instances of a single tiny reference can otherwise exceed the
        // aggregate source limit even when each scene fits the SDK budget.
        if ((models.remaining -= asset.size) < 0) throw new Error('Expanded game sources exceed 32 MiB.');
        node.model.source = asset.source;
        if (asset.used) continue;
        asset.used = true;
      }
      const model = parse(node.model.source, file + ' glTF model', true);
      if (!model || typeof model !== 'object' || !('asset' in model)) throw new Error('Missing glTF asset in ' + file + '.');
    }
  }
  return project;
}

function scene(files: Source, id: string, models: ModelSources): GameProject {
  const scenes = Array.from(files.keys()).filter(path => scenePath.test(path));
  if (scenes.length !== 1) throw new Error(id + ' needs exactly one design.json or .game.json scene.');
  const filename = scenes[0];
  const path = id === 'home' ? filename : 'levels/' + id + '/' + filename;
  const input = parse(files.get(filename)!, path);
  const design = filename === 'design.json';
  const project = design ? compileDesign(input) : editableScene(input, path, models);
  if (!project.nodes.length || !project.name.trim() || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(project.name) ||
      project.name !== project.name.trim() || (id === 'home' && project.name.length > 64))
    throw new Error('Give ' + path + ' a visible title (up to 64 characters for home) and at least one object.');
  const scripts = Array.from(files.keys()).filter(name => scriptPath.test(name));
  if (scripts.length) {
    const language = scripts[0].endsWith('.ts') ? 'ts' : 'js';
    const entry = 'game.' + language;
    if (!files.get(entry)?.trim() || !scripts.every(name => name.endsWith('.' + language)))
      throw new Error(id + ' needs one game.js or game.ts with any src/ fragments in the same language.');
    if (!design && project.code !== undefined) throw new Error('Choose either code in ' + path + ' or a separate game script.');
    const parts = scripts.filter(name => name !== entry).sort();
    const code = [...parts, entry].map(name => files.get(name)!).join('\n;\n');
    if (!code.trim() || code.length > 100000) throw new Error(id + ' needs a nonempty game script up to 100,000 characters.');
    project.code = code;
    project.language = language;
  }
  return validateProject({...project, agent:true});
}

function backend(files: ReadonlyMap<string, string>): GameBackend | undefined {
  const ts = files.has('backend/main.ts'), js = files.has('backend/main.js');
  const schema = files.get('backend/schema.sql');
  if (!ts && !js && schema === undefined) return;
  const language = ts ? 'ts' : 'js';
  const code = files.get('backend/main.' + language);
  if (ts === js || !schema?.trim() || !code?.trim()) throw new Error('Provide backend/main.ts or backend/main.js and backend/schema.sql together.');
  return {language, code, schema};
}

export function compileCampaign(files: ReadonlyMap<string, string>): GameProject {
  if (files.size > 128) throw new Error('Use at most 128 campaign files.');
  const home: Source = new Map();
  const children = new Map<string, Source>();
  const models: ModelSources = {assets:new Map(), remaining:32 * 1024 * 1024};
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const [path, source] of files) {
    if (typeof source !== 'string') throw new Error('Use UTF-8 source text.');
    const size = encoder.encode(source).length;
    if ((bytes += size) > 16 * 1024 * 1024)
      throw new Error('Use at most 16 MiB of game sources.');
    if (modelPath.test(path)) {
      models.assets.set(path, {source, size, used:false});
      continue;
    }
    models.remaining -= size;
    if (/^backend\/(?:main\.(?:js|ts)|schema\.sql)$/.test(path)) continue;
    const parts = path.split('/');
    let folder = home;
    if (parts[0] === 'levels') {
      const id = parts[1];
      if (!id || !levelIdPattern.test(id) || id === 'home') throw new Error('Use lowercase level IDs starting with a letter. Home is reserved.');
      folder = children.get(id) ?? new Map();
      children.set(id, folder);
      if (children.size > 24) throw new Error('Use up to 24 destinations.');
      parts.splice(0, 2);
    }
    const name = parts.join('/');
    if (!scenePath.test(name) && !scriptPath.test(name))
      throw new Error('Unexpected campaign file. Use local scene, game, src/ and root backend files only.');
    folder.set(name, source);
  }

  const result = scene(home, 'home', models);
  const api = backend(files);
  if (api) result.backend = api;
  if (children.size) {
    let linkedBytes = 0;
    result.levels = Array.from(children.keys()).sort().map(id => {
      const data = bundleGame(scene(children.get(id)!, id, models));
      linkedBytes += data.length;
      if (linkedBytes > 12 * 1024 * 1024) throw new Error('Embedded games exceed the 12 MiB review budget.');
      return embeddedLevel(id, data);
    });
    result.levelMenu ??= false;
  }
  for (const [path, model] of models.assets)
    if (!model.used) throw new Error('Unused shared model ' + path + '. Reference it in model.source.');
  return validateProject(result);
}

// A local journal tests database continuity between two distinct ZIPP workers.
// Each scene remains editable. Neither imports code from a remote URL.
export function campaignStarter(name: string): Map<string, string> {
  const api = createGameBackend('ts');
  const home: GameProject = {
    ...createProject(name), background:'#b4dfea', speed:3, levelMenu:false,
    camera:{position:[0, 9, 8], target:[0, 0.3, 0], orthoHeight:11},
    nodes:[
      makeNode('island', 'meadow'),
      makeNode('fox', 'player', {role:'player', scale:[0.7, 0.7, 0.7]}),
      makeNode('gate', 'pass', {position:[0, 0, -3]}),
      makeNode('lantern', 'lamp', {position:[-1.2, 0, -2.6]}),
      makeNode('maple', 'grove', {position:[2, 0, 0.9]}),
      makeNode('maple', 'orchard', {position:[-2.4, 0, 0.2], scale:[0.8, 0.8, 0.8]}),
    ],
  };
  const summit = {
    name:'Moonlit Summit', ground:'#8894c6', background:'#171e42',
    pickups:[{id:'moonstone', x:0, z:-3, color:'#aefbfc'}],
    decorations:[
      {kind:'lantern', id:'west', x:-1, z:-3},
      {kind:'lantern', id:'east', x:1, z:-3},
      {kind:'fox', id:'scout', x:1.9, z:0, color:'#e2eaf5'},
    ],
  };
  return new Map([
    ['scene.game.json', JSON.stringify(home, null, 2)],
    ['src/route.ts', `const destination: string = 'summit';
const objective: string = 'Walk forward through the gate to the summit.';
`],
    ['game.ts', `let entryCount = 0;

export async function start() {
  const message = typeof document !== 'undefined' && document.getElementById('message');
  if (message) message.textContent = objective;
  const saved = await fetch('/api/scores', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name:'Trailhead', score:1})
  });
  if (!saved.ok) throw Error('Could not start the trail journal.');
  entryCount = (await saved.json()).scores.length;
}

export function publicState() {
  return {objective, destination, entryCount};
}

export function update(game) {
  const point = game.player.position;
  if (point.z < -2.5 && Math.abs(point.x) < 0.85) game.travel(destination, {crossed:true});
}
`],
    ['levels/summit/design.json', JSON.stringify(summit, null, 2)],
    ['levels/summit/game.js', `const objective = 'Claim the moonstone between the lanterns.';
let journalFound = false;

export async function start() {
  const message = typeof document !== 'undefined' && document.getElementById('message');
  if (message) message.textContent = objective;
  const response = await fetch('/api/scores');
  if (!response.ok) throw Error('Cannot read the trail journal.');
  journalFound = (await response.json()).scores.some(row => row.name === 'Trailhead');
}

export function publicState(game) {
  return {objective, journalFound, crossed:game.stats.crossed === true};
}
`],
    ['backend/main.ts', api.code], ['backend/schema.sql', api.schema],
  ]);
}
