import type { GameNode } from '@softn/game';
import type { TreeBinding } from './animationTree';
import { expression, scalar, type Expression, type Call, type Scope } from './expression';
import type { Line, Method } from './functions';
import { numeric, type Connection, type Entry, type Warn } from './text';

export interface Source {
  entry: Entry;
  index: number;
  visual?: GameNode;
  layer?: string;
  tree?: TreeBinding;
}
export interface Target { object: string; id: string; source?: Source }
export type Targets = Map<string, Target>;
interface Signal {
  name: string;
  vectors: boolean[];
}

export function customSignals(lines: Line[]) {
  const signals = new Map<string, Signal>();
  for (const line of lines) {
    if (line.indent || !line.text.startsWith('signal ')) continue;
    const decl = /^signal\s+([A-Za-z_]\w*)(?:\(([^()]*)\))?$/.exec(line.text);
    if (!decl || signals.has(decl[1])) throw new Error('invalid signal declaration');
    const vectors = !decl[2]?.trim() ? [] : decl[2].split(',').map(p => {
      const arg = /^[a-zA-Z_]\w*(?:\s*:\s*(int|float|bool|Vector3|Vector2))?$/.exec(p.trim());
      if (!arg) throw new Error('unsupported signal parameter');
      return /^Vector[23]$/.test(arg[1]);
    });
    if (vectors.length > 8) throw new Error('too many signal parameters');
    signals.set(decl[1], { name: decl[1], vectors });
  }
  return signals;
}

const contactSignal = /^(?:body|area)_(?:entered|exited)$/;
const isBody = (type: string) => /^(?:Area|RigidBody|CharacterBody|KinematicBody|StaticBody|AnimatableBody)(?:3D)?$/.test(type);
const key = (source: Source, signal: string) => JSON.stringify(source.index + ':' + signal);

function argumentsOf(raw: string, scope: Scope, call?: Call) {
  if (!raw.trim()) return [];
  // Reuse the expression grammar so nested constructors and helpers retain
  // their type checks, call graph and size limits.
  const marker = scalar('0');
  let values: Expression[] = [];
  const result = expression('args(' + raw + ')', scope, (name, args, standalone) => {
    if (name !== 'args' || !standalone) return call?.(name,args,false);
    if (args.length > 8 || args.some(a => a.event)) throw new Error('unsupported callable arguments');
    values = args;
    return marker;
  }, true);
  if (result !== marker) throw new Error('expected callable arguments');
  return values;
}

type Options = Pick<Connection, 'flags' | 'binds' | 'unbinds'>;

function connectionFlags(raw: string) {
  let flags = 0;
  for (const part of raw.split('|')) {
    const flag = part.trim().replace(/^Object\./, '');
    if (flag === 'CONNECT_DEFERRED') flags |= 1;
    else if (flag === 'CONNECT_PERSIST') flags |= 2;
    else if (flag === 'CONNECT_ONE_SHOT' || flag === 'CONNECT_ONESHOT') flags |= 4;
    else if (/^[0-7]$/.test(flag)) flags |= Number(flag);
    else throw new Error('unsupported connection flag');
  }
  return flags;
}

export function scriptConnection(text: string) {
  const link = /^(?:(\w+)\.)?(\w+)\.connect\(\s*(\w+)(?:\.bind\((.*)\)|\.unbind\((\d+)\))?\s*(?:,\s*([\w.| ]+))?\)$/.exec(text);
  if (link) return {
    name: link[1], signal: link[2], method: link[3], binds: link[4],
    unbinds: Number(link[5] ?? 0), flags: connectionFlags(link[6] ?? '0'),
  };
  const old = /^(?:(\w+)\.)?connect\(\s*["'](\w+)["']\s*,\s*self\s*,\s*["'](\w+)["']\s*\)$/.exec(text);
  if (old) return { name: old[1], signal: old[2], method: old[3] };
}

// Signal names, receiver functions and payloads are checked before generating
// a listener. Scene-file connections are installed before any _ready runs.
export class Events {
  private readonly timers = new Map<number, string>();
  private readonly players = new Map<string,number>();
  private animationSignal = false;
  private startedSignal = false;
  private changedSignal = false;
  private readonly bodies = new Map<string, number>();
  private readonly metadata = new Map<string, [string, string[]]>();
  private contacts = false;
  private signals = false;
  private deferred = false;
  readonly declarations = new Map<Entry, ReturnType<typeof customSignals>>();
  constructor(sources: Iterable<Source>, private readonly warn: Warn) {
    for (const { entry, visual, index, layer } of sources) {
      if (layer !== undefined) this.players.set(layer,index);
      if (!visual) continue;
      if (isBody(entry.type)) {
        this.bodies.set(visual.id, index);
        this.metadata.set(visual.id, [entry.name, entry.groups ?? []]);
      } else if (!this.metadata.has(visual.id)) this.metadata.set(visual.id, [entry.name, entry.groups ?? []]);
    }
  }

  timer({ index, entry }: Source) {
    const p = entry.props;
    const wait = Math.max(.001, numeric(p.wait_time, 1));
    if (!this.timers.has(index) && this.timers.size >= 128) throw new Error('timer limit exceeded');
    this.timers.set(index, JSON.stringify({
      wait_time: wait, one_shot: p.one_shot === 'true', paused: p.paused === 'true',
      time_left: p.autostart === 'true' ? wait : 0,
    }));
    return 'timers[' + index + ']';
  }

  signal(source: Source, signal: string) {
    const hasContact = contactSignal.test(signal) && /^(Area|RigidBody)(3D)?$/.test(source.entry.type);
    const timer = source.entry.type === 'Timer' && signal === 'timeout';
    const animation = source.layer !== undefined && /^animation_(finished|started|changed)$/.test(signal);
    const custom = this.declarations.get(source.entry)?.get(signal);
    if (!hasContact && !timer && !custom && !animation) throw new Error('unsupported signal ' + signal);
    if (animation && signal === 'animation_finished') this.animationSignal = true;
    if (animation && signal === 'animation_started') this.startedSignal = true;
    if (animation && signal === 'animation_changed') this.changedSignal = true;
    if (hasContact && !source.visual) throw new Error('signal requires a single body');
    const types = custom?.vectors ?? (timer ? [] : animation && signal === 'animation_changed' ? [false,false] : [false]);
    if (hasContact) this.contacts = true;
    if (timer) this.timer(source);
    this.signals = true;
    return { types, hasContact, animation, key: key(source, signal) };
  }

  receiver(source: Source | undefined, signal: string, method: Method | undefined, remove = false) {
    if (!source || !method || method.callback) throw new Error('missing signal source or receiver');
    const map = 'listeners.get(' + this.signal(source,signal).key + ')';
    return remove ? map + '?.delete(' + method.js + ');' : 'Boolean(' + map + '?.has(' + method.js + '))';
  }

  listen(source: Source | undefined, signal: string, method: Method | undefined, options: Options, globals: Scope) {
    if (!method || method.callback || !source) throw new Error('missing signal source or receiver');
    const { types, hasContact, animation } = this.signal(source, signal);
    const { flags = 0, unbinds = 0, binds = '' } = options;
    if (unbinds > types.length) throw new Error('too many ignored signal arguments');
    const sent = types.length - unbinds;
    // Infer receiver parameters before compiling their bodies, even when
    // the receiver is defined above the connect() statement. Local bindings
    // that cannot be inferred here can use an explicit parameter type.
    let known: Expression[] | undefined;
    try { known = argumentsOf(binds, globals); } catch { /* resolve in the calling scope below */ }
    const fixed = types.slice(0,sent).map(vector => ({ vector, node: hasContact, keyOnly: animation }));
    const all = [...fixed, ...(known ?? [])];
    const wrong = (v: Pick<Expression,'vector' | 'node' | 'keyOnly'>, i: number) => {
      const p = method.params[i];
      return v.vector !== p.vector || !!v.node !== !!p.node || !!v.keyOnly !== !!p.keyOnly;
    };
    if (method.params.length < sent || (known && all.length !== method.params.length) ||
        all.some((v,i) => !method.params[i].untyped && wrong(v,i))) throw new Error('signal argument mismatch');
    for (const [i, param] of method.params.entries()) {
      if (all[i]) {
        param.vector = all[i].vector;
        param.node = !!all[i].node;
        param.keyOnly = !!all[i].keyOnly;
      }
      param.untyped = false;
    }
    if (flags & 1) this.deferred = true;
    return (scope: Scope, call?: Call) => {
      const bound = known ?? argumentsOf(binds,scope,call);
      if (method.params.length !== sent + bound.length || bound.some((v,i) => wrong(v,i + sent))) {
        throw new Error('check bound arguments and receiver types');
      }
      return 'listen(' + [key(source,signal), method.js, flags, sent, ...bound.map(v => v.js)].join(', ') + ');';
    };
  }

  defer(text: string, methods: Map<string,Method>, scope: Scope, call: Call) {
    const match = /^(\w+)\.call_deferred\((.*)\)$/.exec(text) ??
      /^call_deferred\(\s*&?["'](\w+)["']\s*(?:,\s*(.*))?\)$/.exec(text);
    if (!match) return;
    const method = methods.get(match[1]);
    const args = argumentsOf(match[2] ?? '',scope,call);
    // Validate the exact same helper call and count it against the static
    // work budget. The generated code captures a function, never a name.
    if (!method || !call(method.name,args,true)) throw new Error('missing deferred method');
    this.deferred = true;
    return 'enqueue(' + [method.js, ...args.map(a => a.js)].join(', ') + ');';
  }

  emit(source: Source, text: string, scope: Scope, call: Call) {
    const modern = /^(\w+)\.emit\((.*)\)$/.exec(text);
    const legacy = /^emit_signal\(\s*&?["'](\w+)["']\s*(?:,\s*(.*))?\)$/.exec(text);
    const match = modern ?? legacy;
    if (!match) return;
    const decl = this.declarations.get(source.entry)?.get(match[1]);
    if (!decl) throw new Error('unknown signal ' + match[1]);
    const args = argumentsOf(match[2] ?? '', scope, call);
    if (args.length !== decl.vectors.length || args.some((a, i) => a.vector !== decl.vectors[i] || a.node)) {
      throw new Error('wrong arguments for signal ' + decl.name);
    }
    this.signals = true;
    return 'fire(' + [key(source, decl.name), ...args.map(a => a.js)].join(', ') + ');';
  }

  runtime(code: string) {
    const definitions: string[] = [], setup: string[] = [], tick: string[] = [], finish: string[] = [];
    if (this.deferred || this.signals || this.timers.size) {
      definitions.push('function snapshot(value) { return Array.isArray(value) ? value.slice() : value; }');
    }
    if (this.deferred) {
      definitions.push('const queued = [];',
        'function enqueue(handler, ...args) {',
        '  if (queued.length < 128) queued.push([handler, args.map(snapshot)]);',
        '}');
      setup.push('  queued.length = 0;');
      finish.push('  for (const [handler, args] of queued.splice(0)) handler(...args);');
      this.warn('Deferred calls run at the end of a game update. Calls queued during delivery wait until the next update. Queue limit 128.');
    }
    const suspends = code.includes('function* task_');
    if (suspends) {
      definitions.push('let waiting = [];',
        'function resume(task, value) {',
        '  const result = task.next(value);',
        '  if (result.done) return result.value;',
        '  if (waiting.length < 64) waiting.push({ task, ...result.value });',
        '}',
        'function wake(key, dt, value) {',
        '  const ready = [];',
        '  waiting = waiting.filter(item => {',
        '    if (item.key !== key) return true;',
        '    if (key === undefined && (item.delay -= dt) > 1e-10) return true;',
        '    ready.push(item.task);',
        '    return false;',
        '  });',
        '  for (const task of ready) {',
        ...(this.signals || this.timers.size ? ['    if (typeof key === "string" && --signalBudget < 0) break;'] : []),
        '    resume(task, Array.isArray(value) ? value.slice() : value);',
        '  }',
        '}');
      setup.push('  waiting = [];');
      this.warn('Await uses game updates for frame and delay timing. Up to 64 suspended calls can wait at once.');
    }
    if (code.includes('inGroup(') || code.includes('nodeName(')) {
      definitions.push('const nodeData = new Map(' + JSON.stringify([...this.metadata]) + ');',
        'function inGroup(id, group) { return nodeData.get(id)?.[1].includes(group) || false; }',
        'function nodeName(id) { return nodeData.get(id)?.[0]; }');
    }
    if (this.signals || this.timers.size) {
      definitions.push('const listeners = new Map();', 'const pending = new Set();', 'let signalBudget = 128;',
        'function listen(key, handler, flags, sent, ...bound) {',
        '  if (!listeners.has(key)) listeners.set(key, new Map());',
        '  const receivers = listeners.get(key);',
        '  if (!receivers.has(handler)) receivers.set(handler, { flags, sent, bound: bound.map(snapshot) });',
        '}',
        'function fire(key, ...args) {',
        '  if (pending.has(key) || pending.size >= 16) return;',
        '  pending.add(key);',
        '  const receivers = listeners.get(key);',
        '  const deliveries = Array.from(receivers || []);',
        ...(suspends ? ['  wake(key, 0, args[0]);'] : []),
        '  for (const [handler, connection] of deliveries) {',
        '    if (receivers.get(handler) !== connection) continue;',
        '    if (--signalBudget < 0) break;',
        '    if (connection.flags & 4) receivers.delete(handler);',
        '    const values = args.slice(0, connection.sent).concat(connection.bound);',
        ...(this.deferred ? ['    if (connection.flags & 1) { enqueue(handler, ...values); continue; }'] : []),
        '    handler(...values.map(snapshot));',
        '  }',
        '  pending.delete(key);',
        '}');
      setup.push('  listeners.clear();', '  pending.clear();', '  signalBudget = 128;');
      tick.push('  signalBudget = 128;');
      this.warn('Signals run synchronously unless deferred. Reentrant emissions and more than 128 deliveries per update are suppressed.');
    }
    if (suspends) tick.push('  wake(undefined, dt);');
    const queues = code.includes('queueMotion(');
    if (queues || this.startedSignal || this.animationSignal) {
      definitions.push('const animationPlayers = new Map(' + JSON.stringify([...this.players]) + ');');
    }
    if (queues || this.startedSignal || code.includes('startMotion(') || code.includes('motionQueues.')) {
      definitions.push('const motionQueues = new Map();',
        'function startMotion(game, layer, name, blend = 0, queued = false) {',
        '  if (!game.playMotion(name, blend, layer)) return;',
        '  if (!queued) motionQueues.delete(layer);',
        ...(this.startedSignal ? ['  fire(animationPlayers.get(layer) + ":animation_started", name);'] : []),
        '}');
      if (queues) definitions.push('function queueMotion(game, layer, name) {',
        '  if (!game.hasMotion(name, layer)) return;',
        '  if (!game.motionState(layer)?.playing) return startMotion(game, layer, name);',
        '  if (!motionQueues.has(layer)) motionQueues.set(layer, []);',
        '  const queue = motionQueues.get(layer);',
        '  if (queue.length < 64) queue.push(name);',
        '}');
      setup.push('  motionQueues.clear();');
    }
    if (this.animationSignal || queues) {
      definitions.push('const finishedMotion = new Set();');
      setup.push('  finishedMotion.clear();');
      tick.push('  for (const [layer, index] of animationPlayers) {',
        '    const motion = game.motionState(layer);',
        '    if (!motion?.ended || finishedMotion.has(layer)) continue;',
        ...(queues ? ['    const queue = motionQueues.get(layer);',
          '    if (queue?.length) {',
          '      const next = queue.shift();',
          '      startMotion(game, layer, next, 0, true);',
          ...(this.changedSignal ? ['      fire(index + ":animation_changed", motion.current, next);'] : []),
          '      continue;',
          '    }'] : []),
        ...(this.animationSignal ? ['    fire(index + ":animation_finished", motion.current);'] : []),
        '  }');
      finish.push('  finishedMotion.clear();',
        '  for (const layer of animationPlayers.keys()) if (game.motionState(layer)?.ended) finishedMotion.add(layer);');
    }
    if (this.timers.size) {
      definitions.push('let timers;', 'function startTimer(t, wait = -1) {',
        '  if (wait > 0) t.wait_time = wait;', '  t.time_left = t.wait_time;', '}');
      setup.push('  timers = {', ...[...this.timers].map(([index, timer]) => '    ' + index + ': ' + timer + ','), '  };');
      tick.push('  for (const index in timers) {',
        '    const t = timers[index];',
        '    if (t.paused || t.time_left <= 0) continue;',
        '    t.time_left -= dt;',
        '    if (t.time_left > 1e-10) continue;',
        '    t.time_left = t.one_shot ? 0 : Math.max(1e-9, t.time_left + t.wait_time);',
        '    fire(index + ":timeout");',
        '  }');
      this.warn('Timers use game time and deliver at most one timeout per update.');
    }
    if (this.contacts) {
      definitions.push('const bodySources = new Map(' + JSON.stringify([...this.bodies]) + ');',
        'export function contact(game, event) {',
        '  if (!event.b) return;',
        '  const phase = event.phase === "begin" ? "_entered" : "_exited";',
        '  function notify(source, other) {',
        '    if (!bodySources.has(source)) return;',
        '    const body = game.project.nodes.find(n => n.id === other);',
        '    if (body) fire(bodySources.get(source) + ":" + (body.body?.sensor ? "area" : "body") + phase, other);',
        '  }',
        '  notify(event.a, event.b);',
        '  notify(event.b, event.a);',
        '}');
      this.warn('Area and body signals use Game Studio physics contacts. Check monitoring and collision layers in Play.');
    }
    return { definitions, setup, tick, finish };
  }
}
