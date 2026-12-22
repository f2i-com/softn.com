import type { Game, GameHooks } from './game';
import { levelIdPattern } from './levels';

export const graphEvents = ['start', 'update', 'key', 'collect', 'contact', 'win', 'enter', 'interact', 'timer', 'lose', 'button', 'fall'] as const;
export const graphConditions = ['held', 'score', 'visible', 'number', 'chance'] as const;
export const graphActions = ['speed', 'jump', 'move', 'spin', 'impulse', 'visibility', 'animation', 'motion',
  'message', 'sound', 'particles', 'wait', 'set', 'end', 'restart', 'travel'] as const;
export type GraphKind = (typeof graphEvents | typeof graphConditions | typeof graphActions)[number];
export const maxGraphNodes = 64;
/** Paths held by a Wait block at the same time. Later ones are dropped. */
export const maxGraphWaits = 16;
export const numberTests = ['=', '<', '>', '<=', '>='] as const;
/** A number the logic, the display and scripts share. It resets on restart. */
export const validNumberName = (name: unknown): name is string =>
  typeof name === 'string' && /^[a-zA-Z][\w-]{0,23}$/.test(name) && name !== 'constructor' && name !== 'prototype';
export const maxNumber = 1000000;

/** Edges are stored at the output. Conditions follow next on true, otherwise on false. */
export type GraphNode = {
  id: string;
  x: number;
  y: number;
  next?: string;
  otherwise?: string;
} & (
  | { kind: 'start' | 'update' | 'collect' | 'win' | 'lose' | 'jump' | 'restart' }
  | { kind: 'key' | 'held'; key: string }
  | { kind: 'score' | 'speed'; value: number }
  | { kind: 'contact' | 'visible' | 'interact'; target: string }
  | { kind: 'enter'; target: string; radius: number }
  | { kind: 'fall'; below: number }
  | { kind: 'timer'; seconds: number; repeat?: boolean }
  | { kind: 'wait'; seconds: number }
  | { kind: 'button'; button: string }
  | { kind: 'number'; name: string; compare: typeof numberTests[number]; value: number }
  | { kind: 'set'; name: string; mode: 'set' | 'add'; value: number }
  | { kind: 'chance'; percent: number }
  | { kind: 'message'; text: string }
  | { kind: 'sound'; clip: string; volume?: number }
  | { kind: 'particles'; target: string; mode: 'burst' | 'start' | 'stop' }
  | { kind: 'end'; result: 'win' | 'lose' }
  | { kind: 'travel'; level: string }
  | { kind: 'animation'; target: string; clip: number | 'pause' | 'resume' }
  | { kind: 'motion'; action: 'play' | 'pause' | 'resume' | 'stop'; clip?: string; fade?: number; layer?: string }
  | { kind: 'move' | 'spin' | 'impulse'; target: string; axis: 'x' | 'y' | 'z'; value: number }
  | { kind: 'visibility'; target: string; mode: 'show' | 'hide' | 'toggle' }
);

export interface GameGraph {
  nodes: GraphNode[];
}

const inRange = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;
const validId = (id: string) => typeof id === 'string' && /^[\w-]{1,80}$/.test(id);
const isEvent = (kind: GraphKind) => graphEvents.some(k => k === kind);
const isCondition = (kind: GraphKind) => graphConditions.some(k => k === kind);

function validParameters(node: GraphNode): boolean {
  // The editor also uses the presence of these fields to pick its controls.
  const fields = (...extra: string[]) => Object.keys(node).every(k =>
    ['id', 'kind', 'x', 'y', 'next', 'otherwise'].includes(k) || extra.includes(k));
  switch (node.kind) {
    case 'start': case 'update': case 'collect': case 'win': case 'lose': case 'jump': case 'restart': return fields();
    case 'key': case 'held':
      return fields('key') && typeof node.key === 'string' && /^([a-z0-9]{1,24}| )$/i.test(node.key);
    case 'score': return fields('value') && Number.isInteger(node.value) && inRange(node.value, 0, 1000000);
    case 'speed': return fields('value') && inRange(node.value, 0, 30);
    case 'visibility':
      return fields('target', 'mode') && ['show', 'hide', 'toggle'].includes(node.mode) && validTarget(node.target);
    case 'animation':
      return fields('target', 'clip') && validTarget(node.target) && (node.clip === 'pause' || node.clip === 'resume' ||
        (Number.isInteger(node.clip) && inRange(node.clip, -1, 255)));
    case 'motion':
      return fields('action', 'clip', 'fade', 'layer') && ['play','pause','resume','stop'].includes(node.action) &&
        (node.layer === undefined || validId(node.layer)) &&
        (node.clip === undefined ? node.action !== 'play' : typeof node.clip === 'string' && !!node.clip.trim() && node.clip.length <= 128) &&
        (node.fade === undefined || inRange(node.fade,0,60));
    case 'contact': case 'visible': case 'interact': return fields('target') && validTarget(node.target);
    case 'enter': return fields('target', 'radius') && validTarget(node.target) && inRange(node.radius, 0.1, 500);
    case 'fall': return fields('below') && inRange(node.below, -10000, 10000);
    case 'timer':
      return fields('seconds', 'repeat') && inRange(node.seconds, 0.1, 3600) &&
        (node.repeat === undefined || typeof node.repeat === 'boolean');
    case 'wait': return fields('seconds') && inRange(node.seconds, 0.1, 600);
    case 'number':
      return fields('name', 'compare', 'value') && validNumberName(node.name) && numberTests.includes(node.compare) &&
        inRange(node.value, -maxNumber, maxNumber);
    case 'set':
      return fields('name', 'mode', 'value') && validNumberName(node.name) && ['set', 'add'].includes(node.mode) &&
        inRange(node.value, -maxNumber, maxNumber);
    case 'button': return fields('button') && typeof node.button === 'string' && /^[\w-]{1,40}$/.test(node.button);
    case 'chance': return fields('percent') && inRange(node.percent, 0, 100);
    case 'message':
      return fields('text') && typeof node.text === 'string' && !!node.text.trim() && node.text.length <= 200 &&
        // eslint-disable-next-line no-control-regex
        !/[\u0000-\u001f\u007f]/.test(node.text);
    case 'sound':
      return fields('clip', 'volume') && typeof node.clip === 'string' && /^[a-zA-Z][\w-]{0,63}$/.test(node.clip) &&
        (node.volume === undefined || inRange(node.volume, 0, 1));
    case 'particles':
      return fields('target', 'mode') && validTarget(node.target) && ['burst', 'start', 'stop'].includes(node.mode);
    case 'end': return fields('result') && ['win', 'lose'].includes(node.result);
    case 'travel': return fields('level') && typeof node.level === 'string' && levelIdPattern.test(node.level);
    case 'move': case 'spin': case 'impulse':
      return fields('target', 'axis', 'value') && validTarget(node.target) && ['x', 'y', 'z'].includes(node.axis) &&
        inRange(node.value, -3600, 3600);
    default: return false;
  }
}

// Object IDs can outlive an object when it is removed in the editor. Such
// actions are skipped, and a missing object fails the visibility condition.
const validTarget = (id: string) => id === '$player' || validId(id);

export function validateGraph(value: unknown): asserts value is GameGraph {
  const graph = value as GameGraph;
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length > maxGraphNodes) {
    throw new Error('A logic graph needs an array of up to ' + maxGraphNodes + ' nodes.');
  }
  const nodes = new Map<string, GraphNode>();
  for (const n of graph.nodes) {
    if (!n || !validId(n.id) || nodes.has(n.id) ||
        !inRange(n.x, -10000, 10000) || !inRange(n.y, -10000, 10000) ||
        !validParameters(n) || (n.otherwise !== undefined && !isCondition(n.kind))) {
      throw new Error('Invalid logic node at index ' + nodes.size + '.');
    }
    nodes.set(n.id, n);
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  function check(node: GraphNode) {
    if (done.has(node.id)) return;
    if (visiting.has(node.id)) throw new Error('That wire would create a loop. Use Every frame or a repeating Timer for repeated actions.');
    visiting.add(node.id);
    for (const edge of [node.next, node.otherwise]) {
      if (edge === undefined) continue;
      const to = nodes.get(edge);
      if (!to || isEvent(to.kind)) throw new Error('Connect a wire to an action or condition.');
      check(to);
    }
    visiting.delete(node.id);
    done.add(node.id);
  }
  for (const n of graph.nodes) check(n);
}

export type LogicPins = Record<string, number | string | boolean>;
export interface LogicTrace {
  id: string;
  time: number;
  pins: LogicPins;
  next?: string;
  branch?: boolean;
}
export interface LogicSnapshot {
  paused: boolean;
  time: number;
  score: number;
  speed: number;
  count: number;
  dropped: number;
  pending?: LogicTrace;
  history: LogicTrace[];
  /** Named numbers, once the game has any. */
  numbers?: Record<string, number>;
}

interface Path {
  node: GraphNode;
  remaining: number;
  inspect: (node: GraphNode) => LogicTrace;
  execute: (node: GraphNode) => boolean;
  nodes: Map<string, GraphNode>;
}

/** An opt-in control surface for the graph interpreter. Suspended paths
 * retain their original event order and delta, including physics events. */
export class LogicDebugger {
  readonly breakpoints: Set<string>;
  private readonly queue: Path[] = [];
  private readonly history: LogicTrace[] = [];
  private stopped = false;
  private advancing = false;
  /** Paths that the block being executed has set off, such as On win under Win or lose. */
  private inner?: Path[];
  private count = 0;
  private dropped = 0;

  constructor(breakpoints: string[] = []) { this.breakpoints = new Set(breakpoints); }
  get blocked() { return this.stopped && !this.advancing; }
  reset() {
    this.queue.length = this.history.length = 0;
    if (this.inner) this.inner.length = 0;
    this.count = this.dropped = 0;
    this.stopped = false;
  }
  pause() { this.stopped = true; }
  resume() {
    if (!this.stopped) return;
    this.stopped = false;
    this.drain(true);
  }
  /** Execute exactly one node, or advance a fixed frame to find the next
   * event if the current path ended. Never spin waiting for user input. */
  step(game: Game) {
    if (game.disposed || game.hooks.debugger !== this) return;
    this.pause();
    if (!this.queue.length) {
      this.advancing = true;
      try { game.step(1/60); } finally { this.advancing = false; }
    }
    if (this.queue.length) this.advance();
  }
  snapshot(game: Game): LogicSnapshot {
    const first = this.queue[0];
    return { paused: this.stopped, count: this.count, dropped: this.dropped, time: game.time,
      speed: game.speed, score: game.score, pending: first?.inspect(first.node),
      history: this.history.map(t => ({ ...t, pins: { ...t.pins } })),
      ...(game.numbers?.size ? { numbers: Object.fromEntries(game.numbers) } : {}) };
  }
  /** @internal */
  schedule(path: Path) {
    if (this.queue.length + (this.inner?.length ?? 0) >= 128) { this.dropped++; return; }
    if (this.inner) { this.inner.push(path); return; }
    this.queue.push(path);
    this.drain(false);
  }
  private drain(skip: boolean) {
    while (this.queue.length && !this.stopped) {
      if (!skip && this.breakpoints.has(this.queue[0].node.id)) { this.pause(); break; }
      this.advance();
      skip = false;
    }
  }
  private advance() {
    const path = this.queue[0], node = path.node, inner: Path[] = this.inner = [];
    let pass: boolean;
    try { pass = path.execute(node); } finally { this.inner = undefined; }
    const trace = path.inspect(node);
    if (isCondition(node.kind)) trace.branch = pass;
    trace.next = pass ? node.next : node.otherwise;
    this.history.unshift(trace);
    if (this.history.length > 24) this.history.pop();
    this.count++;
    // A restart inside the block has ended this path with all the others.
    if (this.queue[0] === path) {
      const next = trace.next && path.nodes.get(trace.next);
      if (next && --path.remaining > 0) path.node = next;
      else this.queue.shift();
    }
    // As in play, what a block sets off comes before the rest of its own path.
    this.queue.unshift(...inner);
  }
}

/** Interpret data only. Each event follows one path per entry in document order.
 * Movement is per second on update paths, and a single step on other paths. */
export function createGraphHooks(graph?: GameGraph, debug?: LogicDebugger): GameHooks & {
  clearKeys(): void;
  /** Whether a path held by a Wait can still come to one of these blocks. */
  waitsFor(kinds: GraphKind[]): boolean;
} {
  if (graph === undefined) return {clearKeys(){}, waitsFor: () => false};
  validateGraph(graph);
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const events = graph.nodes.filter(n => isEvent(n.kind));
  const down = new Set<string>();
  /** Places the player is in or has fallen below, the next time of each timer, and paths held by a Wait. */
  const inside = new Set<string>();
  const due = new Map<string, number>();
  const waits: { at: number; node: GraphNode }[] = [];
  const resolve = (game: Game, id: string) => id === '$player' ? game.playerNode?.id : id;

  // A block that waits, restarts or travels ends its path here. A Wait goes on
  // from its output later, so no wire or timer can keep one frame busy.
  function run(game: Game, from: GraphNode, step = 1, resumed = false) {
    function execute(node: GraphNode) {
      const target = 'target' in node ? resolve(game, node.target) : undefined;
      const object = target ? game.objects.get(target) : undefined;
      let pass = true;
      switch (node.kind) {
        case 'held': pass = game.keys.has(node.key.toLowerCase()); break;
        case 'score': pass = game.score >= node.value; break;
        case 'visible': pass = !!object?.visible; break;
        case 'speed': game.speed = node.value; break;
        case 'jump': game.jump(); break;
        case 'motion': {
          if (node.action === 'play') game.playMotion(node.clip,node.fade,node.layer);
          else if (node.action === 'resume') game.playMotion(undefined,0,node.layer);
          else {
            game.pauseMotion(node.layer);
            if (node.action === 'stop') game.seekMotion(0,node.layer);
          }
          break;
        }
        case 'animation': {
          if (!target) break;
          const state = game.animationState(target);
          if (!state) break;
          if (typeof node.clip === 'number') {
            const model = game.project.nodes.find(n => n.id === target)?.model;
            if (model && node.clip < model.clips.length && (!state.playing || state.clip !== node.clip)) {
              game.setAnimation(target, { clip: node.clip, time: 0, playing: true });
            }
          } else if (state.playing !== (node.clip === 'resume')) {
            game.setAnimation(target, { playing: node.clip === 'resume' });
          }
          break;
        }
        case 'visibility':
          if (object) object.visible = node.mode === 'toggle' ? !object.visible : node.mode === 'show';
          break;
        case 'move':
          if (object) object.position[node.axis] += node.value * step;
          break;
        case 'spin':
          if (object) object.rotation[node.axis] += node.value * step * Math.PI / 180;
          break;
        case 'impulse':
          if (object && target) {
            const { axis, value } = node;
            game.physics.impulse(target, [axis === 'x' ? value : 0, axis === 'y' ? value : 0, axis === 'z' ? value : 0]);
          }
          break;
        case 'number': {
          const value = game.numbers.get(node.name) ?? 0;
          const gap = value - node.value, same = Math.abs(gap) < 1e-9;
          pass = node.compare.includes('=') && same || !same && (node.compare[0] === '<' ? gap < 0 : node.compare[0] === '>' && gap > 0);
          break;
        }
        case 'chance': pass = game.random() * 100 < node.percent; break;
        case 'set': game.setNumber(node.name, node.value + (node.mode === 'add' ? game.numbers.get(node.name) ?? 0 : 0)); break;
        case 'message': game.say(node.text); break;
        case 'sound': game.playSound(node.clip, node.volume); break;
        case 'particles':
          if (!target) break;
          if (node.mode === 'burst') game.emit(target);
          else game.setEmitterEnabled(target, node.mode === 'start');
          break;
        case 'end': game.finish(node.result); break;
        case 'wait':
          if (waits.length < maxGraphWaits) waits.push({ at: game.time + node.seconds, node });
          return false;
        case 'restart': game.restartSoon(); return false;
        case 'travel': void game.travel(node.level, Object.fromEntries(game.numbers)); return false;
      }
      return pass;
    }
    if (debug) {
      const first = resumed ? nodes.get(from.next ?? '') : from;
      if (first) debug.schedule({ node: first, nodes, execute, remaining: maxGraphNodes + 1, inspect(node) {
        const pins: LogicPins = {};
        if ('key' in node) {
          pins.Key = node.key === ' ' ? 'Space' : node.key;
          pins.Held = game.keys.has(node.key.toLowerCase());
        }
        if ('value' in node) pins.Value = node.value;
        if (node.kind === 'number' || node.kind === 'set') {
          pins.Number = node.name;
          pins.Now = game.numbers.get(node.name) ?? 0;
        }
        if ('compare' in node) pins.Test = node.compare;
        if ('seconds' in node) pins.Seconds = node.seconds;
        if (node.kind === 'wait') pins.Waiting = waits.length;
        if (node.kind === 'button') pins.Button = node.button;
        if (node.kind === 'chance') pins.Percent = node.percent;
        if (node.kind === 'message') pins.Text = node.text;
        if (node.kind === 'sound') pins.Sound = node.clip;
        if (node.kind === 'particles') pins.Particles = node.mode;
        if (node.kind === 'end') pins.Result = node.result;
        if (node.kind === 'travel') pins.Level = node.level;
        if (node.kind === 'enter') {
          const place = game.objects.get(resolve(game, node.target) ?? '');
          pins.Radius = node.radius;
          pins.Distance = place && game.player ? game.player.position.distanceTo(place.position) : 'Missing';
        }
        if (node.kind === 'fall') {
          pins.Below = node.below;
          pins.Height = game.player?.position.y ?? 'Missing';
        }
        if (node.kind === 'score') pins.Score = game.score;
        if (node.kind === 'speed') pins.Speed = game.speed;
        if (node.kind === 'motion') {
          const state = game.motionState(node.layer);
          pins.Layer = node.layer ? game.project.motionLayers?.find(l => l.id === node.layer)?.name ?? 'Missing' : 'Main';
          pins.Action = node.action === 'play' ? 'Play ' + node.clip : node.action;
          pins.Current = state?.current ?? 'Missing';
          pins.Playing = !!state?.playing;
          pins.Seconds = state?.time ?? 0;
        }
        if (node.kind === 'update') pins.Delta = step;
        if ('target' in node) {
          const id = resolve(game,node.target);
          const object = id && game.objects.get(id);
          pins.Target = object ? object.name : 'Missing';
          if (object) {
            pins.Visible = object.visible;
            if ('axis' in node) {
              pins.Axis = node.axis.toUpperCase();
              if (node.kind === 'spin') pins.Degrees = object.rotation[node.axis] * 180 / Math.PI;
              else if (node.kind === 'move') pins.Position = object.position[node.axis];
              else pins.Impulse = node.value;
            }
            if (node.kind === 'animation') pins.Clip = game.animationState(id!)?.clip ?? 'Missing';
          }
        }
        return { id: node.id, time: game.time, pins };
      } });
      return;
    }
    let id = from.next;
    const started = game.runId;
    // Bound each traversal even if a script mutates the project after validation.
    for (let i = 0; id && i < maxGraphNodes && !game.disposed && game.runId === started; i++) {
      const node = nodes.get(id);
      if (!node) break;
      id = execute(node) ? node.next : node.otherwise;
    }
  }
  /** Notice each time something becomes true, and not again while it stays so. */
  function begins(id: string, now: boolean) {
    if (!now) inside.delete(id);
    else if (!inside.has(id)) {
      inside.add(id);
      return true;
    }
    return false;
  }
  return {
    clearKeys(){down.clear();},
    waitsFor(kinds) {
      const seen = new Set<string>();
      const leads = (id?: string): boolean => {
        const node = id !== undefined && !seen.has(id) && nodes.get(id);
        if (!node) return false;
        seen.add(node.id);
        return kinds.includes(node.kind) || leads(node.next) || leads(node.otherwise);
      };
      return waits.some(wait => leads(wait.node.next));
    },
    start(game) {
      down.clear();
      inside.clear();
      due.clear();
      waits.length = 0;
      for (const node of events) if (node.kind === 'timer') due.set(node.id, game.time + node.seconds);
      for (const node of events) if (node.kind === 'start') run(game, node);
    },
    update(game, delta) {
      const started = game.runId;
      // Steps add up to a hair under a whole second. Do not lose a frame to that.
      const now = game.time + 1e-9;
      if (waits.length) {
        const ready = waits.filter(w => w.at <= now).sort((a, b) => a.at - b.at);
        for (const wait of ready) waits.splice(waits.indexOf(wait), 1);
        for (const wait of ready) {
          run(game, wait.node, 1, true);
          if (game.runId !== started) return;
        }
      }
      for (const node of events) {
        if (game.runId !== started) return;
        if (node.kind === 'timer') {
          for (let at = due.get(node.id); at !== undefined && at <= now; at = due.get(node.id)) {
            if (node.repeat) due.set(node.id, at + node.seconds);
            else due.delete(node.id);
            run(game, node);
            if (game.runId !== started) return;
          }
        }
        if (node.kind === 'enter') {
          // A hidden object can mark a place too.
          const place = game.objects.get(resolve(game, node.target) ?? '');
          if (begins(node.id, !!place && !!game.player && game.player.position.distanceTo(place.position) <= node.radius)) run(game, node);
        }
        if (node.kind === 'fall' && begins(node.id, !!game.player && game.player.position.y < node.below)) run(game, node);
        if (node.kind === 'update') run(game, node, delta);
        if (node.kind === 'key') {
          if (!game.keys.has(node.key.toLowerCase())) down.delete(node.id);
          else if (!down.has(node.id)) {
            down.add(node.id);
            run(game, node);
          }
        }
      }
    },
    collect(game) {
      for (const node of events) if (node.kind === 'collect') run(game, node);
    },
    win(game) {
      for (const node of events) if (node.kind === 'win') run(game, node);
    },
    lose(game) {
      for (const node of events) if (node.kind === 'lose') run(game, node);
    },
    press(game, button) {
      for (const node of events) if (node.kind === 'button' && node.button === button) run(game, node);
    },
    interact(game, used) {
      for (const node of events) if (node.kind === 'interact' && resolve(game, node.target) === used.id) run(game, node);
    },
    contact(game, event) {
      if (event.phase !== 'begin') return;
      for (const node of events) {
        if (node.kind !== 'contact') continue;
        const id = resolve(game, node.target);
        if (id && (event.a === id || event.b === id)) run(game, node);
      }
    },
  };
}
