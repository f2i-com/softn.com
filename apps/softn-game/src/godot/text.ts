// TSCN, TRES and project.godot are data. Only the scalar, resource and
// numeric constructor values used by the converter are ever interpreted.
export type Files = Map<string, Uint8Array>;
export type Warn = (message: string) => void;
interface Reference { resources: Map<string, Entry>; key: string }
type Value = string | Reference | undefined;
export type Props = Record<string, Value>;
export interface Entry {
  type: string;
  name: string;
  parent?: string;
  groups?: string[];
  path?: string;
  old: boolean;
  props: Props;
}
export interface Connection {
  from: string;
  to: string;
  signal: string;
  method: string;
  flags?: number;
  binds?: string;
  unbinds?: number;
}
interface Document {
  nodes: Entry[];
  connections: Connection[];
  resource?: Entry;
}
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const dirname = (file: string) => file.slice(0, file.lastIndexOf('/') + 1);
const leaf = (file: string) => file.slice(file.lastIndexOf('/') + 1);
const isScene = (path: string) => /\.[et]?scn$/i.test(path);
const configs = (files: Files) => [...files.keys()].filter(f => /(^|\/)project\.godot$/i.test(f));

export function unquote(raw: string) {
  if (!raw.startsWith('"')) return raw;
  try { return String(JSON.parse(raw)); } catch { return raw.slice(1, -1); }
}

export function numeric(value: Value, fallback = 0) {
  return typeof value === 'string' && Number.isFinite(Number(value)) ? Number(value) : fallback;
}

export function tuple(value: Value, length: number): number[] | undefined {
  if (typeof value !== 'string' || value.length > 1024) return;
  const match = /^(?:Vector[23]|Transform3D|Transform|Color|Quaternion|Quat|Basis)\s*\(([^()]*)\)$/.exec(value);
  if (!match) return;
  const parts = match[1].split(',').map(Number);
  return parts.length === length && parts.every(Number.isFinite) ? parts : undefined;
}

// Read one top-level assignment or header at a time. Quoted strings, packed
// arrays and dictionaries may span lines and contain fake headers or comments.
function* statements(source: string) {
  let quoted = false, depth = 0, start = 0, prefix = '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ';') {
      prefix += source.slice(start, i);
      while (i < source.length && source[i] !== '\n') i++;
      start = i;
      i--;
    } else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === '\n' && !depth) {
      const line = (prefix + source.slice(start, i)).trim();
      if (line) yield line;
      prefix = '';
      start = i + 1;
    }
  }
  if (quoted || depth) throw new Error('Unclosed string or group in Godot text file.');
  const last = (prefix + source.slice(start)).trim();
  if (last) yield last;
}

function config(files: Files, scene: string) {
  const path = configs(files).filter(f => scene.startsWith(dirname(f))).sort((a, b) => b.length - a.length)[0];
  const props: Record<string, string> = Object.create(null);
  if (path) {
    const bytes = files.get(path)!;
    if (bytes.length > 4 * 1024 * 1024) throw new Error('project.godot exceeds 4 MB.');
    let group = '';
    for (const line of statements(decode(bytes))) {
      if (line.startsWith('[')) group = line.slice(1, -1).trim();
      else if (line.includes('=')) {
        const i = line.indexOf('=');
        props[group + '/' + line.slice(0, i).trim()] = unquote(line.slice(i + 1).trim());
      }
    }
  }
  return { root: path ? dirname(path) : '', props };
}

export function godotScenes(files: Files): string[] {
  const scenes = [...files.keys()].filter(isScene).sort();
  if (!scenes.length) return [];
  const { root, props } = config(files, scenes[0]);
  const main = props['application/run/main_scene'];
  if (main) {
    const path = root + main.replace(/^res:\/\//, '');
    const i = scenes.findIndex(scene => main.startsWith('uid://')
      ? scene.startsWith(root) && /\[gd_scene\b[^\]]*\buid\s*=\s*"([^"]+)"/.exec(decode(files.get(scene)!.subarray(0, 4096)))?.[1] === main
      : scene === path);
    if (i > 0) scenes.unshift(...scenes.splice(i, 1));
    else if (i < 0 && scenes.includes(leaf(path))) scenes.unshift(...scenes.splice(scenes.indexOf(leaf(path)), 1));
  }
  return scenes;
}

function relativeTo(base: string, path: string) {
  const parts = base.split('/').filter(Boolean);
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

export function readProject(files: Files, scene: string, warn: Warn) {
  const { root, props } = config(files, scene);
  const documents = new Map<string, Document>();
  const paths = new Map<string, string | undefined>();
  for (const path of files.keys()) paths.set(leaf(path), paths.has(leaf(path)) ? undefined : path);
  let bytesLeft = 32 * 1024 * 1024;
  let sectionsLeft = 20000;
  let nodesLeft = 4096;
  let propertiesLeft = 150000;

  function resolve(from: string, path: string) {
    if (!path || /^(?!res:\/\/)(?:[a-z][\w+.-]*:|[/\\])/i.test(path)) return;
    const resolved = path.startsWith('res://') ? relativeTo(root, path.slice(6)) : relativeTo(dirname(from), path);
    if (resolved && files.has(resolved)) return resolved;
    // Selecting individual files loses the original folder structure.
    return paths.get(leaf(path));
  }

  function read(path: string): Document {
    const existing = documents.get(path);
    if (existing) return existing;
    const bytes = files.get(path);
    if (!bytes) throw new Error('Missing Godot scene or resource ' + path);
    bytesLeft -= bytes.length;
    if (bytesLeft < 0 || documents.size >= 512) throw new Error('Godot text resources exceed the import limit.');
    const doc: Document = { nodes: [], connections: [] };
    const resources = new Map<string, Entry>();
    function value(raw: string): Value {
      const ref = /^(ExtResource|SubResource)\s*\(\s*("[^"]+"|\d+)\s*\)$/.exec(raw);
      return ref ? { resources, key: ref[1] + unquote(ref[2]) } : raw;
    }

    let old = false;
    let header = '';
    let section: Entry | undefined;
    for (const line of statements(decode(bytes))) {
      if (line[0] !== '[') {
        const i = line.indexOf('=');
        if (section && i > 0) {
          if (--propertiesLeft < 0) throw new Error('Too many Godot properties.');
          const key = line.slice(0, i).trim();
          const raw = line.slice(i + 1).trim();
          section.props[key] = value(raw);
          // A transition array stores source, destination, then a resource
          // reference. Keep the reference in its declaring document's scope.
          if (section.type === 'AnimationNodeStateMachine' && key === 'transitions') {
            const rows = /&?"([^"\\]{1,128})"\s*,\s*&?"([^"\\]{1,128})"\s*,\s*((?:Sub|Ext)Resource\([^)]{1,256}\))/g;
            let count = 0;
            for (const ref of raw.matchAll(rows)) {
              if (--propertiesLeft < 0 || count >= 256) throw new Error('Too many animation transitions.');
              const path = 'transitions/' + count++;
              section.props[path] = value(ref[3]);
              section.props[path + '/from'] = ref[1];
              section.props[path + '/to'] = ref[2];
            }
          }
          // Keep dictionary references bound to the file that declared
          // them even after expanding a scene instance or external library.
          if ((section.type === 'AnimationLibrary' && key === '_data') ||
              (section.type === 'AnimationPlayer' && key === 'libraries')) {
            for (const ref of raw.matchAll(/"([^"]{0,128})"\s*:\s*((?:Sub|Ext)Resource\([^)]{1,256}\))/g)) {
              if (--propertiesLeft < 0) throw new Error('Too many Godot animations.');
              section.props[key + '/' + ref[1]] = value(ref[2]);
            }
          }
        }
        continue;
      }
      if (--sectionsLeft < 0) throw new Error('Too many Godot resource sections.');
      const tag = /^\[\s*(\w+)/.exec(line)?.[1];
      const attr: Record<string, string> = Object.create(null);
      if (line.length > 65536) throw new Error('Godot section header is too large.');
      const pairs = /\s(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|\[[^\]]*\]|(?:ExtResource|SubResource)\s*\([^)]*\)|[^\s\]]+)/g;
      for (const match of line.matchAll(pairs)) attr[match[1]] = unquote(match[2]);
      section = undefined;
      if (tag === 'gd_scene' || tag === 'gd_resource') {
        old = attr.format === '2';
        header = attr.type ?? '';
      } else if (tag === 'connection') {
        const { from, to, signal, method } = attr;
        const flags = attr.flags ?? '2', unbinds = attr.unbinds ?? '0';
        if (!from || !to || !/^[A-Za-z_]\w*$/.test(signal ?? '') || !/^[A-Za-z_]\w*$/.test(method ?? '') ||
          signal === 'ready' || !/^[0-7]$/.test(flags) || !/^[0-8]$/.test(unbinds) ||
          (attr.binds !== undefined && !/^\[[^\]]{0,2048}\]$/.test(attr.binds))) {
          warn('Unsupported Godot signal connection skipped. Use direct, deferred or one-shot connections with simple arguments.');
        } else doc.connections.push({ from, to, signal, method, flags: Number(flags),
          binds: attr.binds?.slice(1,-1), unbinds: Number(unbinds) });
      }
      else if (tag === 'resource' || tag === 'node' || tag === 'ext_resource' || tag === 'sub_resource') {
        section = { type: attr.type ?? '', name: attr.name, parent: attr.parent, old, props: Object.create(null) };
        if (tag === 'node') {
          if (!attr.name || attr.name.length > 512) throw new Error('Missing or oversized node name in ' + path);
          if (attr.instance) section.props.instance = value(attr.instance);
          const groups = /\bgroups\s*=\s*\[([^\]]{0,4096})\]/.exec(line);
          if (groups) section.groups = [...groups[1].matchAll(/"([\w .-]+)"/g)].map(match => match[1]);
          doc.nodes.push(section);
        } else if (tag === 'resource') {
          section.type = header;
          doc.resource = section;
        } else {
          if (tag === 'ext_resource') section.path = resolve(path, attr.path) ?? attr.path;
          resources.set((tag === 'ext_resource' ? 'ExtResource' : 'SubResource') + attr.id, section);
        }
      }
    }
    documents.set(path, doc);
    return doc;
  }

  function resource(ref: Value): Entry | undefined {
    if (!ref || typeof ref === 'string') return;
    const entry = ref.resources.get(ref.key);
    if (!entry) warn('Missing resource reference ' + ref.key);
    if (entry?.path) {
      if (!files.has(entry.path)) {
        warn('Missing file ' + entry.path);
        return;
      }
      if (/\.t?res$/i.test(entry.path)) return read(entry.path).resource;
    }
    return entry;
  }

  // Expand packed scenes before computing world matrices. Later local
  // overrides keep their own document's ExtResource and SubResource scopes.
  const entries = new Map<string, Entry>();
  const connections: Connection[] = [];
  function expand(file: string, prefix: string, stack: string[]) {
    if (stack.includes(file) || stack.length >= 24) throw new Error('Circular or deeply nested Godot scene ' + file);
    const doc = read(file);
    if (!doc.nodes.length || doc.nodes[0].parent !== undefined) throw new Error('No root node in ' + file);
    const join = (key: string) => [prefix, key === '.' ? '' : key.replace(/^\.\//, '')].filter(Boolean).join('/');
    for (const link of doc.connections) {
      if (connections.length === 512) throw new Error('Too many Godot connections.');
      connections.push({ ...link, from: join(link.from), to: join(link.to) });
    }
    for (const node of doc.nodes) {
      if (--nodesLeft < 0) throw new Error('Too many nested Godot nodes.');
      const parent = node.parent === undefined ? undefined : join(node.parent);
      const key = parent === undefined ? prefix : [parent, node.name].filter(Boolean).join('/');
      const instance = resource(node.props.instance);
      if (instance?.path && isScene(instance.path)) expand(instance.path, key, [...stack, file]);
      const base = entries.get(key);
      const type = node.type || base?.type || (instance?.path ? 'Model' : 'Node3D');
      const props = { ...base?.props, ...node.props };
      if (base?.type === 'Model' && instance?.path && isScene(instance.path)) props.instance = base.props.instance;
      entries.set(key, { ...node, type, parent, props, groups: node.groups ?? base?.groups });
    }
  }
  expand(scene, '', []);
  return { entries, props, resolve, resource, connections, root, scene };
}
