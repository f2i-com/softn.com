import type { Files, Warn } from './text';
import { readBinary, type Variant } from './binaryReader';

const quote = JSON.stringify;

function uidString(id: bigint) {
  if (id < 0n || id > 0x7fffffffffffffffn) return '';
  // Godot's persisted UID alphabet omits z and 9 for compatibility.
  const alphabet = 'abcdefghijklmnopqrstuvwxy012345678';
  let result = '';
  do {
    result = alphabet[Number(id % 34n)] + result;
    id /= 34n;
  } while (id);
  return ' uid="uid://' + result + '"';
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid packed Godot scene.');
}

function literal(value: Variant) {
  if (value === null) return;
  if (typeof value === 'string') return quote(value);
  if (typeof value !== 'object') return String(value);
  if ('literal' in value) return value.literal;
  if ('path' in value) return 'NodePath(' + quote(value.path) + ')';
}

type Write = (line: string) => void;

function animationData(value: Variant, depth = 0): string {
  if (depth < 4 && Array.isArray(value)) {
    return '[' + value.map(v => animationData(v, depth + 1)).join(',') + ']';
  }
  if (depth < 3 && value instanceof Map) {
    return '{' + [...value].map(([k,v]) => quote(k) + ':' + animationData(v, depth + 1)).join(',') + '}';
  }
  return literal(value) ?? 'null';
}

function property(write: Write, key: string, value: Variant) {
  const data = /^(?:_data|libraries|node_connections|transitions|filters|markers|tracks\/\d+\/keys)$/.test(key) ? animationData(value) : literal(value);
  if (data !== undefined && /^[\w./: -]{1,512}$/.test(key)) write(key + ' = ' + data);
}

// SceneState serializes the hierarchy as a compact integer stream. Node
// names, property values and inherited parent paths each have their own
// lookup table. See scene/resources/packed_scene.cpp, set_bundled_scene().
function unpackScene(bundle: Variant | undefined, write: Write) {
  check(bundle instanceof Map);
  const names = bundle.get('names'), variants = bundle.get('variants');
  const count = bundle.get('node_count'), nodes = bundle.get('nodes');
  const paths = bundle.get('node_paths') ?? [];
  check(Array.isArray(names) && Array.isArray(variants) && Array.isArray(nodes) && Array.isArray(paths));
  check(typeof count === 'number' && Number.isInteger(count) && count > 0 && count <= 4096);
  const name = (index: number) => {
    const value = names[index];
    check(typeof value === 'string' && value.length <= 512);
    return value;
  };
  const addresses: string[] = [];
  const address = (index: number) => {
    if (index & 0x40000000) {
      const path = paths[index & 0xffffff];
      check(path && typeof path === 'object' && 'path' in path);
      return path.path;
    }
    check(index >= 0 && index < addresses.length);
    return addresses[index];
  };
  let cursor = 0;
  const next = () => {
    const value = nodes[cursor++];
    check(typeof value === 'number' && Number.isInteger(value));
    return value;
  };
  for (let i = 0; i < count; i++) {
    const parent = next();
    next(); // Owner
    const type = next(), packed = next(), instance = next();
    const label = name(packed & 0x3ffff);
    const order = (packed >>> 18) - 1;
    let header = '[node name=' + quote(label);
    if (type !== 0x7fffffff) header += ' type=' + quote(name(type));
    if (order >= 0) header += ' index=' + order;
    if (i === 0) addresses.push('.');
    else {
      const path = address(parent);
      const full = path === '.' ? label : path + '/' + label;
      check(full.length <= 4096);
      addresses.push(full);
      header += ' parent=' + quote(path);
    }
    const base = i === 0 && instance < 0 ? bundle.get('base_scene') : instance;
    if (typeof base === 'number' && base >= 0) {
      const value = variants[base & 0xffffff];
      if (base & 0x40000000) {
        check(typeof value === 'string');
        header += ' instance_placeholder=' + quote(value);
      } else {
        check(value && typeof value === 'object' && 'literal' in value && /^(?:Sub|Ext)Resource\(/.test(value.literal));
        header += ' instance=' + value.literal;
      }
    }
    const size = next();
    check(size >= 0 && size <= 65536 && cursor + size * 2 < nodes.length);
    const start = cursor;
    cursor += size * 2;
    const groupCount = next();
    check(groupCount >= 0 && groupCount <= 1024);
    if (groupCount) {
      const groups = Array.from({ length: groupCount }, () => name(next()));
      header += ' groups=' + quote(groups);
    }
    write(header + ']');
    for (let j = start; j < start + 2 * size; j += 2) {
      const key = nodes[j], value = nodes[j + 1];
      check(typeof key === 'number' && typeof value === 'number' && variants[value] !== undefined);
      property(write, name(key & 0x3fffffff), variants[value]);
    }
  }
  check(cursor === nodes.length);
  // SceneState stores node indices or paths, then name table indices. Packed
  // scene version 3 added an unbind count after each array of argument binds.
  const total = bundle.get('conn_count') ?? 0, links = bundle.get('conns');
  const version = bundle.get('version') ?? 1;
  check(typeof total === 'number' && Number.isInteger(total) && total >= 0 && total <= 512);
  if (!total) return;
  check(Array.isArray(links) && typeof version === 'number' && version >= 1 && version <= 3);
  let index = 0;
  const read = () => {
    const value = links[index++];
    check(typeof value === 'number' && Number.isInteger(value));
    return value;
  };
  for (let i = 0; i < total; i++) {
    const from = address(read()), to = address(read());
    const signal = name(read()), method = name(read()), flags = read(), bound = read();
    check(bound >= 0 && bound <= links.length - index);
    const args = [];
    for (let j = 0; j < bound; j++) {
      const variant = variants[read()];
      check(variant !== undefined);
      if (j < 8) args.push(typeof variant === 'string' ? undefined : literal(variant));
    }
    const unbound = version >= 3 ? read() : 0;
    if (bound > 8 || args.some(value => value === undefined)) write('[connection]');
    else write('[connection signal=' + quote(signal) + ' from=' + quote(from) + ' to=' + quote(to) +
      ' method=' + quote(method) + ' flags=' + flags + ' unbinds=' + unbound +
      (bound ? ' binds=[' + args.join(', ') + ']' : '') + ']');
  }
  check(index === links.length);
}

function asText({ resources, external, uid, major }: ReturnType<typeof readBinary>) {
  const root = resources[resources.length - 1];
  const scene = root.type === 'PackedScene';
  const lines: string[] = [];
  let remaining = 16 * 1024 * 1024;
  const write = (line: string) => {
    remaining -= line.length + 1;
    if (remaining < 0) throw new Error('Converted Godot text exceeds 16 MB.');
    lines.push(line);
  };
  const header = scene ? '[gd_scene' : '[gd_resource type=' + quote(root.type);
  write(header + ' format=' + (major < 4 ? 2 : 3) + uidString(uid) + ']');
  external.forEach(({ type, path }, index) => {
    write('[ext_resource type=' + quote(type) + ' path=' + quote(path) + ' id="' + index + '"]');
  });
  for (const resource of resources) {
    if (resource === root && scene) {
      unpackScene(resource.props.get('_bundled'), write);
      break;
    }
    if (resource === root) write('[resource]');
    else {
      check(Number.isSafeInteger(resource.id));
      write('[sub_resource type=' + quote(resource.type) + ' id="' + resource.id + '"]');
    }
    for (const [key, value] of resource.props) property(write, key, value);
  }
  return new TextEncoder().encode(lines.join('\n'));
}

/** Convert binary data in memory, retaining the selected paths. The text
 * importer then resolves every dependency within the same local file map. */
export function normalizeGodotFiles(files: Files, warn?: Warn): Files {
  const normalized = new Map(files);
  const budget = { remaining: 128 * 1024 * 1024 };
  let textLeft = 32 * 1024 * 1024;
  for (const [path, bytes] of files) {
    if (!/\.(scn|res)$/i.test(path) || bytes[0] === 91) continue;
    try {
      const converted = asText(readBinary(bytes, budget));
      if (converted.length > textLeft) throw new Error('Converted Godot project exceeds 32 MB.');
      textLeft -= converted.length;
      normalized.set(path, converted);
    } catch (error) {
      normalized.delete(path);
      warn?.('Skipped ' + path + '. ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  return normalized;
}
