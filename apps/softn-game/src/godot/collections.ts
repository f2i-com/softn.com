import { combine, expression, scalar, type Call, type Expression, type Scope } from './expression';
import type { Targets } from './signals';

// Literal entries may contain nested calls and array indexing. The expression
// parser checks the content after this pass isolates top-level delimiters.
function entries(source: string) {
  let start = 0, depth = 0;
  const result: string[] = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (depth < 0 || depth > 32) throw new Error('unbalanced collection');
    if (!depth && ch === ',') {
      result.push(source.slice(start, i).trim());
      start = i+1;
    }
  }
  if (source.slice(start).trim()) result.push(source.slice(start).trim());
  if (depth || result.length > 64) throw new Error('use a collection with at most 64 entries');
  return result;
}

function item(value: Expression, vector: boolean) {
  if (value.vector !== vector || value.node || value.event) throw new Error('expected matching scalar or vector elements');
  return value.js + (vector ? '.slice()' : '');
}

function keyFor(text: string, scope: Scope, call: Call | undefined, dict: boolean) {
  const raw = text.trim();
  if (dict && scope.get(raw)?.keyOnly) return scope.get(raw)!.js;
  if (dict && /^(?:"[\w .-]+"|'[\w .-]+')$/.test(raw)) return JSON.stringify(raw.slice(1,-1));
  const value = expression(text, scope, call);
  if (value.vector || value.node || value.event) throw new Error('expected scalar index');
  return value.js;
}

export function collectionStatement(line: string, scope: Scope, targets: Targets, call?: Call) {
  const decl = /^(const|var)\s+([A-Za-z_]\w*)\s*(?::\s*(Array|Dictionary)(?:\[(?:(?:String|int)\s*,\s*)?(float|int|bool|Vector[23])\])?)?\s*:?=\s*(\[.*\]|\{.*\})$/.exec(line);
  if (decl) {
    const [, mode, name, type, element, literal] = decl;
    if (scope.has(name) || targets.has(name)) throw new Error('duplicate variable ' + name);
    const dict = literal[0] === '{';
    if (type && (type === 'Dictionary') !== dict) throw new Error('wrong collection type');
    const keySet = new Set<string>();
    const args = entries(literal.slice(1, -1)).map(source => {
      if (!dict) return { key: '', value: expression(source, scope, call) };
      const pair = /^((?:"[\w .-]+"|'[\w .-]+'|-?\d+))\s*:\s*(.+)$/.exec(source);
      if (!pair) throw new Error('expected a string or integer dictionary key');
      const key = keyFor(pair[1], scope, call, true);
      if (keySet.has(key)) throw new Error('duplicate dictionary key');
      keySet.add(key);
      return { key, value: expression(pair[2], scope, call) };
    });
    const vector = element ? /^Vector[23]$/.test(element) : !!args[0]?.value.vector;
    const values = args.map(({ key, value }) => dict ? '[' + key + ', ' + item(value, vector) + ']' : item(value, vector));
    const js = 'v_' + name;
    scope.set(name, { js, vector, collection: dict ? 'dictionary' : 'array', readonly: mode === 'const', size: values.length });
    return 'const ' + js + ' = ' + (dict ? 'new Map([' : '[') + values.join(', ') + (dict ? ']);' : '];');
  }
  if (!call) return;
  const name = /^[A-Za-z_]\w*/.exec(line)?.[0];
  const ref = name && scope.get(name);
  if (!ref || !ref.collection) return;
  if (ref.readonly) throw new Error('cannot modify a constant collection');
  const dict = ref.collection === 'dictionary';
  const tail = line.slice(name!.length);
  const set = /^(?:\[(.+?)\]|\.(\w+))(?:\.([xyz]))?\s*([+\-*/]?=)\s*(.+)$/.exec(tail);
  if (set && (dict || set[1])) {
    const [, index, prop, axis, op, rhs] = set;
    const key = prop ? JSON.stringify(prop) : keyFor(index, scope, call, dict);
    const value = expression(rhs, scope, call);
    const old = { js: 'old', vector: ref.vector };
    if (axis && !ref.vector) throw new Error('expected vector element');
    const prior = axis ? scalar('old[' + 'xyz'.indexOf(axis) + ']') : old;
    const next = op === '=' ? value : combine(prior, op[0], value);
    const written = item(next, prior.vector);
    const result = axis ? 'withAxis(old.slice(), ' + 'xyz'.indexOf(axis) + ', ' + written + ')' : written;
    // Evaluate the index only once, even when it calls a helper with effects.
    return 'setItem(' + ref.js + ', ' + key + ', old => ' + result + ', ' + String(op !== '=' || !!axis) + ');';
  }
  const invoke = /^\.(\w+)\((.*)\)$/.exec(tail);
  if (!invoke) throw new Error('invalid collection assignment');
  const [, method, arg] = invoke;
  if (!arg.trim()) {
    if (method === 'clear') return ref.js + (dict ? '.clear();' : '.length = 0;');
    if (!dict && method === 'reverse') return ref.js + '.reverse();';
    if (!dict && method === 'sort' && !ref.vector) return ref.js + '.sort((a,b) => a-b);';
    if (!dict && (method === 'pop_back' || method === 'pop_front')) return ref.js + (method === 'pop_back' ? '.pop();' : '.shift();');
  }
  if (dict && method === 'erase') return ref.js + '.delete(' + keyFor(arg, scope, call, true) + ');';
  if (!dict && method === 'remove_at') return ref.js + '.splice(checkedIndex(' + ref.js + ', ' + keyFor(arg, scope, call, false) + '), 1);';
  if (!dict && ['append','push_back','push_front'].includes(method)) {
    const value = item(expression(arg, scope, call), ref.vector);
    return 'pushItem(' + ref.js + ', ' + value + ', ' + String(method === 'push_front') + ');';
  }
  throw new Error('unsupported collection method ' + method);
}

export function collectionHelpers(code: string) {
  const helpers: string[] = [];
  if (/arrayItem\(|checkedIndex\(|setItem\(/.test(code)) helpers.push(
    'function checkedIndex(values, i) {',
    '  if (!Number.isInteger(i) || i < -values.length || i >= values.length) throw new Error("Invalid array index");',
    '  return i < 0 ? values.length + i : i;',
    '}',
    'function arrayItem(values, i) { return values[checkedIndex(values, i)]; }');
  if (code.includes('setItem(')) helpers.push(
    'function setItem(values, key, update, requireKey) {',
    '  if (Array.isArray(values)) {',
    '    const i = checkedIndex(values, key);',
    '    values[i] = update(values[i]);',
    '    return;',
    '  }',
    '  if (!values.has(key)) {',
    '    if (requireKey) throw new Error("Unknown dictionary entry");',
    '    if (values.size >= 64) throw new Error("Dictionary is full");',
    '  }',
    '  values.set(key, update(values.get(key)));',
    '}');
  if (code.includes('pushItem(')) helpers.push(
    'function pushItem(values, value, front) {',
    '  if (values.length >= 64) throw new Error("Array is full");',
    '  if (front) values.unshift(value); else values.push(value);',
    '}');
  if (code.includes('dictItem(')) helpers.push(
    'function dictItem(values, key, fallback) {',
    '  if (values.has(key)) return values.get(key);',
    '  if (fallback !== undefined) return fallback;',
    '  throw new Error("Unknown dictionary entry");',
    '}');
  return helpers;
}
