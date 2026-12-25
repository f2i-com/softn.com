/**
 * Self-contained helpers shared only between the lazy worker GPU hosts
 * (`webgl-worker-host.ts` and `three-worker-host.ts`).
 *
 * Kept separate from `archive.ts` and `host-policy.ts` so `container-worker.js`
 * never splits a static `worker-chunks/chunk-*.js` dependency onto the startup path
 * of plain JS/TS/Python apps that do not use WebGL or Three.js.
 */

const MAX_CANVAS_SIDE = 8192;

export function bytesToBase64(bytes: Uint8Array): string {
  // A newer browser does it by itself, ten times as fast.
  const { toBase64 } = bytes as Uint8Array & { toBase64?: () => string };
  if (toBase64) return toBase64.call(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function canvasSide(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(MAX_CANVAS_SIDE, Math.floor(value)))
    : 0;
}

/**
 * The picture of an <img>, as WebGL takes it.
 *
 * The Worker has it as an ImageBitmap, for which WebGL ignores UNPACK_FLIP_Y_WEBGL and
 * UNPACK_PREMULTIPLY_ALPHA_WEBGL: a texture asked for the way up a page has it (every one
 * TextureLoader makes) was upside down. A canvas follows both, so a picture that is to be
 * flipped or multiplied is handed over on one. Any other goes as it was decoded, which
 * leaves the colours under a low alpha exact.
 */
const canvases = new WeakMap<ImageBitmap, OffscreenCanvas>();

export function pictureForUpload(bitmap: ImageBitmap | null, changed: boolean): ImageBitmap | OffscreenCanvas | null {
  if (!bitmap || !changed || typeof OffscreenCanvas !== 'function') return bitmap;
  const known = canvases.get(bitmap);
  if (known) return known;
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (!context) return bitmap;
  context.drawImage(bitmap, 0, 0);
  canvases.set(bitmap, canvas);
  return canvas;
}
