const maxSource = 16 * 1024 * 1024;
const tooLarge = () => new Error('The embedded glTF model exceeds 16 MB. Reduce mesh or texture sizes.');
const binaryMagic = 0x46546c67;
const jsonChunk = 0x4e4f534a;
const binaryChunk = 0x004e4942;

interface Document {
  asset: { version: string };
  buffers?: { byteLength: number; uri?: string }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[];
  images?: { uri?: string; mimeType?: string; bufferView?: number }[];
}

function unpack(name: string, bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (offset: number) => view.getUint32(offset, true);
  const glb = bytes.length >= 4 && word(0) === binaryMagic;
  let json: Uint8Array | undefined;
  let bin: Uint8Array | undefined;
  if (glb || /\.glb$/i.test(name)) {
    if (!glb || bytes.length < 20 || word(4) !== 2 || word(8) !== bytes.length) {
      throw new Error('Expected a complete GLB version 2 file.');
    }
    for (let offset = 12; offset < bytes.length;) {
      if (bytes.length - offset < 8) throw new Error('Incomplete GLB chunk header.');
      const length = word(offset), kind = word(offset + 4);
      offset += 8;
      if (length % 4 || length > bytes.length - offset) throw new Error('Invalid GLB chunk length.');
      const chunk = bytes.subarray(offset, offset + length);
      if (!json && kind === jsonChunk) json = chunk;
      else if (!json || kind === jsonChunk || (kind === binaryChunk && bin)) {
        throw new Error('Expected GLB JSON first and at most one binary chunk.');
      } else if (kind === binaryChunk) bin = chunk;
      offset += length;
    }
  } else json = bytes;
  if (!json || json.length > maxSource) throw tooLarge();
  let doc: Document;
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    throw new Error('Cannot read the glTF JSON document.');
  }
  if (doc?.asset?.version !== '2.0' || !Array.isArray(doc.buffers ?? []) ||
      !Array.isArray(doc.images ?? []) || !Array.isArray(doc.bufferViews ?? [])) {
    throw new Error('Expected a glTF 2.0 document.');
  }
  return { doc, bin };
}

// The picker supplies File.name, not directory handles. Resolve relative
// references exclusively against that selection, including escaped filenames.
function readResource(uri: string, files: Map<string, Uint8Array>) {
  if (typeof uri !== 'string' || !uri) throw new Error('Missing glTF resource URI.');
  if (/^data:/i.test(uri)) {
    const comma = uri.indexOf(',');
    if (comma < 0 || !/;base64$/i.test(uri.slice(5, comma))) throw new Error('Expected base64 glTF data.');
    if (uri.length > maxSource) throw tooLarge();
    try {
      const raw = atob(uri.slice(comma + 1));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return bytes;
    } catch {
      throw new Error('Invalid base64 glTF data.');
    }
  }
  const path = decodeURIComponent(uri.split(/[?#]/, 1)[0]).replace(/\\/g, '/');
  if (/^\s*(?:[a-z][\w+.-]*:|\/)/i.test(path)) throw new Error('Only selected local glTF files are supported.');
  const name = path.slice(path.lastIndexOf('/') + 1);
  const data = files.get(path) ?? files.get(name);
  if (!data) throw new Error('Select ' + name + ' together with the glTF model.');
  return data;
}

function imageType(bytes: Uint8Array) {
  const starts = (...prefix: number[]) => prefix.every((byte, i) => bytes[i] === byte);
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return 'image/png';
  if (starts(255, 216, 255)) return 'image/jpeg';
  if (starts(82, 73, 70, 70) && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
  throw new Error('Use PNG, JPEG or WebP textures in glTF models.');
}

/** Normalize GLB, loose glTF and embedded glTF to one portable JSON asset.
 * Both renderers accept data URIs. Moving image buffer views into data URIs
 * also prevents GLTFLoader from creating blob URLs in the guest. */
export function embedGltf(name: string, bytes: Uint8Array, files: Map<string, Uint8Array>): string {
  const { doc, bin } = unpack(name, bytes);
  let remaining = maxSource;
  function encode(mime: string, data: Uint8Array) {
    remaining -= 4 * Math.ceil(data.length / 3);
    if (remaining < 0) throw tooLarge();
    let uri = 'data:' + mime + ';base64,';
    // A multiple of three keeps base64 padding at the very end.
    for (let i = 0; i < data.length; i += 12288) {
      uri += btoa(String.fromCharCode(...data.subarray(i, i + 12288)));
    }
    return uri;
  }
  const buffers = (doc.buffers ?? []).map((buffer, i) => {
    const data = i === 0 && buffer?.uri === undefined ? bin : readResource(buffer?.uri ?? '', files);
    if (!data || !Number.isSafeInteger(buffer.byteLength) || buffer.byteLength <= 0 || buffer.byteLength > data.length) {
      throw new Error('Missing or incomplete glTF buffer ' + i + '.');
    }
    const body = data.subarray(0, buffer.byteLength); // Discard GLB alignment padding.
    buffer.uri = encode('application/octet-stream', body);
    return body;
  });
  const views = (doc.bufferViews ?? []).map(view => {
    const offset = view?.byteOffset ?? 0;
    const buffer = buffers[view?.buffer];
    if (!Number.isSafeInteger(view?.buffer) || !buffer || !Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(view.byteLength) || view.byteLength <= 0 || offset + view.byteLength > buffer.length) {
      throw new Error('Invalid glTF buffer view.');
    }
    return buffer.subarray(offset, offset + view.byteLength);
  });
  for (const image of doc.images ?? []) {
    if (!image || (image.uri !== undefined && image.bufferView !== undefined)) throw new Error('Invalid glTF texture.');
    const imageBytes = image.bufferView === undefined ? readResource(image.uri ?? '', files) :
      Number.isSafeInteger(image.bufferView) && views[image.bufferView];
    if (!imageBytes) throw new Error('Missing glTF image buffer view.');
    image.mimeType = imageType(imageBytes);
    image.uri = encode(image.mimeType, imageBytes);
    delete image.bufferView;
  }
  const source = JSON.stringify(doc);
  if (source.length > maxSource || new TextEncoder().encode(source).length > maxSource) throw tooLarge();
  return source;
}
