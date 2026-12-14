import { type Call, type Scope } from './expression';

export interface Line { indent: number; number: number; text: string; parentMethod?: string }
export interface Method {
  name: string;
  js: string;
  callback: boolean;
  suspends: boolean;
  params: { name: string; vector: boolean; node?: boolean; event?: boolean; untyped?: boolean; keyOnly?: boolean }[];
  result: 'void' | 'vector' | 'scalar';
  calls: Map<Method, number>;
  weight: number;
}

export function linesOf(source: string) {
  const lines: Line[] = [];
  let pending = '';
  let multiline: Line | undefined;
  let depth = 0;
  for (const [i, raw] of source.split(/\r?\n/).entries()) {
    const trimmed = raw.replace(/"[^"]*"|'[^']*'|#.*/g, value => value.startsWith('#') ? '' : value).trimEnd();
    if (!trimmed) continue;
    if (trimmed.length > 2048 || lines.length >= 512) throw new Error('script exceeds the translation limit');
    const indent = trimmed.match(/^\s*/)![0].replace(/\t/g, '    ').length;
    let text = trimmed.trim().replace(/"[^"]*"|'[^']*'|\bself\./g, value => value === 'self.' ? '' : value).replace(/;$/, '');
    for (const char of text.replace(/"[^"]*"|'[^']*'/g, '')) {
      if ('({['.includes(char)) depth++;
      if (')}]'.includes(char)) depth--;
    }
    if (depth < 0 || depth > 32) throw new Error('unbalanced delimiters');
    if (multiline) {
      multiline.text += ' ' + text;
      if (multiline.text.length > 2048) throw new Error('multiline expression too long');
      if (!depth) {
        lines.push(multiline);
        multiline = undefined;
      }
      continue;
    }
    if (indent === 0 && /^(@export(?:_range\([^()]*\))?|@onready)$/.test(text)) {
      pending = text + ' ';
      continue;
    }
    text = pending + text;
    if (depth) multiline = { number: i + 1, indent, text };
    else lines.push({ number: i + 1, indent, text });
    pending = '';
  }
  if (depth || pending) throw new Error('incomplete statement');
  return lines;
}

export function enumValues(text: string, scope: Scope) {
  const match = /^enum\s*(?:([A-Za-z_]\w*)\s*)?\{(.+)\}$/.exec(text);
  if (!match) return false;
  if (match[1]) scope.set('enum:' + match[1], { js: '', vector: false, readonly: true });
  let value = 0;
  for (const raw of match[2].trim().replace(/,$/, '').split(',')) {
    const field = /^([A-Za-z_]\w*)(?:\s*=\s*(-?\d{1,9}))?$/.exec(raw.trim());
    if (!field) throw new Error('expected integer enum fields');
    const name = match[1] ? match[1] + '.' + field[1] : field[1];
    if (scope.has(name)) throw new Error('duplicate enum field');
    if (field[2]) value = Number(field[2]);
    scope.set(name, { js: String(value++), vector: false, readonly: true });
  }
  return true;
}

// Collect signatures first so callbacks can call helpers declared later.
// Parameter kinds are checked at every call. Untyped arguments are scalars.
export function signatures(lines: Line[]) {
  const methods = new Map<string, Method>();
  for (const [i, line] of lines.entries()) {
    if (line.indent || !line.text.startsWith('func ')) continue;
    const header = /^func\s+([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(?:->\s*(float|int|bool|Vector[23]|void)\s*)?:$/.exec(line.text);
    if (!header) throw new Error('invalid function declaration on line ' + line.number);
    const [, name, raw, type] = header;
    const original = line.parentMethod ?? name;
    const input = original === '_input' || original === '_unhandled_input';
    const callback = !line.parentMethod && (input || ['_ready', '_process', '_physics_process'].includes(name));
    const params = raw.trim() ? raw.split(',').map(value => {
      const param = /^([A-Za-z_]\w*)(?:\s*:\s*(float|int|bool|StringName|String|Vector3|Vector2|InputEvent|Node3D|Node|Area3D|PhysicsBody3D|CharacterBody3D|RigidBody3D|StaticBody3D))?$/.exec(value.trim());
      if (!param) throw new Error('invalid parameter in ' + name);
      if (param[2] === 'InputEvent' && !input || input && param[2] && param[2] !== 'InputEvent') {
        throw new Error('invalid event parameter in ' + name);
      }
      return { name: param[1], vector: /^Vector[23]$/.test(param[2]), untyped: !param[2],
        keyOnly: /^String(?:Name)?$/.test(param[2]),
        node: /^(?:Node|Area|PhysicsBody|CharacterBody|RigidBody|StaticBody)/.test(param[2]), event: input };
    }) : [];
    if (params.length > 8 || methods.has(name) || methods.size >= 48) throw new Error('duplicate or oversized function ' + name);
    if (callback && (params.length !== (name === '_ready' ? 0 : 1) || params[0]?.vector || type && type !== 'void')) {
      throw new Error('invalid callback signature');
    }
    let hasReturn = false, suspends = false;
    for (let j = i + 1; lines[j]?.indent > 0; j++) {
      if (lines[j].text.startsWith('return ')) hasReturn = true;
      if (/^(?:return\s+|.*?=\s*)?await\s/.test(lines[j].text)) suspends = true;
    }
    const result = /^Vector[23]$/.test(type) ? 'vector' : (type ?? (hasReturn ? 'float' : 'void')) === 'void' ? 'void' : 'scalar';
    methods.set(name, { name, callback, suspends, params, result, js: callback ? name : 'fn_' + name, calls: new Map(), weight: 0 });
  }
  return methods;
}

export function callsFrom(caller: Method, methods: Map<string, Method>, repetitions: number, awaited = false): Call {
  return (name, args, standalone) => {
    const method = methods.get(name);
    if (!method) return;
    if (method.suspends && !standalone) throw new Error('await the result of ' + name);
    if (method.callback || (method.result === 'void' && !standalone)) throw new Error('invalid call to ' + name);
    if (method.params.length !== args.length || args.some((arg, i) => arg.vector !== method.params[i].vector ||
      !!arg.node !== !!method.params[i].node || !!arg.keyOnly !== !!method.params[i].keyOnly || !!arg.event !== !!method.params[i].event)) {
      throw new Error('wrong arguments for ' + name);
    }
    caller.calls.set(method, (caller.calls.get(method) ?? 0) + repetitions);
    const values = args.map(arg => arg.event ? 'eventKey, pressed' : arg.js + (arg.vector ? '.slice()' : ''));
    const fn = awaited && standalone && method.suspends ? 'yield* task_' + method.js : method.js;
    return { js: fn + '(' + values.join(', ') + ')', vector: method.result === 'vector' };
  };
}

// Count calls transitively, including calls inside constant-bound loops.
// Rejecting recursion alone would still allow exponential chains of helpers.
export function checkWork(methods: Map<string, Method>) {
  const costs = new Map<Method, number>();
  const stack = new Set<Method>();
  function cost(method: Method): number {
    if (stack.has(method)) throw new Error('recursive function ' + method.name);
    if (costs.has(method)) return costs.get(method)!;
    stack.add(method);
    let total = method.weight;
    for (const [callee, times] of method.calls) total += times * cost(callee);
    stack.delete(method);
    if (total > 4096) throw new Error('function exceeds the execution limit');
    costs.set(method, total);
    return total;
  }
  for (const method of methods.values()) cost(method);
}

export function rangeLoop(line: string, scope: Scope) {
  const each = /^for\s+([A-Za-z_]\w*)\s+in\s+([A-Za-z_]\w*)(?:\.(keys|values)\(\))?\s*:$/.exec(line);
  if (each) {
    const array = scope.get(each[2]);
    if (!array?.collection || scope.has(each[1])) throw new Error('expected an array or dictionary');
    const dict = array.collection === 'dictionary';
    if (!dict && each[3]) throw new Error('keys and values require a dictionary');
    const js = 'v_' + each[1];
    const keyOnly = dict && each[3] !== 'values';
    scope.set(each[1], { js, vector: array.vector && !keyOnly, keyOnly, readonly: true });
    const iter = dict ? 'Array.from(' + array.js + '.' + (each[3] ?? 'keys') + '())' : array.js + '.slice()';
    return { count: array.readonly ? array.size! : 64, header: 'for (const ' + js + ' of ' + iter + ') {' };
  }
  const dynamic = /^for\s+([A-Za-z_]\w*)\s+in\s+(?:range\(\s*([A-Za-z_]\w*)\.size\(\)\s*\)|([A-Za-z_]\w*)\.size\(\))\s*:$/.exec(line);
  if (dynamic) {
    const array = scope.get(dynamic[2] ?? dynamic[3]);
    if (!array?.collection || scope.has(dynamic[1])) throw new Error('expected a collection size');
    const js = 'v_' + dynamic[1];
    const end = array.js + (array.collection === 'array' ? '.length' : '.size');
    scope.set(dynamic[1], { js, vector: false, readonly: true });
    return { count: array.readonly ? array.size! : 64, header: 'for (let ' + js + ' = 0, stop_' + js + ' = ' + end +
      '; ' + js + ' < stop_' + js + '; ' + js + '++) {' };
  }
  line = line.replace(/\b([a-zA-Z_]\w*)\.size\(\)/g, (source, key) => {
    const ref = scope.get(key);
    const size = ref?.readonly ? ref.size : undefined;
    return size === undefined ? source : String(size);
  });
  const match = /^for\s+([A-Za-z_]\w*)\s+in\s+(?:range\(\s*(-?\d+(?:\s*,\s*-?\d+){0,2})\s*\)|(\d+))\s*:$/.exec(line);
  if (!match || scope.has(match[1])) throw new Error('expected for with a constant integer range');
  const args = (match[2] ?? match[3]).split(',').map(Number);
  const [start, stop, step = 1] = args.length === 1 ? [0, args[0]] : args;
  const count = Math.max(0, Math.ceil((stop - start) / step));
  if (!step || args.some(n => Math.abs(n) > 1000000) || count > 64) throw new Error('loop exceeds the range limit');
  const js = 'v_' + match[1];
  scope.set(match[1], { js, vector: false, readonly: true });
  return { count, header: 'for (let ' + js + ' = ' + start + '; ' + js + (step > 0 ? ' < ' : ' > ') + stop +
    '; ' + js + ' += ' + step + ') {' };
}
