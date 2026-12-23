import { maxSheetPixels, sheetFrames, type SpriteSheet } from '@softn/game';
import { framePixels } from './flatEdit';

const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+*';
export const clear = '.';
export const colourAt = (sheet: SpriteSheet, frame: number, x: number, y: number) => {
  const c = sheet.frames![frame][y]?.[x];
  return c === ' ' ? clear : c;
};

export function newSheet(size = 16): SpriteSheet {
  return { width: size, height: size, palette: { a: '#1d2b53', b: '#ff5d73', c: '#ffd166', d: '#5ad1a0', e: '#4ea8ff', f: '#ffffff' },
    frames: [Array.from({ length: size }, () => clear.repeat(size))] };
}
const withFrame = (sheet: SpriteSheet, index: number, rows: string[]): SpriteSheet =>
  ({ ...sheet, frames: sheet.frames!.map((old, i) => i === index ? rows : old) });

export type Pixel = [x: number, y: number];
export function setPixels(sheet: SpriteSheet, frame: number, pixels: readonly Pixel[], colour: string): SpriteSheet {
  const rows = sheet.frames![frame].map(row => [...row]);
  let changed = false;
  for (const [x, y] of pixels) if (rows[y]?.[x] !== undefined && rows[y][x] !== colour) { rows[y][x] = colour; changed = true; }
  return changed ? withFrame(sheet, frame, rows.map(row => row.join(''))) : sheet;
}
/** Every pixel of the same colour that touches this one. */
export function fillFrom(sheet: SpriteSheet, frame: number, [x, y]: Pixel, colour: string): SpriteSheet {
  const from = colourAt(sheet, frame, x, y), reached: Pixel[] = [], seen = new Set<number>(), next: Pixel[] = [[x, y]];
  if (from === undefined || from === colour) return sheet;
  while (next.length) {
    const [a, b] = next.pop()!, id = b * sheet.width + a;
    if (a < 0 || b < 0 || a >= sheet.width || b >= sheet.height || seen.has(id) || colourAt(sheet, frame, a, b) !== from) continue;
    seen.add(id);
    reached.push([a, b]);
    next.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]);
  }
  return setPixels(sheet, frame, reached, colour);
}
/** Move the drawing, and bring in at the other side what leaves on this one. */
export function shiftFrame(sheet: SpriteSheet, frame: number, dx: number, dy: number): SpriteSheet {
  const rows = sheet.frames![frame], { width, height } = sheet, at = (i: number, n: number) => ((i % n) + n) % n;
  return withFrame(sheet, frame, rows.map((_, y) => { const row = rows[at(y - dy, height)]; return Array.from(row, (_, x) => row[at(x - dx, width)]).join(''); }));
}
export const flipFrame = (sheet: SpriteSheet, frame: number) => withFrame(sheet, frame, sheet.frames![frame].map(row => [...row].reverse().join('')));

/** Larger frames keep the drawing on the ground and in the middle. Smaller ones cut it. */
export function resizeSheet(sheet: SpriteSheet, width: number, height: number): SpriteSheet {
  if (sheet.image) {
    const next = { ...sheet, width, height }, count = sheetFrames(next);
    if (!count) throw new Error('A frame is larger than the picture, which is ' + sheet.image.width + ' by ' + sheet.image.height + '.');
    return { ...next, clips: sheet.clips && Object.fromEntries(Object.entries(sheet.clips).filter(([, clip]) => clip.frames.every(f => f < count))) };
  }
  const left = Math.trunc((width - sheet.width) / 2);
  return { ...sheet, width, height, frames: sheet.frames!.map(rows => Array.from({ length: height }, (_, y) => {
    const row = rows[y - (height - sheet.height)] ?? '';
    return Array.from({ length: width }, (_, x) => row[x - left] ?? clear).join('');
  })) };
}

export function addColour(sheet: SpriteSheet, colour: string): { sheet: SpriteSheet; char: string } | undefined {
  const char = [...letters].find(c => !(c in sheet.palette!));
  return char ? { char, sheet: { ...sheet, palette: { ...sheet.palette, [char]: colour } } } : undefined;
}

/** Take a frame out, with the clips that still make sense. */
export function removeFrame(sheet: SpriteSheet, index: number): SpriteSheet {
  if (sheet.frames!.length < 2) return sheet;
  const clips = Object.fromEntries(Object.entries(sheet.clips ?? {}).map(([name, clip]) =>
    [name, { ...clip, frames: clip.frames.filter(f => f !== index).map(f => f > index ? f - 1 : f) }] as const).filter(([, clip]) => clip.frames.length));
  return { ...sheet, frames: sheet.frames!.filter((_, i) => i !== index), ...(sheet.clips && { clips }) };
}
export function copyFrame(sheet: SpriteSheet, index: number): SpriteSheet {
  const frames = [...sheet.frames!];
  frames.splice(index + 1, 0, [...frames[index]]);
  const clips = sheet.clips && Object.fromEntries(Object.entries(sheet.clips).map(([name, clip]) =>
    [name, { ...clip, frames: clip.frames.map(f => f > index ? f + 1 : f) }]));
  return { ...sheet, frames, ...(clips && { clips }) };
}

/** Pixel frames that can be painted, when an image is small enough for them. */
export function toPixels(sheet: SpriteSheet): SpriteSheet {
  const { width, height } = sheet, count = sheetFrames(sheet);
  if (width > 128 || height > 128 || count > 256 || width * height * count > maxSheetPixels) throw new Error('Only frames of up to 128 by 128 pixels can be painted here.');
  const palette: Record<string, string> = {}, chars = new Map<string, string>(), hex = (n: number) => n.toString(16).padStart(2, '0');
  const frames = Array.from({ length: count }, (_, f) => {
    const data = framePixels(sheet, f);
    return Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
      const [r, g, b, a] = data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4);
      if (a < 8) return clear;
      const colour = '#' + hex(r) + hex(g) + hex(b) + (a < 250 ? hex(a) : '');
      let char = chars.get(colour);
      if (!char) {
        char = letters[chars.size];
        if (!char) throw new Error('This picture has more than ' + letters.length + ' colours. Paint it in an image editor and import it again.');
        chars.set(colour, char);
        palette[char] = colour;
      }
      return char;
    }).join(''));
  });
  return { width, height, palette, frames, ...(sheet.clips && { clips: sheet.clips }), ...(sheet.smooth && { smooth: true }) };
}

/** The pixels of a picture file, four bytes each from the top left. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray }
const imageSide = 512;
const toBase64 = (bytes: Uint8ClampedArray) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
};
/** A strip of square frames is the commonest sheet. Anything else begins as one frame. */
export function guessFrame({ width, height }: Pixels): [number, number] {
  return width > height && width % height === 0 ? [height, height] : height > width && height % width === 0 ? [width, width] : [Math.min(512, width), Math.min(512, height)];
}
/** Cut a picture into frames and lay them out anew, for an image can be 512 pixels wide at most. */
export function cutSheet(source: Pixels, frameWidth: number, frameHeight: number, old: Partial<SpriteSheet> = {}): SpriteSheet {
  const across = Math.floor(source.width / frameWidth), down = Math.floor(source.height / frameHeight), count = across * down;
  if (!count) throw new Error('A frame is larger than the picture, which is ' + source.width + ' by ' + source.height + '.');
  let scale = 1, columns = 0;
  for (; ; scale++) {
    const w = Math.ceil(frameWidth / scale), h = Math.ceil(frameHeight / scale);
    columns = Math.min(count, Math.floor(imageSide / w));
    if (columns && Math.ceil(count / columns) * h <= imageSide) break;
    if (scale > 32) throw new Error('This picture is too large.');
  }
  const width = Math.ceil(frameWidth / scale), height = Math.ceil(frameHeight / scale), rows = Math.ceil(count / columns);
  const w = columns * width, data = new Uint8ClampedArray(w * rows * height * 4);
  for (let f = 0; f < count; f++) {
    const fromX = f % across * frameWidth, fromY = Math.floor(f / across) * frameHeight, toX = f % columns * width, toY = Math.floor(f / columns) * height;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const from = ((fromY + Math.min(frameHeight - 1, y * scale)) * source.width + fromX + Math.min(frameWidth - 1, x * scale)) * 4;
      data.set(source.data.subarray(from, from + 4), ((toY + y) * w + toX + x) * 4);
    }
  }
  const clips = Object.fromEntries(Object.entries(old.clips ?? {}).filter(([, clip]) => clip.frames.every(i => i < count)));
  return { width, height, image: { width: w, height: rows * height, rgba: toBase64(data) },
    ...(Object.keys(clips).length && { clips }), ...(old.smooth && { smooth: true }) };
}
export async function readPixels(file: Blob): Promise<Pixels> {
  if (file.size > 16 * 1024 * 1024) throw new Error('Choose a picture under 16 MB.');
  const image = await createImageBitmap(file);
  try {
    const { width, height } = image;
    if (width > 4096 || height > 4096) throw new Error('Choose a picture of up to 4096 pixels each way.');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return { width, height, data: context.getImageData(0, 0, width, height).data };
  } finally { image.close(); }
}
