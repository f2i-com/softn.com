// Clips as they are kept in a project: named base64 audio data URLs.
import { maxSoundBytes, maxSounds, validClipName, type GameNode, type GameProject, type NodeSound } from '@softn/game';

type Sounds = Record<string, string>;
type Change = Partial<GameProject>;

function base64(bytes: Uint8Array) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

const starts = (bytes: Uint8Array, text: string, at = 0) => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

/** What the bytes are. A file name or the browser's guess can be wrong. */
export function audioType(bytes: Uint8Array) {
  if (starts(bytes, 'RIFF') && starts(bytes, 'WAVE', 8)) return 'wav';
  if (starts(bytes, 'OggS')) return 'ogg';
  if (starts(bytes, 'ftyp', 4)) return 'mp4';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  // Layer III only. An ADTS stream starts with the same eleven bits.
  if (starts(bytes, 'ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2)) return 'mpeg';
}

export const soundBytes = (sounds: Sounds = {}) => Object.values(sounds).reduce((n, url) => n + url.length, 0);
export const megabytes = (bytes: number) => bytes < 100 * 1024 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';
/** Rounded one way, so that a file never seems to fit in the room it is refused for. */
const amount = (bytes: number, round: (n: number) => number) => bytes < 100 * 1024 ? round(bytes / 1024) + ' KB' :
  (round(bytes / 1024 / 1024 * 10) / 10).toFixed(1) + ' MB';

export function freeName(wanted: string, taken: Sounds) {
  const base = wanted.replace(/\.[^.]*$/, '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^[^a-zA-Z]+|-+$/g, '').slice(0, 56) || 'sound';
  let name = base;
  for (let i = 2; Object.prototype.hasOwnProperty.call(taken, name); i++) name = base + '-' + i;
  return name;
}

export interface SoundFile {
  name: string;
  /** The start of a file that is too large anyway is enough. */
  bytes: Uint8Array;
  /** Bytes of the whole file. */
  size?: number;
  /** The browser could not read it. */
  damaged?: boolean;
}
const inWords = (names: string[]) => names.length < 2 ? names.join() : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];

/** Add the files that can be used and say why the others were not. */
export function addSounds(project: GameProject, files: SoundFile[]) {
  const sounds: Sounds = { ...project.sounds };
  const added: string[] = [], refused: string[] = [], surplus: string[] = [];
  for (const { name, bytes, size = bytes.length, damaged } of files) {
    const type = audioType(bytes);
    if (!type) { refused.push(name + ' is not a WAV, MP3, Ogg, M4A or WebM sound.'); continue; }
    if (damaged) { refused.push(name + ' is damaged and cannot be played.'); continue; }
    if (Object.keys(sounds).length >= maxSounds) { surplus.push(name); continue; }
    const head = 'data:audio/' + type + ';base64,';
    // The text in the project is a third larger than the file. Say what the file may be.
    const room = Math.max(0, Math.floor((maxSoundBytes - soundBytes(sounds) - head.length) / 4) * 3);
    if (size > room) {
      refused.push(name + ' is ' + amount(size, Math.ceil) + ' and there is room for ' + amount(room, Math.floor) + '.' +
        (type === 'wav' ? ' A WAV file is large. Save it as MP3 or Ogg.' : ' Use a shorter clip or a lower bit rate.'));
      continue;
    }
    const id = freeName(name, sounds);
    sounds[id] = head + base64(bytes);
    added.push(id);
  }
  if (surplus.length) refused.push('A project holds up to ' + maxSounds + ' sounds, so ' + (surplus.length > 3 ? surplus.length + ' files were' :
    inWords(surplus) + (surplus.length > 1 ? ' were' : ' was')) + ' not added.');
  const more = refused.length - 3;
  const error = !refused.length ? undefined : [...(added.length ? ['Added ' + (added.length > 5 ? added.length + ' sounds' : inWords(added)) + '.'] : []),
    ...refused.slice(0, 3), ...(more > 0 ? [more + (more > 1 ? ' more files were' : ' more file was') + ' not added.'] : [])].join('\n');
  return { change: added.length ? { sounds } as Change : undefined, added, error };
}

/** Whether this browser fails to open a sound that it says it can play. */
export async function isDamaged(bytes: Uint8Array) {
  const type = audioType(bytes), clip = document.createElement('audio');
  if (!type || !clip.canPlayType?.('audio/' + type)) return false;
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/' + type }));
  try {
    return await new Promise<boolean>(resolve => {
      clip.onerror = () => resolve(true);
      clip.oncanplay = () => resolve(false);
      // A phone may load nothing before a tap. The file is given the benefit of the doubt.
      setTimeout(() => resolve(false), 3000);
      clip.preload = 'auto';
      clip.src = url;
      clip.load();
    });
  } finally {
    clip.onerror = null;
    clip.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

/** Where a clip is used, in words for the list. A script is searched for the name in quotes. */
export function soundUsers(project: GameProject, clip: string) {
  const plays = (n: GameNode) => n.sound?.clip === clip;
  const users = project.nodes.filter(plays).map(n => n.name);
  users.push(...project.prefabs?.filter(p => p.nodes.some(plays)).map(p => 'the prefab ' + p.name) ?? []);
  if (project.music?.clip === clip) users.unshift('Music');
  if (project.graph?.nodes.some(n => n.kind === 'sound' && n.clip === clip)) users.push('Logic');
  if (inScript(project, clip)) users.push('Script');
  return users;
}
const inScript = ({ code }: GameProject, clip: string) => !!code &&
  ['"' + clip + '"', "'" + clip + "'", '`' + clip + '`', 'sounds.' + clip].some(text => code.includes(text));

/** The objects of the scene and of the prefab library that play a clip. */
function withSound(project: GameProject, clip: string, change: (sound: NodeSound) => NodeSound | undefined): Change {
  const uses = (n: GameNode) => n.sound?.clip === clip;
  const map = (nodes: GameNode[]) => nodes.some(uses) ? nodes.map(n => uses(n) ? { ...n, sound: change(n.sound!) } : n) : nodes;
  const nodes = map(project.nodes);
  const prefabs = project.prefabs?.map(p => { const next = map(p.nodes); return next === p.nodes ? p : { ...p, nodes: next }; });
  return { ...(nodes !== project.nodes ? { nodes } : {}), ...(prefabs?.some((p, i) => p !== project.prefabs![i]) ? { prefabs } : {}) };
}

/** Give a clip another name everywhere but in the script. */
export function renameSound(project: GameProject, from: string, to: string): Change | undefined {
  if (from === to || !validClipName(to) || Object.prototype.hasOwnProperty.call(project.sounds, to)) return;
  return { sounds: Object.fromEntries(Object.entries(project.sounds!).map(([id, url]) => [id === from ? to : id, url])),
    ...(project.music?.clip === from ? { music: { ...project.music, clip: to } } : {}),
    ...withSound(project, from, sound => ({ ...sound, clip: to })),
    ...(project.graph?.nodes.some(n => n.kind === 'sound' && n.clip === from) ? { graph: { nodes: project.graph.nodes.map(n =>
      n.kind === 'sound' && n.clip === from ? { ...n, clip: to } : n) } } : {}) };
}

/** Remove a clip with the music and the object sounds that play it. A Logic
 * block stays and shows that its clip is missing, so no wire is lost. */
export function removeSound(project: GameProject, clip: string): Change {
  const { [clip]: _, ...rest } = project.sounds!;
  return { sounds: Object.keys(rest).length ? rest : undefined,
    ...(project.music?.clip === clip ? { music: undefined } : {}),
    ...withSound(project, clip, () => undefined) };
}
