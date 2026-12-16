/** Match the directory's default limits before allocating a bitmap in a preview. */
export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

export function thumbnailMime(bytes: Uint8Array): string | null {
  if (bytes.length < 10 || bytes.length > MAX_THUMBNAIL_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fits = (w: number, h: number) => w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= 16_000_000;
  const header = (offset: number, length: number) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (header(0, 8) === '\x89PNG\r\n\x1a\n' && header(12, 4) === 'IHDR' && bytes.length >= 24) {
    return fits(view.getUint32(16), view.getUint32(20)) ? 'image/png' : null;
  }
  if (header(0, 6) === 'GIF87a' || header(0, 6) === 'GIF89a') {
    return fits(view.getUint16(6, true), view.getUint16(8, true)) ? 'image/gif' : null;
  }
  if (header(0, 4) === 'RIFF' && header(8, 4) === 'WEBP' && bytes.length >= 25) {
    const chunk = header(12, 4);
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      if (fits(1 + (bits & 16383), 1 + ((bits >>> 14) & 16383))) return 'image/webp';
    }
    if (bytes.length >= 30) {
      const uint24 = (i: number) => view.getUint16(i, true) + bytes[i + 2] * 65536;
      if (chunk === 'VP8X' && fits(1 + uint24(24), 1 + uint24(27))) return 'image/webp';
      if (chunk === 'VP8 ' && header(23, 3) === '\x9d\x01\x2a' &&
          fits(view.getUint16(26, true) & 16383, view.getUint16(28, true) & 16383)) return 'image/webp';
    }
  }
  if (view.getUint16(0) === 0xffd8) {
    // Skip metadata segments up to the first JPEG frame header.
    let i = 2;
    while (i + 4 <= bytes.length && bytes[i++] === 0xff) {
      while (bytes[i] === 0xff) i++;
      const marker = bytes[i++];
      if (i + 2 > bytes.length || marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(i);
      if (length < 2 || i + length > bytes.length) break;
      if (length >= 8 && marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return fits(view.getUint16(i + 5), view.getUint16(i + 3)) ? 'image/jpeg' : null;
      }
      i += length;
    }
  }
  return null;
}
