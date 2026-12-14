// Binary layout references
// https://developer.blender.org/docs/features/core/dna/
// https://github.com/blender/blender/tree/main/source/blender/blenloader_core
const utf8 = new TextDecoder();
const invalid = () => new Error('Missing or damaged Blender structure data.');
interface Field {
  offset: number;
  size: number;
  pointer: boolean;
  type: string;
}
interface Layout {
  name: string;
  size: number;
  fields: Map<string, Field>;
}

/** The DNA1 block is a schema embedded by the Blender version that wrote
 * the file. All offsets below are relative to that block, not the file. */
function schema(bytes: Uint8Array, little: boolean, pointerSize: number) {
  if (bytes.length > 8 * 1024 * 1024) throw invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let p = 0;
  function marker(text: string) {
    p = (p + 3) & ~3;
    if (utf8.decode(bytes.subarray(p, p + 4)) !== text) throw invalid();
    p += 4;
  }
  function count() {
    const n = view.getUint32(p, little);
    p += 4;
    if (n > 65536) throw invalid();
    return n;
  }
  const short = () => { p += 2; return view.getUint16(p - 2, little); };
  function strings() {
    const names = [];
    for (let n = count(); n > 0; n--) {
      const end = bytes.indexOf(0, p);
      if (end < p || end - p > 512) throw invalid();
      names.push(utf8.decode(bytes.subarray(p, end)));
      p = end + 1;
    }
    return names;
  }
  marker('SDNA');
  marker('NAME');
  const names = strings();
  marker('TYPE');
  const types = strings();
  marker('TLEN');
  const sizes = types.map(short);
  marker('STRC');
  const layouts: Layout[] = [];
  const byName = new Map<string, Layout>();
  let remaining = 250000;
  for (let n = count(); n > 0; n--) {
    const typeIndex = short();
    const type = types[typeIndex];
    if (!type || byName.has(type)) throw invalid();
    const fields = new Map<string, Field>();
    let offset = 0;
    for (let k = short(); k > 0; k--) {
      const index = short();
      const name = names[short()];
      if (!name || types[index] === undefined || --remaining < 0) throw invalid();
      const pointer = name.includes('*');
      let size = pointer ? pointerSize : sizes[index];
      for (const [, dimension] of name.matchAll(/\[(\d+)\]/g)) size *= Number(dimension);
      if (!Number.isSafeInteger(size) || offset + size > sizes[typeIndex]) throw invalid();
      const key = name.replace(/^\*+/, '').split('[')[0];
      fields.set(key, { offset, size, pointer, type: types[index] });
      offset += size;
    }
    const layout = { name: type, fields, size: sizes[typeIndex] };
    layouts.push(layout);
    byName.set(type, layout);
  }
  return { layouts, byName };
}

interface Block {
  data: DataView;
  layout: number;
  count: number;
  local: Map<bigint, Block>;
}

/** Serialized addresses are opaque identifiers, not file offsets. DATA
 * identifiers may be reused by *different* Blender ID blocks. */
export class BlendFile {
  readonly little: boolean;
  readonly pointerSize: number;
  readonly dna: ReturnType<typeof schema>;
  readonly ids = new Map<bigint, Block>();
  private readonly blocks = new Map<string, Block[]>();

  constructor(bytes: Uint8Array) {
    const header = utf8.decode(bytes.subarray(0, 17));
    const wide = /^BLENDER17-01v\d{4}/.test(header);
    if (!wide && !/^BLENDER[-_][vV]\d{3}/.test(header)) throw new Error('Expected a binary Blender .blend file.');
    this.little = wide || header[8] === 'v';
    this.pointerSize = header[7] === '_' ? 4 : 8;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const u32 = (p: number) => view.getUint32(p, this.little);
    const width = wide ? 32 : 16 + this.pointerSize;
    let local = new Map<bigint, Block>();
    let dna: Uint8Array | undefined;
    let ended = false;
    let limit = 250000;
    for (let p = wide ? 17 : 12; p + width <= bytes.length;) {
      if (--limit < 0) throw new Error('Too many Blender data blocks.');
      const code = utf8.decode(bytes.subarray(p, p + 4)).replace(/\0+$/, '');
      const size = wide ? Number(view.getBigUint64(p + 16, true)) : u32(p + 4);
      const count = wide ? Number(view.getBigUint64(p + 24, true)) : u32(p + width - 4);
      const layout = u32(p + (wide ? 4 : width - 8));
      const address = this.address(view, p + 8);
      p += width;
      if (size > bytes.length - p || count > 134217728) throw invalid();
      if (code === 'ENDB') { ended = true; break; }
      if (code === 'DNA1') dna = bytes.subarray(p, p + size);
      const data = new DataView(bytes.buffer, bytes.byteOffset + p, size);
      if (code !== 'DATA') local = new Map();
      const block = { data, layout, count, local };
      if (code === 'DATA') local.set(address, block);
      else {
        this.ids.set(address, block);
        const list = this.blocks.get(code) ?? [];
        list.push(block);
        this.blocks.set(code, list);
      }
      p += size;
    }
    if (!ended || !dna) throw invalid();
    this.dna = schema(dna, this.little, this.pointerSize);
  }

  address(data: DataView, at: number) {
    return this.pointerSize === 8 ? data.getBigUint64(at, this.little) : BigInt(data.getUint32(at, this.little));
  }

  roots(code: string) {
    return (this.blocks.get(code) ?? []).map(block => new BlendRecord(this, block));
  }
}

export class BlendRecord {
  constructor(private file: BlendFile, private block: Block, private base = 0,
    private layout = file.dna.layouts[block.layout]) {
    if (!layout) throw invalid();
  }

  get type() { return this.layout.name; }
  get count() { return this.block.count; }
  get data() { return this.block.data; }
  get little() { return this.file.little; }

  at(index: number) {
    if (index < 0 || index >= this.count || !this.layout.size ||
        (index + 1) * this.layout.size > this.data.byteLength) throw invalid();
    return new BlendRecord(this.file, this.block, index * this.layout.size);
  }

  private field(name: string, min = 1) {
    const field = this.layout.fields.get(name);
    if (field && (field.size < min || this.base + field.offset + field.size > this.data.byteLength)) throw invalid();
    return field;
  }

  int(name: string, fallback = 0) {
    const f = this.field(name);
    if (!f) return fallback;
    const p = this.base + f.offset;
    if (f.size === 1) return this.data.getInt8(p);
    if (f.size === 2) return this.data.getInt16(p, this.little);
    if (f.size === 4) return this.data.getInt32(p, this.little);
    throw invalid();
  }

  floats(name: string, count: number) {
    const f = this.field(name, count * 4);
    if (!f) return;
    const result = [];
    for (let i = 0; i < count; i++) {
      const value = this.data.getFloat32(this.base + f.offset + i * 4, this.little);
      if (!Number.isFinite(value)) throw invalid();
      result.push(value);
    }
    return result;
  }

  string(name?: string) {
    const field = name ? this.field(name) : undefined;
    if (name && !field) return '';
    const start = this.base + (field?.offset ?? 0);
    const data = new Uint8Array(this.data.buffer, this.data.byteOffset + start,
      Math.min(512, field?.size ?? this.data.byteLength - start));
    const end = data.indexOf(0);
    return utf8.decode(end < 0 ? data : data.subarray(0, end));
  }

  embedded(name: string, index = 0) {
    const f = this.field(name);
    if (!f || f.pointer) return;
    const layout = this.file.dna.byName.get(f.type);
    if (!layout?.size || !Number.isSafeInteger(index) || index < 0 || (index + 1) * layout.size > f.size) throw invalid();
    return new BlendRecord(this.file, this.block, this.base + f.offset + index * layout.size, layout);
  }

  private resolve(at: number) {
    const id = this.file.address(this.data, at);
    if (!id) return;
    const block = this.block.local.get(id) ?? this.file.ids.get(id);
    return block && new BlendRecord(this.file, block);
  }

  ref(name: string) {
    const f = this.field(name);
    if (f?.pointer && f.size >= this.file.pointerSize) return this.resolve(this.base + f.offset);
  }

  slot(index: number) {
    if (index >= 0 && (index + 1) * this.file.pointerSize <= this.data.byteLength) {
      return this.resolve(index * this.file.pointerSize);
    }
  }

  *list(name: string) {
    let item = this.embedded(name)?.ref('first');
    const seen = new Set<Block>();
    while (item && !seen.has(item.block) && seen.size < 1024) {
      seen.add(item.block);
      yield item;
      // Concrete modifier structs embed their common linked-list header.
      item = item.ref('next') ?? item.embedded('modifier')?.ref('next');
    }
  }
}
