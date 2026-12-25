import { openBundleArchive } from '@softn/bundle-format';
import { maxLevelBytes, type GameFile, type GameProject, type LevelLink } from '@softn/game';

// What the editor needs of the file formats from the start. bundle.ts adds the
// exporter, which carries the whole game SDK as text.

/** The most Game Studio reads back from a project file or an exported game. */
export const maxProjectBytes = 96 * 1024 * 1024;
export const reduceProject = 'Remove prefabs you no longer need, or link large levels by address.';
export const megabytes = (bytes: number) => Math.ceil(bytes / 1024 / 1024) + ' MB';

type JsonFile = string | { base64: string };

function toBase64(bytes: Uint8Array) {
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}

/** JSON holds no bytes. Files that are not text are written as base64. */
export function projectJson(project: GameProject) {
  if (!project.files) return JSON.stringify(project);
  const files = Object.fromEntries(Object.entries(project.files).map(([name, content]): [string, JsonFile] =>
    [name, typeof content === 'string' ? content : { base64: toBase64(content) }]));
  return JSON.stringify({ ...project, files });
}

/** The other way round, for the text of a project read from outside. */
export function filesFromJson(source: unknown): unknown {
  const files = (source as { files?: Record<string, JsonFile> } | null)?.files;
  if (!files || typeof files !== 'object') return source;
  return { ...source as object, files: Object.fromEntries(Object.entries(files).map(([name, content]): [string, GameFile] => {
    if (typeof content === 'string') return [name, content];
    if (typeof content?.base64 !== 'string') throw new Error('The file ' + name + ' is missing from this project. Open the .softn file of the game instead.');
    return [name, Uint8Array.from(atob(content.base64), c => c.charCodeAt(0))];
  })) };
}

/** The text of a .game.json file, refused when Open project would refuse it. */
export function projectFile(project: GameProject) {
  const text = projectJson(project);
  // A character takes three bytes at most. Only a project near the limit is worth encoding to measure.
  const size = text.length * 3 > maxProjectBytes ? new TextEncoder().encode(text).length : text.length;
  if (size > maxProjectBytes) {
    throw new Error('This project is ' + megabytes(size) + '. Open project accepts files up to 96 MB. ' + (project.files ? 'Use Share, Download .softn instead. Open project reads that file too.' : reduceProject));
  }
  return text;
}

export const starterCode = `// Hooks run inside ZIPP. Press Play to try changes.
export function start(game) {
  game.speed = game.project.speed;
}

export function collect(game, pickup) {
  // Give the player a small burst of speed.
  game.speed += 0.25;
}

export function update(game, dt) {
  // dt is in seconds. Try spinning the gate:
  // const gate = game.objects.get('gate');
  // if (gate) gate.rotation.y += dt;
}

export function win(game) {
  game.jump();
}
`;

/** The permissions a game needs to fetch its linked levels. */
export function levelPolicy(levels: LevelLink[] = []) {
  const hosts = Array.from(new Set(levels.flatMap(link => link.url ? [new URL(link.url).hostname] : [])));
  return hosts.length ? { net: { enabled: true, allowed_hosts: hosts } } : undefined;
}

export function inspectLevel(bytes:Uint8Array) {
  if(bytes.length>maxLevelBytes)throw new Error('Choose a Game Studio .softn file up to 16 MiB.');
  const zip=openBundleArchive(bytes);
  if(!zip.has('scene.json') || !zip.has('sdk.js') || !zip.has('game.js') && !zip.has('game.ts') ||
    (zip.declaredSize('manifest.json')??0)>65536 || (zip.declaredSize('scene.json')??0)>maxLevelBytes)
    throw new Error('Choose a game exported by SoftN Game Studio.');
  const read=(name:string)=>JSON.parse(new TextDecoder().decode(zip.read(name)));
  const scene=read('scene.json');
  if(read('manifest.json').engine!==2 || scene.version!==1 || !Array.isArray(scene.nodes) || typeof scene.name!=='string')
    throw new Error('Unsupported Game Studio scene.');
  return scene.name as string;
}

export function embeddedLevel(id:string,bytes:Uint8Array):LevelLink {
  const name=inspectLevel(bytes);
  let raw='';
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return {id,name,bundle:btoa(raw)};
}
