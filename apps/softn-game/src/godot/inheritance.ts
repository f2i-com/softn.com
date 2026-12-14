import { linesOf, signatures, type Line, type Method } from './functions';
import { sourceText } from './source';
import type { Entry, Files, Warn } from './text';

type Layer = { lines: Line[]; methods: Map<string, Method> };
const builtins = new Set([
  'Object', 'RefCounted', 'Resource', 'SceneTree', 'Spatial', 'Control', 'Timer', 'Label', 'CanvasLayer',
  'AnimationPlayer', 'AnimationTree', 'WorldEnvironment', 'AudioStreamPlayer', 'CanvasItem', 'Viewport',
  'Node', 'Area', 'StaticBody', 'AnimatableBody', 'RigidBody', 'PhysicalBone', 'CharacterBody', 'KinematicBody',
  'PhysicsBody', 'MeshInstance', 'Camera', 'Marker', 'Position', 'DirectionalLight', 'OmniLight', 'SpotLight',
  'Light', 'CollisionShape', 'CollisionObject', 'Sprite', 'Skeleton', 'BoneAttachment', 'RayCast', 'Path',
  'CSGBox', 'CSGSphere', 'CSGCombiner', 'CSGCylinder', 'CSGTorus', 'CSGMesh', 'CSGShape', 'CSGPolygon',
]);
const parentPrefix = '__gd_parent_';

// Resolve overrides at import and emit functions within each controller.
// Regular method calls dispatch to the most-derived implementation. A super
// call is bound to the nearest implementation *above its defining class*.
function flatten(layers: Layer[]) {
  const top = new Map<string, number>();
  for (const [i, layer] of layers.entries()) {
    for (const [name, method] of layer.methods) {
      const previous = top.get(name);
      if (previous !== undefined) {
        const base = layers[previous].methods.get(name)!;
        if (method.params.length !== base.params.length || method.result !== base.result ||
            method.params.some((p,j) => p.vector !== base.params[j].vector || !!p.node !== !!base.params[j].node)) {
          throw new Error('incompatible override of ' + name);
        }
      }
      top.set(name, i);
    }
  }
  const inherited = new Map<string, string>();
  for (const [i, { lines, methods }] of layers.entries()) {
    const symbol = (name: string) => top.get(name) === i ? name : parentPrefix + i + '_' + name;
    let enclosing = '';
    for (const line of lines) {
      if (!line.indent) {
        enclosing = /^func\s+(\w+)/.exec(line.text)?.[1] ?? '';
        if (enclosing && top.get(enclosing) !== i) {
          line.parentMethod = enclosing;
          line.text = line.text.replace(/^func\s+\w+/, 'func ' + symbol(enclosing));
        }
      } else {
        line.text = line.text.replace(/"[^"]*"|'[^']*'|\bsuper(?:\.(\w+))?\s*(?=\()/g, (text, name) => {
          if (text.startsWith('"') || text.startsWith("'")) return text;
          const impl = inherited.get(name ?? enclosing);
          if (!impl) throw new Error('no parent method for ' + (name ?? enclosing));
          return impl;
        });
      }
    }
    for (const name of methods.keys()) inherited.set(name, symbol(name));
  }
  return layers.flatMap(l => l.lines);
}

// Unlike image or mesh dependencies, a base script must match its exact
// project path. Never fall back to a similarly named file from another folder.
function localPath(root: string, file: string, path: string) {
  const absolute = path.startsWith('res://');
  const rel = absolute ? path.slice(6) : path;
  if (!/\.gd$/i.test(rel) || /^[\\/]/.test(rel) || /[:\\\0]/.test(rel) || !file.startsWith(root)) {
    throw new Error('expected a local .gd base script');
  }
  const parts = absolute ? [] : file.slice(root.length).split('/').slice(0,-1);
  for (const part of rel.split('/')) {
    if (part === '..') {
      if (!parts.length) throw new Error('base script outside project');
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return root + parts.join('/');
}

function classIndex(files: Files, root: string) {
  const index = new Map<string, string | null>();
  let budget = 4 * 1024 * 1024;
  for (const [path,bytes] of files) {
    if (!path.startsWith(root) || !/\.gd$/i.test(path) || bytes.length > 65536) continue;
    if ((budget -= bytes.length) < 0) return null;
    const name = /^class_name\s+([A-Za-z_]\w*)\b/m.exec(new TextDecoder().decode(bytes))?.[1];
    if (name) index.set(name, index.has(name) ? null : path);
  }
  return index;
}

export function scriptReader(files: Files, root: string, scene: string, warn: Warn) {
  let budget = 512 * 1024;
  let classes: ReturnType<typeof classIndex> | undefined;
  return (script?: Entry) => {
    if (!script) throw new Error('missing source resource');
    if (script.path && !/\.gd$/i.test(script.path)) throw new Error('only .gd source is supported');
    const visited = new Set<string>();
    const layers: Layer[] = [];
    let file = script.path ?? scene;
    let total = 0;
    for (;;) {
      if (visited.has(file)) throw new Error('circular script inheritance');
      if (layers.length >= 8) throw new Error('more than eight script layers');
      visited.add(file);
      if (budget <= 0) throw new Error('script budget exceeded');
      const source = sourceText(layers.length ? { ...script, path: file } : script, files, 'script/source');
      if ((budget -= source.length) < 0) throw new Error('script budget exceeded');
      if (source.includes(parentPrefix) || source.includes('__gd_connected_')) throw new Error('reserved script symbol');
      const lines = linesOf(source);
      if ((total += lines.length) > 512) throw new Error('inherited script exceeds 512 statements');
      const declarations = lines.filter(line => !line.indent && /^(?:class_name\s+\w+\s+)?extends\s/.test(line.text));
      if (declarations.length > 1) throw new Error('multiple base scripts');
      const base = declarations[0];
      if (base) lines.splice(lines.indexOf(base),1);
      layers.unshift({ lines, methods: signatures(lines) });
      if (!base) break;
      const match = /^(?:class_name\s+\w+\s+)?extends\s+(?:"([^"]+)"|'([^']+)'|([A-Za-z_]\w*))$/.exec(base.text);
      if (!match) throw new Error('unsupported extends declaration');
      const name = match[3];
      if (name) {
        if (builtins.has(name.replace(/[23]D$/, ''))) break;
        if (classes === undefined) classes = classIndex(files,root);
        if (!classes) throw new Error('script class index exceeds 4 MB');
        const parent = classes.get(name);
        if (!parent) throw new Error('missing or ambiguous script class ' + name);
        file = parent;
      } else file = localPath(root, file, match[1] ?? match[2]);
      if (!files.has(file)) throw new Error('missing base script ' + file);
    }
    if (layers.length > 1) warn('GDScript inheritance is resolved from local project sources during import.');
    return flatten(layers);
  };
}
