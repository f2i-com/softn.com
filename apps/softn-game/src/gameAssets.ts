import { isScript, primitives, type GameFile, type GameNode, type GamePrefab, type GameProject, type NodeKind } from '@softn/game';

/** Something of the open game that another copy can be put into its scene. */
export type OwnAsset = `own:${string}`;
export interface OwnObject {
  asset: OwnAsset;
  /** Short, for its card. */
  name: string;
  /** How many of it the scene has. */
  count: number;
  /** The object, and after it everything attached to it. */
  nodes: GameNode[];
  prefab?: GamePrefab;
}
export const isOwn = (asset: string): asset is OwnAsset => asset.startsWith('own:');

/** "Yard / Lamp 12" is one of the lamps, and so is "Lamp L". */
const shortName = (name: string) => name.split(/ [/·] /).pop()!.trim() || name;
const withoutNumber = (name: string) => name.replace(/(?:[\s_#-]*\d+| [LR])$/, '') || name;
const isPrimitive = (kind: NodeKind) => (primitives as readonly NodeKind[]).includes(kind);

/** An object with everything that goes along with it, itself first. */
function withAttached(node: GameNode, children: ReadonlyMap<string, GameNode[]>) {
  const all = [node];
  for (let i = 0; i < all.length; i++) for (const child of children.get(all[i].id) ?? []) if (!all.includes(child)) all.push(child);
  return all;
}

/**
 * What the scene of a game is made of, each thing once: objects that show the same model,
 * and simple shapes that have the same name but for a number, are one of them.
 */
export function gameObjects(project: GameProject): OwnObject[] {
  const children = new Map<string, GameNode[]>(), ids = new Set(project.nodes.map(n => n.id));
  for (const node of project.nodes) if (node.attach && ids.has(node.attach)) children.set(node.attach, [...children.get(node.attach) ?? [], node]);
  const scripted = Object.keys(project.files ?? {}).some(isScript);
  const found = new Map<string, OwnObject>();
  for (const node of project.nodes) {
    if (node.prefab || node.attach && ids.has(node.attach)) continue;
    // Scripts keep a material of their own on a shape that nobody sees. It is no thing of the game.
    if (scripted && node.shader && isPrimitive(node.kind)) continue;
    const name = shortName(node.name), plain = withoutNumber(name);
    // A model is a long text. As a key of its own it is compared without being copied.
    const key = node.model ? node.model.source : node.tiles ? 'tiles ' + node.id :
      node.sprite ? 'sprite ' + node.sprite.sheet + ' ' + (node.sprite.clip ?? node.sprite.frame ?? '') : node.kind + ' ' + plain;
    const known = found.get(key);
    if (known) {
      known.count++;
      known.name = withoutNumber(known.name);
    } else found.set(key, { asset: `own:object ${node.id}`, name, count: 1, nodes: withAttached(node, children) });
  }
  const prefabs = (project.prefabs ?? []).map((prefab): OwnObject => {
    const placed = project.nodes.filter(n => n.prefab?.template === prefab.id);
    const first = placed.filter(n => n.prefab!.instance === placed[0].prefab!.instance);
    return { asset: `own:prefab ${prefab.id}`, name: prefab.name, prefab, count: new Set(placed.map(n => n.prefab!.instance)).size,
      nodes: first.length ? first : prefab.nodes };
  });
  // Who plays first, then what somebody made, then simple shapes and the ground.
  const rank = ({ nodes: [node], prefab }: OwnObject) => node.role === 'player' ? 0 : prefab ? 1 : node.terrain ? 4 : isPrimitive(node.kind) ? 3 : 2;
  return [...prefabs, ...found.values()].sort((a, b) => rank(a) - rank(b));
}

/** The object or prefab that a card stands for, unless it has been removed since. */
export const ownObject = (project: GameProject, asset: OwnAsset) => gameObjects(project).find(one => one.asset === asset);

const model = /\.glb$/i, sound = /\.(?:mp3|wav|ogg|m4a|webm)$/i, photo = /\.(?:png|jpe?g|webp|gif|avif)$/i, drawing = /\.svg$/i;
export const pictureFile = (name: string) => photo.test(name) || drawing.test(name);
export const soundFile = (name: string) => sound.test(name);
const mime: Record<string, string> = { svg: 'image/svg+xml', jpg: 'image/jpeg', mp3: 'audio/mpeg', m4a: 'audio/mp4' };
/** A file as the browser shows or plays it. */
export function fileBlob(name: string, content: GameFile) {
  const kind = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return new Blob([content as BlobPart], { type: mime[kind] ?? (soundFile(name) ? 'audio/' : 'image/') + kind });
}

export interface OwnFiles { models: string[]; pictures: string[]; sounds: string[] }
/** The models, pictures and sounds that a game brings along for its scripts. */
export function gameFiles(project: GameProject): OwnFiles {
  const names = Object.keys(project.files ?? {}).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const of = (kind: RegExp) => names.filter(name => kind.test(name));
  return { models: of(model), pictures: [...of(photo), ...of(drawing)], sounds: of(sound) };
}

export const hasAssets = (project: GameProject) => project.nodes.length > 0 || !!project.prefabs?.length ||
  Object.keys(project.files ?? {}).some(name => model.test(name) || soundFile(name) || pictureFile(name));

const visible = ['kind', 'color', 'scale', 'mesh', 'smooth', 'model', 'rig', 'terrain', 'shader', 'surface', 'glow', 'coat', 'roughness', 'metalness'] as const;
/** Everything a picture of these objects depends on. Where the first one stands is not part of it. */
export const lookOf = (nodes: GameNode[]) => nodes.flatMap((node, i) => [...visible.map(key => node[key]), ...i ? [node.position, node.rotation] : []]);
export const sameLook = (a: readonly unknown[] | undefined, b: readonly unknown[]) => a?.length === b.length && a.every((value, i) => value === b[i]);
