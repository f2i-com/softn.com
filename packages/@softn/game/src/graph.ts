import type { Game, GameHooks } from './game';

export const graphEvents = ['start', 'update', 'key', 'collect', 'contact', 'win'] as const;
export const graphConditions = ['held', 'score', 'visible'] as const;
export const graphActions = ['speed', 'jump', 'move', 'spin', 'impulse', 'visibility', 'animation', 'motion'] as const;
export type GraphKind = (typeof graphEvents | typeof graphConditions | typeof graphActions)[number];
export const maxGraphNodes = 64;

/** Edges are stored at the output. Conditions follow next on true, otherwise on false. */
export type GraphNode = {
  id: string;
  x: number;
  y: number;
  next?: string;
  otherwise?: string;
} & (
  | { kind: 'start' | 'update' | 'collect' | 'win' | 'jump' }
  | { kind: 'key' | 'held'; key: string }
  | { kind: 'score' | 'speed'; value: number }
  | { kind: 'contact' | 'visible'; target: string }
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
    case 'start': case 'update': case 'collect': case 'win': case 'jump': return fields();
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
    case 'contact': case 'visible': return fields('target') && validTarget(node.target);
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
    if (visiting.has(node.id)) throw new Error('That wire would create a loop. Use Every frame for repeated actions.');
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
  private count = 0;
  private dropped = 0;

  constructor(breakpoints: string[] = []) { this.breakpoints = new Set(breakpoints); }
  get blocked() { return this.stopped && !this.advancing; }
  reset() {
    this.queue.length = this.history.length = 0;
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
      history: this.history.map(t => ({ ...t, pins: { ...t.pins } })) };
  }
  /** @internal */
  schedule(path: Path) {
    if (this.queue.length >= 128) { this.dropped++; return; }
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
    const path = this.queue[0], node = path.node;
    const pass = path.execute(node);
    const trace = path.inspect(node);
    if (isCondition(node.kind)) trace.branch = pass;
    trace.next = pass ? node.next : node.otherwise;
    this.history.unshift(trace);
    if (this.history.length > 24) this.history.pop();
    this.count++;
    const next = trace.next && path.nodes.get(trace.next);
    if (next && --path.remaining > 0) path.node = next;
    else this.queue.shift();
  }
}

/** Interpret data only. Each event follows one path per entry in document order.
 * Movement is per second on update paths, and a single step on other paths. */
export function createGraphHooks(graph?: GameGraph, debug?: LogicDebugger): GameHooks & {clearKeys():void} {
  if (graph === undefined) return {clearKeys(){}};
  validateGraph(graph);
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const events = graph.nodes.filter(n => isEvent(n.kind));
  const down = new Set<string>();
  const resolve = (game: Game, id: string) => id === '$player' ? game.playerNode?.id : id;

  function run(game: Game, from: GraphNode, step = 1) {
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
      }
      return pass;
    }
    if (debug) {
      debug.schedule({ node: from, nodes, execute, remaining: maxGraphNodes + 1, inspect(node) {
        const pins: LogicPins = {};
        if ('key' in node) {
          pins.Key = node.key === ' ' ? 'Space' : node.key;
          pins.Held = game.keys.has(node.key.toLowerCase());
        }
        if ('value' in node) pins.Value = node.value;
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
    // Bound each traversal even if a script mutates the project after validation.
    for (let i = 0; id && i < maxGraphNodes && !game.disposed; i++) {
      const node = nodes.get(id);
      if (!node) break;
      id = execute(node) ? node.next : node.otherwise;
    }
  }
  return {
    clearKeys(){down.clear();},
    start(game) {
      down.clear();
      for (const node of events) if (node.kind === 'start') run(game, node);
    },
    update(game, delta) {
      for (const node of events) {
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
