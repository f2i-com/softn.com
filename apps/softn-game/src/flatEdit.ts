import * as THREE from 'three';
import { sheetFrames, type GameNode, type GameProject, type SpriteSheet, type TileKind, type Vec3 } from '@softn/game';
import { toStep } from './placement';

const rounded = (v: number) => Math.round(Math.min(10000, Math.max(-10000, v)) * 1000) / 1000;
/** The plane that a 2D game is drawn on, at the depth of one object. */
const plane = new THREE.Plane(), toViewer = new THREE.Vector3(0, 0, 1);
export function meetPlane(ray: THREE.Ray, z = 0): THREE.Vector3 | undefined {
  return ray.intersectPlane(plane.set(toViewer, -z), new THREE.Vector3()) ?? undefined;
}

/** Where a new object goes in a 2D scene: its middle under the pointer, in the layer it has. */
export function flatSpot(node: Pick<GameNode, 'position' | 'tiles'>, at: THREE.Vector3, bounds: THREE.Box3, step?: number): Vec3 {
  if (bounds.isEmpty()) return [rounded(toStep(at.x, step)), rounded(toStep(at.y, step)), node.position[2]];
  const middle = bounds.getCenter(new THREE.Vector3());
  // A map stands on its corner, and its squares meet those of other maps.
  if (node.tiles) step = node.tiles.size;
  return [rounded(toStep(at.x - middle.x + node.position[0], step)), rounded(toStep(at.y - middle.y + node.position[1], step)), node.position[2]];
}

/** The same place, or the nearest one to the right where nothing of its layer is in the way. */
export function freeFlatSpot(node: GameNode, at: THREE.Vector3, bounds: THREE.Box3, nodes: GameNode[], step?: number): Vec3 {
  const [x, y, z] = flatSpot(node, at, bounds, step), wide = Math.max(.5, bounds.max.x - bounds.min.x);
  for (let i = 0; i < 24; i++) {
    const left = rounded(toStep(x + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * wide, step));
    if (!nodes.some(n => !n.tiles && n.position[2] === z && Math.abs(n.position[0] - left) < wide * .8 &&
        Math.abs(n.position[1] - y) < Math.max(.5, bounds.max.y - bounds.min.y) * .8)) return [left, y, z];
  }
  return [x, y, z];
}

/** How far down an object stands on a map or on something solid. Undefined where there is nothing below. */
export function flatDrop(id: string, bounds: THREE.Box3, project: GameProject, boundsOf: (id: string) => THREE.Box3 | undefined) {
  const { min, max } = bounds, x = (min.x + max.x) / 2, y = min.y + (max.y - min.y) * .25;
  let floor = -Infinity;
  for (const node of project.nodes) {
    if (node.id === id || node.hidden) continue;
    if (node.tiles) {
      const { rows, size, key } = node.tiles, column = Math.floor((x - node.position[0]) / size);
      for (let r = 0; r < rows.length; r++) {
        const top = node.position[1] + (rows.length - r) * size, touch = key[rows[r][column]]?.touch;
        if (top <= y + size * .5 && (touch === 'solid' || touch === 'platform')) { floor = Math.max(floor, top); break; }
      }
    } else if (node.role === 'solid' || node.flat?.touch === 'solid' || node.flat?.touch === 'platform') {
      const box = boundsOf(node.id);
      if (box && x >= box.min.x && x <= box.max.x && box.max.y <= y + .5) floor = Math.max(floor, box.max.y);
    }
  }
  return floor === -Infinity ? undefined : floor - min.y;
}

const drawn = new WeakMap<SpriteSheet, Map<number, string>>();
/** One frame as a picture for a button. */
export function framePicture(sheet: SpriteSheet | undefined, frame = 0): string | undefined {
  if (!sheet || frame >= sheetFrames(sheet)) return;
  let known = drawn.get(sheet);
  if (!known) drawn.set(sheet, known = new Map());
  let url = known.get(frame);
  if (url === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = sheet.width;
    canvas.height = sheet.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.putImageData(new ImageData(framePixels(sheet, frame), sheet.width, sheet.height), 0, 0);
    known.set(frame, url = canvas.toDataURL());
  }
  return url;
}
const colourBytes = (hex: string) => [1, 3, 5, 7].map(i => i < hex.length ? parseInt(hex.slice(i, i + 2), 16) : 255);
export function framePixels(sheet: SpriteSheet, frame: number) {
  const { width, height, image } = sheet, data = new Uint8ClampedArray(width * height * 4);
  if (image) {
    const columns = Math.floor(image.width / width), left = frame % columns * width, top = Math.floor(frame / columns) * height;
    const all = atob(image.rgba);
    for (let y = 0; y < height; y++) for (let x = 0; x < width * 4; x++) data[y * width * 4 + x] = all.charCodeAt(((top + y) * image.width + left) * 4 + x);
    return data;
  }
  const colours = new Map(Object.entries(sheet.palette!).map(([char, value]) => [char, colourBytes(value)]));
  sheet.frames![frame].forEach((row, y) => {
    for (let x = 0; x < width; x++) {
      const colour = colours.get(row[x]);
      if (colour) data.set(colour, (y * width + x) * 4);
    }
  });
  return data;
}

/** What a tile looks like on its button. Grass shows where nothing is above it, so its button shows grass. */
export const tilePicture = (kind: TileKind, sheets: GameProject['sprites']) =>
  kind.sheet === undefined ? undefined : framePicture(sheets?.[kind.sheet], kind.top ?? kind.bottom ?? kind.frame ?? 0);

/** Names for a sheet or a clip: letters, digits, - and _. */
export function sheetName(wanted: string, taken: readonly string[]) {
  const clean = wanted.trim().replace(/\.\w+$/, '').replace(/[^\w-]+/g, '-').replace(/^[^a-zA-Z]+/, '').slice(0, 34) || 'sprite';
  let name = clean;
  for (let i = 2; taken.includes(name); i++) name = clean + '-' + i;
  return name;
}

/** Rename a sheet everywhere, or remove it when nothing uses it. */
export function sheetUsers(project: GameProject, name: string) {
  return project.nodes.filter(n => n.sprite?.sheet === name || n.tiles && Object.values(n.tiles.key).some(k => k.sheet === name)).map(n => n.name)
    .concat(project.flat?.shot?.sheet === name ? ['the shots'] : []);
}
