import { gunzipSync, unzlibSync } from 'fflate';
import { decompress } from 'fzstd';

// The RSRC tags are independent of the runtime Variant enum. See Godot's
// core/io/resource_format_binary.cpp and core/io/file_access_compressed.cpp.
const RSRC = 0x43525352;
const RSCC = 0x43435352;
const maxBytes = 32 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function check(condition: unknown, message = 'Invalid Godot binary data.'): asserts condition {
  if (!condition) throw new Error(message);
}

// An RSCC body has no leading RSRC word. Its resource offsets start at the
// first decompressed byte, while offsets in an RSRC include the magic word.
function unpack(input: Uint8Array, budget: { remaining: number }) {
  const data = view(input);
  check(input.length >= 20);
  const magic = data.getUint32(0, true);
  check(magic === RSRC || magic === RSCC, 'Expected RSRC or RSCC.');
  const total = magic === RSRC ? input.length : data.getUint32(12, true);
  check(total >= 64 && total <= maxBytes && total <= budget.remaining, 'Godot binary resource exceeds the size limit.');
  if (magic === RSRC) {
    budget.remaining -= total;
    return { bytes: input, start: 4 };
  }
  const mode = data.getUint32(4, true);
  const stride = data.getUint32(8, true);
  const count = Math.floor(total / stride) + 1;
  let offset = 16 + 4 * count;
  check(mode === 1 || mode === 2 || mode === 3, 'Unsupported Godot compression mode ' + mode + '.');
  check(stride && count <= 65536 && offset + 4 <= input.length && data.getUint32(input.length - 4, true) === RSCC);
  budget.remaining -= total;
  const bytes = new Uint8Array(total);
  for (let i = 0; i < count; i++) {
    const length = data.getUint32(16 + 4 * i, true);
    check(offset + length <= input.length - 4);
    const block = input.subarray(offset, offset + length);
    offset += length;
    const out = bytes.subarray(i * stride, (i + 1) * stride);
    if (!out.length) continue; // Empty final block for an exact multiple.
    const result = mode === 2 ? decompress(block, out) :
      mode === 1 ? unzlibSync(block, { out }) : gunzipSync(block, { out });
    check(result.length === out.length, 'Incomplete Godot compression block.');
  }
  check(offset === input.length - 4);
  return { bytes, start: 0 };
}

export type Variant = null | number | string | boolean | { literal: string } | { path: string }
  | Variant[] | Map<string, Variant>;

class Reader {
  private at = 0;
  private little = true;
  private wide = false;
  private format = 0;
  private strings: string[] = [];
  private variantsLeft = 300000;
  private floatsLeft = 500000;
  private data: DataView;
  private limit: number;
  private readonly external: { type: string; path: string }[] = [];

  constructor(private bytes: Uint8Array, start: number) {
    this.at = start;
    this.data = view(bytes);
    this.limit = bytes.length - 4;
    check(this.data.getUint32(this.limit, true) === RSRC, 'Missing Godot resource footer.');
  }

  private take(n: number) {
    const at = this.at;
    this.at += n;
    check(this.at <= this.limit, 'Truncated Godot resource.');
    return at;
  }
  private u16() { return this.data.getUint16(this.take(2), this.little); }
  private u32() { return this.data.getUint32(this.take(4), this.little); }
  private u64() { return this.data.getBigUint64(this.take(8), this.little); }
  private real(wide = this.wide) {
    return wide ? this.data.getFloat64(this.take(8), this.little) : this.data.getFloat32(this.take(4), this.little);
  }
  private text(n = this.u32()) {
    check(n <= 4 * 1024 * 1024, 'Oversized Godot string.');
    const start = this.take(n);
    return decoder.decode(this.bytes.subarray(start, this.at)).replace(/\0$/, '');
  }
  private name() {
    const value = this.u32();
    if (value & 0x80000000) return this.text(value & 0x7fffffff);
    check(value < this.strings.length, 'Unknown Godot string reference.');
    return this.strings[value];
  }
  private count(max = 100000) {
    const n = this.u32() & 0x7fffffff;
    check(n <= max, 'Oversized Godot collection.');
    return n;
  }
  private path() {
    const names = this.u16();
    const flags = this.u16();
    const parts = names + (flags & 0x7fff) + Number(this.format < 3);
    check(parts <= 512);
    let path = flags & 0x8000 ? '/' : '';
    for (let i = 0; i < parts; i++) {
      path += (i < names ? (i ? '/' : '') : ':') + this.name();
      check(path.length <= 4096);
    }
    return { path };
  }
  private object() {
    const kind = this.u32();
    if (!kind) return null;
    if (kind === 1) {
      const index = this.external.push({ type: this.text(), path: this.text() }) - 1;
      return { literal: 'ExtResource("' + index + '")' };
    }
    const index = this.u32();
    if (kind === 2) return { literal: 'SubResource("' + index + '")' };
    check(kind === 3 && index < this.external.length, 'Invalid external resource index.');
    return { literal: 'ExtResource("' + index + '")' };
  }
  private vector(type: string, length: number, integer = false) {
    const values = Array.from({ length }, () => integer ? this.u32() | 0 : this.real(this.wide && type !== 'Color'));
    return { literal: type + '(' + values.join(', ') + ')' };
  }
  private variant(depth = 0): Variant {
    check(--this.variantsLeft >= 0 && depth < 32, 'Too many nested Godot values.');
    const type = this.u32();
    switch (type) {
      case 1: case 42: case 43: return null;
      case 2: return !!this.u32();
      case 3: return this.u32() | 0;
      case 4: return this.real();
      case 5: case 44: return this.text();
      case 10: return this.vector('Vector2', 2);
      case 11: return this.vector('Rect2', 4);
      case 12: return this.vector('Vector3', 3);
      case 13: return this.vector('Plane', 4);
      case 14: return this.vector('Quaternion', 4);
      case 15: return this.vector('AABB', 6);
      case 16: return this.vector('Basis', 9);
      case 17: return this.vector('Transform3D', 12);
      case 18: return this.vector('Transform2D', 6);
      case 20: return this.vector('Color', 4);
      case 22: return this.path();
      case 23: return this.u32();
      case 24: return this.object();
      case 26: {
        const entries = new Map<string, Variant>();
        const count = this.count();
        for (let i = 0; i < count; i++) {
          const key = this.variant(depth + 1);
          const value = this.variant(depth + 1);
          if (typeof key === 'string') entries.set(key, value);
        }
        return entries;
      }
      case 30: return Array.from({ length: this.count() }, () => this.variant(depth + 1));
      case 31: this.take(4 * Math.ceil(this.u32() / 4)); return null;
      case 32: {
        const length = this.u32();
        if (length > 500000) {
          this.take(length * 4);
          return null;
        }
        return Array.from({ length }, () => this.u32() | 0);
      }
      case 34: return Array.from({ length: this.count() }, () => this.text());
      // Animation tracks store time, easing and components in a packed
      // float array. Keep a separate budget from ordinary array variants.
      case 33: {
        const length = this.u32();
        if (length > this.floatsLeft) {
          this.take(length * 4);
          return null;
        }
        this.floatsLeft -= length;
        return Array.from({ length }, () => this.real(false));
      }
      case 35: this.take((this.wide ? 24 : 12) * this.u32()); return null;
      case 36: this.take(16 * this.u32()); return null;
      case 37: this.take((this.wide ? 16 : 8) * this.u32()); return null;
      case 40: return Number(BigInt.asIntN(64, this.u64()));
      case 41: return this.real(true);
      case 45: return this.vector('Vector2i', 2, true);
      case 46: return this.vector('Rect2i', 4, true);
      case 47: return this.vector('Vector3i', 3, true);
      case 48: case 49: this.take(8 * this.u32()); return null;
      case 50: return this.vector('Vector4', 4);
      case 51: return this.vector('Vector4i', 4, true);
      case 52: return this.vector('Projection', 16);
      case 53: this.take((this.wide ? 32 : 16) * this.u32()); return null;
      default: throw new Error('Unsupported Godot variant ' + type + '.');
    }
  }

  read() {
    const little = this.u32() === 0;
    this.take(4); // Legacy real64 field
    this.little = little;
    const major = this.u32();
    this.take(4); // Engine minor version
    this.format = this.u32();
    check((major === 3 || major === 4) && this.format <= 6, 'Unsupported Godot binary version.');
    const type = this.text();
    this.take(8); // Metadata offset
    const flags = this.u32();
    const uid = this.u64();
    this.wide = !!(flags & 4);
    if (flags & 8) this.text(); // Script class
    this.take(11 * 4);
    this.strings = Array.from({ length: this.count() }, () => this.text());
    const externalCount = this.count(8192);
    for (let i = 0; i < externalCount; i++) {
      this.external.push({ type: this.text(), path: this.text() });
      if (flags & 2) this.take(8);
    }
    const records = Array.from({ length: this.count(8192) }, (_, index) => {
      const path = this.text();
      const id = flags & 1 ? index : Number(path.replace(/^local:\/\//, ''));
      return { id, offset: Number(this.u64()) };
    });
    check(records.length > 0);
    const end = this.limit;
    const resources = records.map(({ id, offset }, index) => {
      this.limit = records[index + 1]?.offset ?? end;
      check(offset >= this.at && offset < this.limit && this.limit <= end, 'Invalid Godot resource offset.');
      this.at = offset;
      const type = this.text();
      const props = new Map<string, Variant>();
      const count = this.count();
      for (let i = 0; i < count; i++) props.set(this.name(), this.variant());
      return { id, type, props };
    });
    check(resources[resources.length - 1].type === type, 'Inconsistent Godot resource type.');
    return { major, uid: flags & 2 ? uid : -1n, resources, external: this.external };
  }
}

export function readBinary(input: Uint8Array, budget: { remaining: number }) {
  const { bytes, start } = unpack(input, budget);
  return new Reader(bytes, start).read();
}
