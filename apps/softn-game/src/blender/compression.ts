import { Gunzip } from 'fflate';
import { Decompress } from 'fzstd';

const limit = 128 * 1024 * 1024;
const oversized = () => new Error('Blender files may contain up to 128 MB of uncompressed data.');

// Blender writes independent Zstandard frames followed by a skippable seek
// table. Inspect each window before handing it to the streaming decoder, which
// otherwise allocates memory directly from the file's window descriptor.
function zstd(bytes: Uint8Array, emit: (data: Uint8Array) => void) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let p = 0;
  const word = () => { p += 4; return view.getUint32(p - 4, true); };
  while (p < bytes.length) {
    const start = p;
    const magic = word();
    if ((magic >>> 4) === 0x184d2a5) {
      const skip = word();
      p += skip;
      if (p > bytes.length) throw new Error('Incomplete Zstandard seek table.');
      continue;
    }
    if (magic !== 0xfd2fb528) throw new Error('Invalid Zstandard frame.');
    const flags = view.getUint8(p++);
    const single = !!(flags & 32);
    if (!single) {
      const descriptor = view.getUint8(p++);
      if (2 ** (10 + (descriptor >> 3)) * (1 + (descriptor & 7) / 8) > limit) throw oversized();
    }
    p += [0, 1, 2, 4][flags & 3];
    const length = [single ? 1 : 0, 2, 4, 8][flags >> 6];
    let size = length === 2 ? 256 : 0;
    for (let i = 0; i < length; i++) size += view.getUint8(p++) * 256 ** i;
    if (size > limit) throw oversized();
    let header: number;
    do {
      header = view.getUint16(p, true) | (view.getUint8(p + 2) << 16);
      p += 3 + ((header & 6) === 2 ? 1 : header >>> 3);
    } while (!(header & 1));
    if (flags & 4) p += 4;
    if (p > bytes.length) throw new Error('Incomplete Zstandard frame.');
    let actual = 0;
    const stream = new Decompress(data => { actual += data.length; emit(data); });
    stream.push(bytes.subarray(start, p), true);
    if (length && size !== actual) throw new Error('Wrong uncompressed frame size.');
  }
}

export function decompressBlend(bytes: Uint8Array) {
  if (bytes.length > limit) throw oversized();
  const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!gzip && !(bytes[0] === 0x28 && bytes[1] === 0xb5)) return bytes;
  const chunks: Uint8Array[] = [];
  let length = 0;
  function emit(data: Uint8Array) {
    if (!data.length) return;
    length += data.length;
    if (length > limit || chunks.length >= 200000) throw oversized();
    chunks.push(data);
  }
  try {
    if (gzip) {
      const stream = new Gunzip(emit);
      for (let i = 0; i < bytes.length; i += 8192) {
        stream.push(bytes.subarray(i, i + 8192), i + 8192 >= bytes.length);
      }
    } else zstd(bytes, emit);
  } catch (error) {
    throw new Error('Cannot decompress this Blender file. ' + (error instanceof Error ? error.message : ''));
  }
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}
