import { expression, scalar, type Call, type Scope } from './expression';
import type { Targets } from './signals';

// Only direct transform targets are accepted. No property strings are
// evaluated by the guest outside this fixed set of fields and axes.
export function tweenStatement(line: string, scope: Scope, targets: Targets, call: Call) {
  const create = /^var\s+([A-Za-z_]\w*)\s*(?::\s*Tween)?\s*:?=\s*(?:get_tree\(\)\.)?create_tween\(\)$/.exec(line);
  if (create) {
    const name = create[1];
    if (scope.has(name) || targets.has(name)) throw new Error('duplicate tween');
    const js = 'v_' + name;
    scope.set(name, { js, tween: true, vector: false, readonly: true });
    return 'const ' + js + ' = newTween();';
  }
  const invoke = /^([A-Za-z_]\w*)\.(parallel\(\)\.)?tween_(property|interval)\((.*?)\)((?:\.set_(?:trans|ease)\(Tween\.\w+\))*)$/.exec(line);
  if (!invoke) return;
  const [, name, parallel, method, args, suffix] = invoke;
  const tween = scope.get(name);
  if (!tween?.tween) throw new Error('expected a tween');
  const out = ['addTween(' + tween.js, String(!!parallel)];
  if (method === 'interval') {
    const seconds = expression(args, scope, call);
    if (seconds.vector || seconds.event || seconds.node || suffix) throw new Error('invalid tween interval');
    return out.concat(seconds.js).join(', ') + ');';
  }
  const property = /^(\w+)\s*,\s*["'](position|global_position|scale|rotation|rotation_degrees)(?::([xyz]))?["']\s*,\s*(.*)$/.exec(args);
  const target = property && targets.get(property[1]);
  if (!property || !target?.object || target.source?.entry.type === 'Timer') throw new Error('unsupported tween target');
  const [, , field, axis, values] = property;
  const key = field === 'rotation_degrees' ? 'rotation' : field === 'global_position' ? 'position' : field;
  const transition = suffix.match(/\.set_trans\(Tween\.TRANS_(LINEAR|SINE|QUAD|CUBIC)\)/)?.[1];
  const ease = suffix.match(/\.set_ease\(Tween\.EASE_(IN|OUT|IN_OUT|OUT_IN)\)/)?.[1];
  if ((suffix.match(/\.set_/g) ?? []).length > Number(!!transition) + Number(!!ease)) throw new Error('unsupported tween easing');
  const pair = expression('pair(' + values + ')', scope, (fn, args, standalone) => {
    if (fn !== 'pair' || !standalone) return call(fn, args, standalone);
    if (args.length !== 2 || args[0].vector === !!axis || args[1].vector || args.some(a => a.event || a.node)) {
      throw new Error('expected tween destination and duration');
    }
    const to = args[0].js + (axis ? '' : '.slice()');
    return scalar([args[1].js, target.object + '.' + key, JSON.stringify(axis ?? ''), to, JSON.stringify(transition ?? 'LINEAR'),
      JSON.stringify(ease ?? 'IN_OUT'), field === 'rotation_degrees' ? 'Math.PI / 180' : '1'].join(', '));
  }, true);
  return out.concat(pair.js).join(', ') + ');';
}

export function tweenRuntime(waits: boolean) {
  return [
    'const tweens = new Set();',
    'function newTween() {',
    '  if (tweens.size >= 64) throw new Error("Too many concurrent tweens");',
    '  const t = { stages: [], time: 0, count: 0 };',
    '  tweens.add(t);',
    '  return t;',
    '}',
    'function addTween(t, parallel, duration, field, axis, end, curve, ease, scale) {',
    '  if (++t.count > 64 || !Number.isFinite(duration)) throw new Error("Invalid tween sequence");',
    '  if (!parallel || !t.stages.length) t.stages.push({ length: 0, items: [] });',
    '  const stage = t.stages[t.stages.length - 1];',
    '  stage.length = Math.max(stage.length, duration);',
    '  if (field) stage.items.push({ duration, field, axes: axis ? [axis] : ["x","y","z"],',
    '    end: axis ? [end] : end, curve, ease, scale });',
    '}',
    'function eased(t, curve, ease) {',
    '  if (curve === "LINEAR") return t;',
    '  const f = x => curve === "SINE" ? 1 - Math.cos(x * Math.PI / 2) : curve === "QUAD" ? x*x : x*x*x;',
    '  if (ease === "IN") return f(t);',
    '  if (ease === "OUT") return 1 - f(1 - t);',
    '  if (ease === "OUT_IN") return t < .5 ? .5 * (1 - f(1 - 2*t)) : .5 + .5*f(2*t - 1);',
    '  return t < .5 ? .5*f(2*t) : 1 - .5*f(2 - 2*t);',
    '}',
    'function tickTweens(dt) {',
    '  for (const t of Array.from(tweens)) {',
    '    t.time += dt;',
    '    while (t.stages.length) {',
    '      const stage = t.stages[0];',
    '      for (const item of stage.items) {',
    '        if (!item.begin) item.begin = item.axes.map(a => item.field[a]);',
    '        const progress = item.duration > 0 ? Math.min(1, t.time / item.duration) : 1;',
    '        const k = eased(progress, item.curve, item.ease);',
    '        item.axes.forEach((a,i) => item.field[a] = item.begin[i]*(1-k) + item.end[i]*item.scale*k);',
    '      }',
    '      if (t.time + 1e-10 < stage.length) break;',
    '      t.time = Math.max(0, t.time - stage.length);',
    '      t.stages.shift();',
    '    }',
    '    if (!t.stages.length) {',
    '      tweens.delete(t);',
    ...(waits ? ['      wake(t, 0);'] : []),
    '    }',
    '  }',
    '}',
  ];
}
