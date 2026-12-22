import { openBundleArchive } from '@softn/bundle-format';
import { maxLevelBytes, type GameProject, type LevelLink } from '@softn/game';

// What the editor needs of the file formats from the start. bundle.ts adds the
// exporter, which carries the whole game SDK as text.

/** The most Game Studio reads back from a project file or an exported game. */
export const maxProjectBytes = 96 * 1024 * 1024;
export const reduceProject = 'Remove prefabs you no longer need, or link large levels by address.';
export const megabytes = (bytes: number) => Math.ceil(bytes / 1024 / 1024) + ' MB';

/** The text of a .game.json file, refused when Open project would refuse it. */
export function projectFile(project: GameProject) {
  const text = JSON.stringify(project);
  // A character takes three bytes at most. Only a project near the limit is worth encoding to measure.
  const size = text.length * 3 > maxProjectBytes ? new TextEncoder().encode(text).length : text.length;
  if (size > maxProjectBytes) {
    throw new Error('This project is ' + megabytes(size) + '. Open project accepts files up to 96 MB. ' + reduceProject);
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
