import type { GameNode, MotionMarker } from '@softn/game';
import { axes, combine, expression, scalar, vector, type Call, type Expression, type Scope } from './expression';
import { callsFrom, checkWork, enumValues, rangeLoop, signatures, type Line, type Method } from './functions';
import { collectionHelpers, collectionStatement } from './collections';
import { tweenRuntime, tweenStatement } from './tween';
import { inputBindings } from './input';
import { customSignals, Events, scriptConnection, type Source, type Target, type Targets } from './signals';
import { scriptReader } from './inheritance';
import type { TreeBinding } from './animationTree';
import { tuple, type Connection, type Entry, type Files, type Warn, type readProject } from './text';

type EntryMap = ReturnType<typeof readProject>;
function expose(scope: Scope, alias: string, { object, id, source }: Target) {
  const prefix = alias ? alias + '.' : '';
  if (alias) scope.set(alias, { js: id, vector: false, readonly: true, node: true, layer:source?.layer,tree:source?.tree });
  if (source?.tree) {
    scope.set(prefix + 'active', { js: 'Boolean(game.motionState(' + JSON.stringify(source.tree.layer) + ')?.playing)',
      vector:false,readonly:true });
    return;
  }
  if (source?.entry.type === 'AnimationPlayer') {
    if (!alias) scope.set('godot:player', { js:id,vector:false,readonly:true,layer:source.layer });
    for (const [field,name] of Object.entries({ current_animation_position: 'time', current_animation_length: 'duration',
      speed_scale: 'speed', playing: 'playing' })) {
      scope.set(prefix + field, { js: '(game.motionState(' + JSON.stringify(source.layer) + ')?.' + name + ' ?? 0)',
        vector:false, readonly:field !== 'speed_scale' });
    }
    return;
  }
  if (source?.entry.type === 'Timer') {
    for (const field of ['wait_time', 'paused', 'one_shot', 'time_left']) {
      scope.set(prefix + field, { js: object + '.' + field, vector: false, readonly: field === 'time_left' });
    }
    return;
  }
  if (!object) return;
  scope.set(prefix + 'visible', scalar(object + '.visible'));
  scope.set(prefix + 'linear_velocity', vector('(game.physics.velocity(' + id + ') || [0,0,0])'));
  scope.set(prefix + 'angular_velocity', vector('(game.physics.angularVelocity(' + id + ') || [0,0,0])'));
  scope.set(prefix + 'constant_force', vector('constant(' + id + ', false)'));
  scope.set(prefix + 'constant_torque', vector('constant(' + id + ', true)'));
  for (const property of ['position','global_position','translation','scale','rotation','rotation_degrees']) {
    const name = property === 'translation' || property === 'global_position' ? 'position' : property.split('_')[0];
    const components = axes.map(axis => object + '.' + name + '.' + axis + (property === 'rotation_degrees' ? ' * 180 / Math.PI' : ''));
    scope.set(prefix + property, vector('[' + components.join(', ') + ']'));
  }
}

function write(key: string, op: string, value: Expression, scope: Scope, targets: Targets) {
  const parts = key.split('.');
  const axis = parts.length > 1 && axes.includes(parts[parts.length - 1]) ? parts.pop() : undefined;
  const binding = parts.length > 1 ? targets.get(parts[0]) : targets.get('');
  const target = parts[parts.length - 1];
  const current = scope.get(parts.join('.'));
  if (!current || current.readonly || current.collection || value.node || axis && !current.vector) throw new Error('invalid assignment to ' + key);
  const index = axis ? '[' + axes.indexOf(axis) + ']' : '';
  const left = axis ? scalar(current.js + index) : current;
  const next = op === '=' ? value : combine(left, op[0], value);
  if (left.vector !== next.vector) throw new Error('type mismatch on ' + key);
  if (target === 'speed_scale' && binding?.source?.layer !== undefined) {
    return 'game.setMotionSpeed(' + next.js + ', ' + JSON.stringify(binding.source.layer) + ');';
  }
  if (binding && (target === 'constant_force' || target === 'constant_torque')) {
    const arg = axis ? 'withAxis(' + current.js + ', ' + axes.indexOf(axis) + ', ' + next.js + ')' : next.js;
    return 'setConstant(game, ' + binding.id + ', ' + (target === 'constant_torque') + ', ' + arg + ');';
  }
  if (!binding || !/^(position|global_position|translation|scale|rotation|rotation_degrees|linear_velocity|angular_velocity)$/.test(target)) {
    return current.js + index + ' = ' + next.js + (next.vector && op === '=' ? '.slice()' : '') + ';';
  }
  if (target === 'linear_velocity' || target === 'angular_velocity') {
    const setter = target === 'linear_velocity' ? 'setVelocity' : 'setAngularVelocity';
    const arg = axis ? 'withAxis(' + current.js + ', ' + axes.indexOf(axis) + ', ' + next.js + ')' : next.js;
    return 'game.physics.' + setter + '(' + binding.id + ', ' + arg + ');';
  }
  const property = target === 'translation' || target === 'global_position' ? 'position' : target.split('_')[0];
  const factor = target === 'rotation_degrees' ? ' * Math.PI / 180' : '';
  const object = binding.object + '.' + property;
  if (axis) return object + '.' + axis + ' ' + op + ' ' + value.js + (op === '*=' || op === '/=' ? '' : factor) + ';';
  return 'setXYZ(' + object + ', ' + next.js + (factor ? ', Math.PI / 180' : '') + ');';
}

function statement(entry: Entry, line: string, scope: Scope, targets: Targets, call?: Call) {
  const playback = /^(?:@?onready\s+)?var\s+([A-Za-z_]\w*)(?:\s*:\s*AnimationNodeStateMachinePlayback)?\s*:?=\s*(\w+)(?:\.get\(\s*|\[\s*)&?["'](parameters\/[\w ./-]*playback)["']\s*[\])](?:\s+as\s+AnimationNodeStateMachinePlayback)?$/.exec(line);
  if (playback) {
    const symbol = scope.get(playback[2]);
    const path = symbol?.tree?.playback.get(playback[3]);
    if (!symbol || path === undefined || scope.has(playback[1])) throw new Error('invalid animation playback alias');
    scope.set(playback[1],{ ...symbol,playback:path });
    return '';
  }
  const control = /^(\w+)(?:(?:\.get\(\s*|\[\s*)&?["'](parameters\/[\w ./-]*playback)["']\s*[\])])?\.(travel|start|stop)\(\s*(?:&?["']([\w ./-]{1,128})["'])?\s*\)$/.exec(line);
  if (call && control && scope.get(control[1])?.tree) {
    const symbol = scope.get(control[1])!;
    const tree = symbol.tree!;
    const path = control[2] ? tree.playback.get(control[2]) : symbol.playback;
    if (path === undefined) throw new Error('missing animation state machine');
    const layer = JSON.stringify(tree.layer);
    if (control[3] === 'stop') return 'game.pauseMotion(' + layer + ');';
    const name = tree.states.get(path + control[4]);
    if (!name) throw new Error('missing animation state ' + path + control[4]);
    return control[3] === 'travel' ? 'game.travelMotion(' + JSON.stringify(name) + ', ' + layer + ');' :
      'game.playMotion(' + JSON.stringify(name) + ', 0, ' + layer + ');';
  }
  const active = /^(?:(\w+)\.)?active\s*=\s*(.+)$/.exec(line);
  const enabled = active && targets.get(active[1] ?? '')?.source?.tree;
  if (call && active && enabled) {
    const value = expression(active[2],scope,call);
    if (value.node || value.event || value.vector) throw new Error('expected animation active flag');
    const layer = JSON.stringify(enabled.layer);
    return 'if (' + value.js + ') game.playMotion(' + JSON.stringify(enabled.initial) + ', 0, ' + layer +
      '); else game.pauseMotion(' + layer + ');';
  }
  const setParameter = /^(\w+)\[\s*&?["'](parameters\/[\w ./-]+)["']\s*\]\s*=\s*(.+)$/.exec(line) ??
    /^(\w+)\.set\(\s*&?["'](parameters\/[\w ./-]+)["']\s*,\s*(.+)\)$/.exec(line);
  if (call && setParameter && scope.get(setParameter[1])?.tree) {
    const tree = scope.get(setParameter[1])!.tree!;
    const params = tree.parameters.get(setParameter[2]);
    const path=setParameter[2];
    const selector=tree.switches.get(path.slice(0,path.lastIndexOf('/')));
    if (selector && path.endsWith('/transition_request')) {
      const label=/^&?["']([\w ./-]{1,128})["']$/.exec(setParameter[3])?.[1];
      const alias=scope.get(setParameter[3]);
      if (label ? !selector.inputs.includes(label) : !alias?.keyOnly) throw new Error('unknown Transition input');
      return 'game.setMotionInput('+JSON.stringify(selector.state)+', '+(label ? JSON.stringify(label) : alias!.js)+
        ', '+JSON.stringify(tree.layer)+');';
    }
    const value = expression(setParameter[3],scope,call);
    const seek=tree.seeks.get(path);
    if (seek && !value.event && !value.node && !value.vector) {
      return 'game.seekMotionInput('+JSON.stringify(seek)+', Number('+value.js+'), '+JSON.stringify(tree.layer)+');';
    }
    const shot=setParameter[2].endsWith('/request') && tree.shots.get(setParameter[2].slice(0,-8));
    if (shot && !value.event && !value.node && !value.vector) {
      return 'game.requestMotion('+JSON.stringify(shot)+', Number('+value.js+'), '+JSON.stringify(tree.layer)+');';
    }
    if (!params || value.event || value.node || value.vector !== (params.length === 2)) {
      throw new Error('invalid animation parameter or value for ' + setParameter[2]);
    }
    const set = (name:string,v:string) => 'game.setMotionParameter(' + JSON.stringify(name) + ', Number(' + v + '), ' +
      JSON.stringify(tree.layer) + ');';
    return params.length === 1 ? set(params[0],value.js) : '{ const xy = ' + value.js + '; ' +
      set(params[0],'xy[0]') + ' ' + set(params[1],'xy[1]') + ' }';
  }
  const nodeAlias = /^(?:@?onready\s+)?var\s+([A-Za-z_]\w*)(?:\s*:\s*\w+)?\s*:?=\s*(\w+)$/.exec(line);
  if (nodeAlias && targets.has(nodeAlias[2])) {
    const ref = targets.get(nodeAlias[2])!;
    if (targets.has(nodeAlias[1]) || scope.has(nodeAlias[1])) throw new Error('duplicate node alias');
    targets.set(nodeAlias[1], ref);
    expose(scope, nodeAlias[1], ref);
    return '';
  }
  const collection = collectionStatement(line, scope, targets, call);
  if (collection) return collection;
  const tween = call && tweenStatement(line, scope, targets, call);
  if (tween) return tween;
  const decl = /^(?:(@export|export)(?:_range)?(?:\([^()]*\))?\s+|@onready\s+|onready\s+)?(?:var|const)\s+([A-Za-z_]\w*)(?:\s*:\s*(\w+))?(?:\s*:?=\s*(.+))?$/.exec(line);
  if (decl) {
    const [, exported, key, type, original] = decl;
    if (scope.has(key) || targets.has(key)) throw new Error('duplicate variable ' + key);
    if (type && !/^(float|int|bool|Vector[23]|StringName|String)$/.test(type) && !scope.has('enum:' + type)) throw new Error('unsupported variable type');
    const saved = exported && !call && Object.hasOwn(entry.props, key) ? entry.props[key] : undefined;
    const source = typeof saved === 'string' ? saved : original ?? (/^Vector[23]$/.test(type) ? 'Vector3.ZERO' : type === 'bool' ? 'false' : '0');
    const literal=/^&?["']([\w ./-]{1,128})["']$/.exec(source);
    if (literal && (!type || /^String(?:Name)?$/.test(type))) {
      scope.set(key,{js:JSON.stringify(literal[1]),vector:false,keyOnly:true,readonly:true});
      return '';
    }
    const init = expression(source, scope, call);
    if (type && /^String(?:Name)?$/.test(type) && !init.keyOnly) throw new Error('expected StringName');
    if (init.node) throw new Error('expected a value');
    if (type && /^Vector[23]$/.test(type) !== init.vector) throw new Error('type mismatch on ' + key);
    const js = 'v_' + key;
    scope.set(key, { js, vector: init.vector, keyOnly:init.keyOnly, readonly: !!init.keyOnly || line.startsWith('const ') });
    return 'let ' + js + ' = ' + init.js + (init.vector ? '.slice()' : '') + ';';
  }
  if (!call) throw new Error('unsupported declaration');
  if (line === 'pass') return '// pass';
  const label = /^(\w+)\.text\s*=\s*(?:"([^"\\]*)"|'([^'\\]*)')(?:\s*\+\s*str\((.+)\)(?:\s*\+\s*(?:"([^"\\]*)"|'([^'\\]*)'))?)?$/.exec(line);
  if (label && targets.get(label[1])?.source?.entry.type === 'Label') {
    const suffix = label[4] && expression(label[4], scope, call);
    const tail = label[5] ?? label[6];
    return 'setMessage(' + JSON.stringify(label[2] ?? label[3]) + (suffix ? ' + String(' + suffix.js + ')' : '') +
      (tail ? ' + ' + JSON.stringify(tail) : '') + ');';
  }
  const set = /^([A-Za-z_]\w*(?:\.\w+){0,2})\s*([+\-*/]?=)\s*(.+)$/.exec(line);
  if (set) return write(set[1], set[2], expression(set[3], scope, call), scope, targets);
  const invoke = /^(?:(\w+)\.)?(\w+)\((.*)\)$/.exec(line);
  if (!invoke) throw new Error('unsupported statement');
  const [, alias = '', method, args] = invoke;
  const target = targets.get(alias);
  if (target?.source?.entry.type === 'AnimationPlayer') {
    const layer = JSON.stringify(target.source.layer);
    if (method === 'pause' && !args.trim()) return 'game.pauseMotion(' + layer + ');';
    if (method === 'stop' && !args.trim()) return 'motionQueues.delete(' + layer + '); game.pauseMotion(' + layer + '); game.seekMotion(0, ' + layer + ');';
    if (method === 'clear_queue' && !args.trim()) return 'motionQueues.delete(' + layer + ');';
    if (method === 'seek') {
      const time = expression(args.replace(/,\s*(?:true|false)\s*$/, ''), scope, call);
      if (time.vector || time.node) throw new Error('expected a seek time');
      return 'game.seekMotion(' + time.js + ', ' + layer + ');';
    }
    if (method === 'play' || method === 'queue') {
      if (method === 'play' && !args.trim()) return 'game.playMotion(undefined, 0, ' + layer + ');';
      const clip = /^\s*&?(["'])([\w ./-]{1,128})\1(?:\s*,\s*(.+))?\s*$/.exec(args);
      if (!clip) throw new Error('expected a literal animation name');
      if (method === 'queue') {
        if (clip[3]) throw new Error('queue expects a single animation name');
        return 'queueMotion(game, ' + layer + ', ' + JSON.stringify(clip[2]) + ');';
      }
      const fade = clip[3] && expression(clip[3],scope,call);
      if (fade && (fade.vector || fade.node)) throw new Error('expected a blend duration');
      return 'startMotion(game, ' + layer + ', ' + JSON.stringify(clip[2]) + (fade ? ', Math.max(0, ' + fade.js + ')' : '') + ');';
    }
    throw new Error('unsupported AnimationPlayer method');
  }
  if (target?.source?.entry.type === 'Timer' && (method === 'start' || method === 'stop')) {
    if (method === 'start') {
      const wait = args.trim() ? expression(args, scope, call) : undefined;
      if (wait?.vector) throw new Error('expected timer duration');
      return 'startTimer(' + target.object + (wait ? ', ' + wait.js : '') + ');';
    }
    if (!args.trim()) return target.object + '.time_left = 0;';
  }
  if (target?.object && target.source?.entry.type !== 'Timer') {
    const prefix = alias ? alias + '.' : '';
    if ((method === 'show' || method === 'hide') && !args.trim()) return target.object + '.visible = ' + (method === 'show') + ';';
    const rotation = /^(?:rotate|rotate_object_local)_([xyz])$/.exec(method);
    if (rotation) return write(prefix + 'rotation.' + rotation[1], '+=', expression(args, scope, call), scope, targets);
    if (method === 'translate' || method === 'global_translate') {
      const value = expression(args, scope, call);
      if (!value.vector) throw new Error('expected a displacement');
      if (method === 'global_translate') return write(prefix + 'position', '+=', value, scope, targets);
      return 'translate(' + target.object + ', ' + value.js + ');';
    }
    if (method === 'apply_central_impulse') {
      const impulse = expression(args, scope, call);
      if (!impulse.vector) throw new Error('expected an impulse vector');
      return 'game.physics.impulse(' + target.id + ', ' + impulse.js + ');';
    }
    if (method === 'add_constant_central_force' || method === 'add_constant_torque') {
      const key = method === 'add_constant_torque' ? 'constant_torque' : 'constant_force';
      return write(prefix + key, '+=', expression(args, scope, call), scope, targets);
    }
  }
  if (alias) throw new Error('unsupported node method ' + method);
  return expression(line, scope, call, true).js + ';';
}

// Resolve NodePaths statically. No names or property snippets from the scene
// are interpolated as JavaScript identifiers.
function compile(lines: Line[], own: Source, resolve: (path: string) => Source | undefined, sources: Map<string, Source>, name: string,
  events: Events, connections: Connection[], actions: Scope, warn: Warn,markers:MotionMarker[]) {
  const methods = signatures(lines);
  // Method tracks may call only explicitly declared, translated functions.
  // Names and argument counts are resolved here, never looked up on objects.
  const handlers=new Map<string,string>();
  for (const marker of markers) {
    const fn=methods.get(marker.name);
    const values=marker.args ?? [];
    if (!fn || fn.callback || fn.params.length!==values.length || fn.params.some((param,i)=>
        param.vector || param.node || param.event || !!param.keyOnly!==(typeof values[i]==='string'))) {
      warn('Animation event '+marker.name+' has no matching translated method on '+own.entry.name+'.');
      continue;
    }
    const guards=fn.params.map((p,i)=>p.keyOnly ? 'typeof args['+i+'] === "string"' :
      '(typeof args['+i+'] === "boolean" || Number.isFinite(args['+i+']))');
    handlers.set(fn.name,'    if (name === '+JSON.stringify(fn.name)+' && args.length === '+values.length+
      (guards.length ? ' && '+guards.join(' && ') : '')+') '+fn.js+'(...args);');
  }
  const { entry } = own;
  const globals: Scope = new Map(actions);
  const targets: Targets = new Map();
  const code = ['function ' + name + '(game) {'];
  function target(alias: string, source: Source) {
    let object = '', id = JSON.stringify(source.visual?.id ?? 'node:' + source.index);
    if (source.entry.type === 'AnimationPlayer' && source.layer === undefined) {
      throw new Error('no playable clips on AnimationPlayer ' + source.entry.name);
    }
    if (source.entry.type === 'Label' && source !== [...sources.values()].find(s => s.entry.type === 'Label')) {
      throw new Error('only the first Label can be used as the Game Studio message');
    }
    if (source.entry.type === 'Timer') object = events.timer(source);
    else if (source.visual) {
      if (!alias) {
        code.push('  const id = ' + id + ';');
        id = 'id';
      }
      object = alias || 'self';
      code.push('  const ' + object + ' = game.objects.get(' + id + ');', '  if (!' + object + ') return () => {};');
    }
    targets.set(alias, { object, id, source });
  }
  target('', own);
  const paths = new Map<string, string>();
  const children = new Map<Source, Source[]>();
  const groups = new Map<string, Source[]>();
  const append = <K>(index: Map<K, Source[]>, key: K, source: Source) => {
    if (!index.has(key)) index.set(key, []);
    index.get(key)!.push(source);
  };
  for (const source of sources.values()) {
    const parent = source.entry.parent !== undefined && sources.get(source.entry.parent);
    if (parent) append(children, parent, source);
    for (const group of source.entry.groups ?? []) append(groups, group, source);
  }
  for (const line of lines) {
    line.text = line.text.replace(/"[^"]*"|'[^']*'|\$(?:"([^"]+)"|([a-zA-Z_]\w*(?:\/\w+)*))|\bget_node\(\s*["']([^"']+)["']\s*\)|\bget_tree\(\)\.get_first_node_in_group\(\s*&?["']([\w .-]+)["']\s*\)/g,
      (_, quoted, simple, get, group) => {
        if (!quoted && !simple && !get && !group) return _;
        const path = group ? 'group:' + group : quoted || simple || get;
        if (paths.has(path)) return paths.get(path)!;
        const child = group ? groups.get(group)?.[0] : !path.startsWith('/') && resolve(path);
        if (!child || paths.size >= 32) throw new Error('missing or ambiguous node on line ' + line.number);
        const object = 'child_' + paths.size;
        paths.set(path, object);
        target(object, child);
        return object;
      }).replace(/\bget_tree\(\)\.get_nodes_in_group\(\s*&?["']([\w .-]+)["']\s*\)\.(size|is_empty)\(\)/g,
        (_, group, method) => {
          const count = groups.get(group)?.length ?? 0;
          return String(method === 'size' ? count : count === 0);
        });
  }
  for (const [alias, target] of targets) expose(globals, alias, target);

  let i = 0;
  let matchIndex = 0;
  const bindings = new Map<Line, (scope: Scope, call?: Call) => string>();
  const attached: string[] = [];
  function configureSignals() {
    for (const link of connections) {
      try {
        const source = resolve('/' + link.from);
        const constants: Scope = new Map();
        const listen = events.listen(source, link.signal, methods.get(link.method), link, constants);
        attached.push(listen(constants));
      } catch (error) { warn('Signal ' + link.signal + ' skipped. ' + (error as Error).message); }
    }
    let query = 0;
    for (const line of lines) {
      if (!line.indent) continue;
      line.text = line.text.replace(/"[^"]*"|'[^']*'|\b(?:(\w+)\.)?(\w+)\.is_connected\(\s*(\w+)\s*\)/g,
        (text, alias, signal, method) => {
          if (!signal) return text;
          const symbol = '__gd_connected_' + query++;
          if (globals.has(symbol)) throw new Error('reserved signal symbol');
          const js = events.receiver(targets.get(alias ?? '')?.source, signal, methods.get(method));
          globals.set(symbol, { ...scalar(js), readonly: true });
          return symbol;
        });
      const remove = /^(?:(\w+)\.)?(\w+)\.disconnect\(\s*(\w+)\s*\)$/.exec(line.text);
      if (remove) {
        const js = events.receiver(targets.get(remove[1] ?? '')?.source, remove[2], methods.get(remove[3]), true);
        bindings.set(line, () => js);
        continue;
      }
      const link = scriptConnection(line.text);
      if (!link) continue;
      const source = targets.get(link.name ?? '')?.source;
      bindings.set(line, events.listen(source, link.signal, methods.get(link.method), link, globals));
    }
  }
  let localTargets: Targets;
  function nodeLoop(text: string, inner: Scope) {
    const loop = /^for\s+([A-Za-z_]\w*)\s+in\s+(?:get_tree\(\)\.get_nodes_in_group\(\s*&?["']([\w .-]+)["']\s*\)|(?:(\w+)\.)?get_children\(\))\s*:$/.exec(text);
    if (!loop) return;
    const [, variable, group, name] = loop;
    const source = localTargets.get(name ?? '')?.source;
    if (inner.has(variable) || !group && !source) throw new Error('ambiguous node loop');
    const members = (group ? groups.get(group) : children.get(source!)) ?? [];
    if (members.length > 64) throw new Error('too many nodes in scene loop');
    const ids = members.filter(n => n.visual).map(n => n.visual!.id);
    if (ids.length !== members.length) warn('Node iteration includes only nodes with a single Game Studio visual.');
    const id = 'v_' + variable;
    const link = { id, object: 'game.objects.get(' + id + ')' };
    localTargets.set(variable, link);
    expose(inner, variable, link);
    return { count: ids.length, header: 'for (const ' + id + ' of ' + JSON.stringify(ids) + ') {' };
  }
  function suspension(text: string, method: Method, scope: Scope, repetitions: number, returning = false) {
    const parts = /^(?:(?:(var)\s+)?([A-Za-z_]\w*(?:\.\w+){0,2})\s*(?::\s*(\w+)?\s*)?=\s*)?await\s+(.+)$/.exec(text);
    if (!parts) return;
    const [, declaration, key, type, source] = parts;
    if (!method.suspends) throw new Error('invalid await');
    const delay = /^get_tree\(\)\.create_timer\((.+)\)\.timeout$/.exec(source);
    const wait = /^(?:(\w+)\.)?(\w+)$/.exec(source);
    const helper = /^(\w+)\(.*\)$/.exec(source);
    let result: Expression;
    if (delay || /^get_tree\(\)\.(process_frame|physics_frame)$/.test(source)) {
      if (key || returning) throw new Error('frame and timer waits have no return value');
      const value = delay ? expression(delay[1], scope, callsFrom(method, methods, repetitions)) : scalar('0');
      if (value.vector || value.node || value.event) throw new Error('expected a delay in seconds');
      return 'yield { delay: ' + value.js + ' };';
    } else if (wait) {
      const tween = scope.get(wait[1]);
      if (tween?.tween && wait[2] === 'finished') {
        if (key || returning) throw new Error('finished has no return value');
        return 'yield { key: ' + tween.js + ' };';
      }
      const from = localTargets.get(wait[1] ?? '')?.source;
      if (!from) throw new Error('missing signal source');
      const signal = events.signal(from, wait[2]);
      if ((key || returning) && signal.types.length !== 1) throw new Error('await assignment requires a signal with one argument');
      result = { js: 'yield { key: ' + signal.key + ' }', vector: signal.types[0] ?? false,
        node: signal.hasContact, keyOnly: signal.animation };
    } else if (helper && methods.has(helper[1])) {
      if ((key || returning) && methods.get(helper[1])!.result === 'void') throw new Error('awaited helper has no result');
      result = expression(source, scope, callsFrom(method, methods, repetitions, true), true);
    } else throw new Error('unsupported await source');
    if (key && result.keyOnly) {
      if (!declaration || (type && type !== 'StringName' && type !== 'String') ||
          key.includes('.') || scope.has(key) || localTargets.has(key)) throw new Error('declare a local animation name');
      scope.set(key, { js: 'v_' + key, vector: false, readonly: true, keyOnly: true });
      return 'const v_' + key + ' = ' + result.js + ';';
    }
    if (returning) {
      if (result.keyOnly) throw new Error('animation names are only available for comparisons');
      if (result.node || method.result !== (result.vector ? 'vector' : 'scalar')) throw new Error('wrong return type');
      return 'return (' + result.js + ');';
    }
    if (!key) return result.js + ';';
    const init = '(' + result.js + ')';
    if (!declaration) {
      if (result.node || type) throw new Error('declare awaited nodes with var');
      return write(key, '=', { ...result, js: init }, scope, localTargets);
    }
    if (key.includes('.') || scope.has(key) || localTargets.has(key)) throw new Error('invalid await variable');
    const js = 'v_' + key;
    if (result.node) {
      if (type && !/^(Node|Node3D|Area3D|CharacterBody3D|PhysicsBody3D|RigidBody3D|StaticBody3D)$/.test(type)) {
        throw new Error('expected a node variable');
      }
      const target = { id: js, object: 'game.objects.get(' + js + ')' };
      localTargets.set(key, target);
      expose(scope, key, target);
    } else {
      if (type && (!/^(?:Vector[23]|int|float|bool)$/.test(type) || type.startsWith('Vector') !== result.vector)) {
        throw new Error('await result type mismatch');
      }
      scope.set(key, { js, vector: result.vector });
    }
    return 'let ' + js + ' = ' + init + (result.vector ? '.slice()' : '') + ';';
  }
  function block(method: Method, depth: number, parent: number, scope: Scope, repetitions = 1, inLoop = false): boolean {
    const outerTargets = localTargets;
    localTargets = new Map(localTargets);
    const indent = lines[i]?.indent;
    if (depth > 16 || indent === undefined || indent <= parent) throw new Error('invalid block indentation');
    const prefix = '  '.repeat(depth);
    const call = callsFrom(method, methods, repetitions);
    let allowElse = false, branchReturns = false, returns = false;
    while (i < lines.length && lines[i].indent > parent) {
      const line = lines[i++];
      if (line.indent !== indent) throw new Error('unexpected indent');
      method.weight += repetitions;
      const match = /^match\s+(.+):$/.exec(line.text);
      if (match) {
        const value = expression(match[1], scope, call);
        if (value.vector) throw new Error('expected a scalar match value');
        const level = lines[i]?.indent, symbol = 'match_' + matchIndex++;
        if (!(level > indent)) throw new Error('expected match cases');
        code.push(prefix + 'const ' + symbol + ' = ' + value.js + ';');
        let first = true, fallback = false, allReturn = true;
        while (i < lines.length && lines[i].indent > indent) {
          const item = lines[i++];
          if (item.indent !== level || !item.text.endsWith(':') || fallback) throw new Error('invalid match case');
          const pattern = item.text.slice(0,-1).trim();
          fallback = pattern === '_';
          const choices = pattern.split(',').map(p => p.trim());
          if (choices.length > 32) throw new Error('too many match patterns');
          const condition = fallback ? '' : 'if (' + choices.map(p => {
            const field = scope.get(p);
            if (field?.readonly && /^-?\d+$/.test(field.js)) return symbol + ' === ' + field.js;
            if (!/^(?:-?\d{1,9}|false|true)$/.test(p)) throw new Error('expected an integer, enum, boolean or _');
            return symbol + ' === ' + (p === 'true' || p === 'false' ? p : Number(p));
          }).join(' || ') + ') ';
          code.push(prefix + (first ? '' : 'else ') + condition + '{');
          if (!block(method, depth + 1, level, new Map(scope), repetitions, inLoop)) allReturn = false;
          code.push(prefix + '}');
          first = false;
        }
        if (allReturn && fallback) returns = true;
        allowElse = false;
        continue;
      }
      const branch = /^(if|elif)\s+(.+):$/.exec(line.text);
      if (branch || line.text === 'else:') {
        if (branch?.[1] !== 'if' && !allowElse) throw new Error('unexpected else');
        const keyword = branch ? (branch[1] === 'if' ? 'if' : 'else if') + ' (' + expression(branch[2], scope, call).js + ')' : 'else';
        code.push(prefix + keyword + ' {');
        const returnsHere = block(method, depth + 1, indent, new Map(scope), repetitions, inLoop);
        branchReturns = (branch?.[1] === 'if' || branchReturns) && returnsHere;
        if (!branch && branchReturns) returns = true;
        code.push(prefix + '}');
        allowElse = !!branch;
        continue;
      }
      allowElse = false;
      if (line.text.startsWith('for ')) {
        const inner = new Map(scope);
        const outer = localTargets;
        localTargets = new Map(localTargets);
        const loop = nodeLoop(line.text, inner) ?? rangeLoop(line.text, inner);
        const times = repetitions * Math.max(1, loop.count);
        if (times > 256) throw new Error('nested loop limit exceeded');
        code.push(prefix + loop.header);
        block(method, depth + 1, indent, inner, times, true);
        localTargets = outer;
        code.push(prefix + '}');
      } else if (/^(break|continue)$/.test(line.text)) {
        if (!inLoop) throw new Error('loop control outside a loop');
        code.push(prefix + (line.text === 'break' ? 'break;' : 'continue;'));
      } else if (/^return\s+await\s/.test(line.text)) {
        code.push(prefix + suspension(line.text.slice(7).trim(), method, scope, repetitions, true));
        returns = true;
      } else if (/^return(?:\s|$)/.test(line.text)) {
        const value = line.text === 'return' ? undefined : expression(line.text.slice(7), scope, call);
        if (value?.node || method.result !== (value ? value.vector ? 'vector' : 'scalar' : 'void')) throw new Error('wrong return type');
        code.push(prefix + (value ? 'return ' + value.js + ';' : 'return;'));
        returns = true;
      } else code.push(prefix + (bindings.get(line)?.(scope, call) ?? suspension(line.text, method, scope, repetitions) ??
        events.emit(own, line.text, scope, call) ?? events.defer(line.text, methods, scope, call) ??
        statement(entry, line.text, scope, localTargets, call)));
    }
    localTargets = outerTargets;
    return returns;
  }
  try {
    for (i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.indent || line.text.startsWith('func ') || /^(?:extends|class_name)\s+[A-Za-z_]\w*$/.test(line.text)) continue;
      if (line.text.startsWith('signal ') || enumValues(line.text, globals)) continue;
      const result = statement(entry, line.text, globals, targets);
      if (result) code.push('  ' + result);
    }
    configureSignals();
    for (i = 0; i < lines.length;) {
      const line = lines[i++];
      if (line.indent) throw new Error('unexpected indentation');
      const header = /^func\s+(\w+)/.exec(line.text);
      if (!header) continue;
      const method = methods.get(header[1])!;
      const scope = new Map(globals);
      localTargets = new Map(targets);
      const params = method.params.map(param => {
        if (scope.has(param.name) || targets.has(param.name)) throw new Error('duplicate parameter');
        if (param.event) {
          scope.set(param.name, { js: 'eventKey', vector: false, event: true, readonly: true });
          return 'eventKey, pressed';
        }
        const js = method.callback ? 'dt' : 'v_' + param.name;
        if (param.node) {
          const value = { id: js, object: 'game.objects.get(' + js + ')' };
          localTargets.set(param.name, value);
          expose(scope, param.name, value);
        } else scope.set(param.name, { js, vector: param.vector, keyOnly: param.keyOnly, readonly: param.keyOnly });
        return js;
      });
      if (method.suspends) {
        code.push('  function ' + method.js + '(...args) { return resume(task_' + method.js + '(...args)); }');
      }
      code.push((method.suspends ? '  function* task_' : '  function ') + method.js + '(' + params.join(', ') + ') {');
      if (!block(method, 2, 0, scope) && method.result !== 'void') throw new Error('not every path returns a value');
      code.push('  }');
    }
    if (!attached.length && !handlers.size && ![...methods.values()].some(method => method.callback)) throw new Error('no supported callbacks');
    checkWork(methods);
  } catch (error) {
    throw new Error('line ' + (lines[Math.min(i, lines.length - 1)]?.number ?? 1) + ' · ' + (error as Error).message);
  }
  code.push(...attached.map(s => '  ' + s));
  code.push('  function run(dt) {');
  for (const key of ['_physics_process', '_process']) if (methods.has(key)) code.push('    ' + key + '(dt);');
  code.push('  }');
  if (methods.has('_ready')) code.push('  run.ready = _ready;');
  if (handlers.size) code.push('  run.marker = function(name, args) {',...handlers.values(),'  };');
  for (const key of ['_input','_unhandled_input']) if (methods.has(key)) code.push('  run.' + key + ' = ' + key + ';');
  code.push('  return run;', '}');
  return code.join('\n');
}

const helpers = [
  'function setMessage(text) {\n  const message = typeof document === "undefined" ? null : document.getElementById("message");\n  if (message) message.textContent = text;\n}',
  'function components(a, b, op) {\n  return [0,1,2].map(i => op(Array.isArray(a) ? a[i] : a, Array.isArray(b) ? b[i] : b));\n}',
  'function setXYZ(target, v, factor = 1) {\n  target.x = v[0] * factor;\n  target.y = v[1] * factor;\n  target.z = v[2] * factor;\n}',
  'function withAxis(v, i, value) { v[i] = value; return v; }',
  'function lerp(a, b, t) { return a + (b - a) * t; }',
  'function moveToward(a, b, step) { return a + Math.sign(b - a) * Math.min(Math.abs(b - a), step); }',
  'function normalized(v) { const length = Math.hypot(...v) || 1; return v.map(n => n / length); }',
  'function dot(a, b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }',
  'function vectorLerp(a, b, t) { return a.map((n, i) => n + (b[i] - n) * t); }',
  'function vectorMove(a, b, step) {\n  const offset = b.map((n, i) => n - a[i]);\n  const length = Math.hypot(...offset);\n  return !length || length <= step ? b.slice() : a.map((n, i) => n + offset[i] * step / length);\n}',
  'function translate(obj, v) {\n  obj.translateX(v[0]);\n  obj.translateY(v[1]);\n  obj.translateZ(v[2]);\n}',
];

export function scripts(files: Files, { entries, resource, props, connections, root, scene }: EntryMap,
  visuals: Map<Entry, GameNode[]>, warn: Warn, playerIds: Map<Entry,string>, trees:Map<Entry,TreeBinding>,markers:MotionMarker[]) {
  const controllers: string[] = [];
  const dispatch:string[]=[];
  const names: string[] = [];
  let remaining = 94000;
  const readScript = scriptReader(files, root, scene, warn);
  const visible = [...entries].filter(([, entry]) => visuals.has(entry));
  const sources = new Map<string, Source>();
  for (const [path, entry] of entries) {
    const own = visuals.get(entry);
    const matches = !own && entry.type !== 'Timer' && entry.type !== 'Label' && entry.type !== 'AnimationPlayer' ?
      visible.filter(([child]) => !path || child.startsWith(path + '/')) : [];
    const objects = own ?? (matches.length === 1 ? visuals.get(matches[0][1]) : undefined);
    sources.set(path, { entry, visual: objects?.length === 1 ? objects[0] : undefined, index: sources.size,
      layer:playerIds.get(entry),tree:trees.get(entry) });
  }
  const events = new Events(sources.values(), warn);
  const forces: string[] = [];
  for (const { entry, visual } of sources.values()) {
    if (!/^RigidBody(3D)?$/.test(entry.type)) continue;
    for (const field of ['constant_force', 'constant_torque']) {
      const v = tuple(entry.props[field], 3);
      if (!v?.some(Boolean)) continue;
      if (visual?.body?.type !== 'dynamic' || v.some(n => Math.abs(n) > 10000)) {
        warn('Constant forces and torques require a single dynamic body and components within 10000.');
        continue;
      }
      forces.push('  setConstant(game, ' + JSON.stringify(visual.id) + ', ' + (field === 'constant_torque') +
        ', ' + JSON.stringify(v) + ');');
    }
  }
  const actions = inputBindings(props, warn);
  function resolve(from: string, relative: string) {
    if (relative.startsWith('/')) return sources.get(relative.slice(1));
    if (relative.includes(':')) return;
    const parts = from ? from.split('/') : [];
    for (const part of relative.split('/')) {
      if (part === '..') {
        if (!parts.length) return;
        parts.pop();
      } else if (part && part !== '.') parts.push(part);
    }
    return sources.get(parts.join('/'));
  }
  // Collect declarations before compiling receivers. A parent script can
  // subscribe to a custom signal declared later in a child's source file.
  const scripts = new Map<string, Line[]>();
  for (const [path, entry] of entries) {
    if (!entry.props.script || entry.props.script === 'null') continue;
    try {
      const lines = readScript(resource(entry.props.script));
      events.declarations.set(entry, customSignals(lines));
      scripts.set(path, lines);
    } catch (error) {
      warn('GDScript skipped on ' + entry.name + ' · ' + (error as Error).message);
    }
  }
  for (const link of connections) {
    if (!scripts.has(link.to)) warn('Godot signal skipped. Missing receiver for ' + link.signal + '.');
  }
  const byTarget=new Map<string,MotionMarker[]>();
  for (const marker of markers) {
    const target=marker.target ?? '';
    if (!byTarget.has(target)) byTarget.set(target,[]);
    byTarget.get(target)!.push(marker);
  }
  for (const path of byTarget.keys()) if (!scripts.has(path)) {
    warn('Animation events on '+(path || 'the scene root')+' were retained without a script receiver.');
  }
  for (const [path, lines] of scripts) {
    const own = sources.get(path)!;
    try {
      const name = 'controller' + (controllers.length + 1);
      const code = compile(lines, own, relative => resolve(path, relative), sources, name, events,
        connections.filter(link => link.to === path), actions, warn,byTarget.get(path) ?? []);
      remaining -= code.length + 40;
      if (remaining < 0) throw new Error('translated Script tab is full');
      if (code.includes('run.marker =')) dispatch.push('  if (event.target === '+JSON.stringify(path)+
        ') controllers['+controllers.length+'].marker?.(event.name, event.args ?? []);');
      controllers.push(code);
      names.push(name + '(game)');
      if (/_physics_process/.test(code)) warn('Physics callbacks run once per game update after the Game Studio physics step.');
      if (code.includes('game.keys') || code.includes('eventKey')) warn(actions.size ?
        'Input uses project keyboard mappings with Game Studio defaults for missing actions. Review the bindings in Script.' :
        'Input actions use Game Studio keyboard defaults. Review the bindings in Script.');
    } catch (error) {
      warn('GDScript skipped on ' + own.entry.name + ' · ' + (error as Error).message);
    }
  }
  if (!controllers.length && !forces.length) return;
  if (controllers.length) warn('Translated GDScript uses flattened scene transforms. Check rotations, dimensions and input in Play.');
  const source = controllers.join('\n\n');
  const inputs = ['_input', '_unhandled_input'].filter(key => source.includes('run.' + key + ' = '));
  const edges = !!inputs.length || source.includes('prior.has(');
  if (inputs.length) warn('Input callbacks use key changes sampled once per update, without GUI event consumption or key repeats.');
  const { definitions, setup, tick, finish } = events.runtime(source);
  if (source.includes('newTween()')) {
    definitions.push(...tweenRuntime(source.includes('function* task_')));
    setup.push('  tweens.clear();');
    warn('Tweens animate visual transforms in game time. Limit each sequence to 64 steps and 64 active tweens.');
  }
  if (forces.length || source.includes('constant(') || source.includes('setConstant(')) {
    definitions.push('const forces = new Map(), torques = new Map();',
      'function constant(id, torque) {',
      '  return ((torque ? torques : forces).get(id) || [0,0,0]).slice();',
      '}',
      'function setConstant(game, id, torque, v) {',
      '  const ok = torque ? game.physics.setTorque(id, v) : game.physics.setForce(id, v);',
      '  if (ok) (torque ? torques : forces).set(id, v.slice());',
      '}');
    setup.push('  forces.clear();', '  torques.clear();', ...forces);
    if (forces.length) warn('Initial constant forces and torques are set in Script at startup.');
  }
  const program = [
    '// Converted GDScript • Each controller gets fresh state on restart.',
    ...definitions,
    'let controllers = [];',
    edges ? 'let prior = new Set();' : '',
    '\nexport function start(game) {',
    ...setup,
    edges ? '  prior.clear();' : '',
    '  controllers = [\n    ' + names.join(',\n    ') + '\n  ];',
    '  for (let i = controllers.length - 1; i >= 0; i--) controllers[i].ready?.();',
    '}',
    ...(dispatch.length ? ['\nexport function motionEvent(game, event) {',...dispatch,'}'] : []),
    '\nexport function update(game, dt) {',
    ...tick,
    ...(inputs.length ? [
      '  for (const key of new Set([...prior, ...game.keys])) {',
      '    const pressed = game.keys.has(key);',
      '    if (pressed === prior.has(key)) continue;',
      ...inputs.map(key => '    for (const run of controllers) run.' + key + '?.(key, pressed);'),
      '  }',
    ] : []),
    '  for (const run of controllers) run(dt);',
    source.includes('newTween()') ? '  tickTweens(dt);' : '',
    ...finish,
    edges ? '  prior = new Set(game.keys);' : '',
    '}\n', source,
    ...collectionHelpers(source),
    ...helpers.filter(h => source.includes(h.split(' ')[1].split('(')[0] + '(')).map(h => '\n' + h),
  ].filter(Boolean).join('\n') + '\n';
  if (program.length > 100000) {
    warn('GDScript skipped. Combined callbacks exceed the Game Studio script size limit.');
    return;
  }
  return program;
}
