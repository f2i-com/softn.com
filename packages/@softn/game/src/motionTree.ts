import { blendWeights2D } from './blend2d';
import {defaultInput,selectionInputs} from './motionSwitch';
import type { MotionGraph, MotionState, MotionTransition } from './motion';

export interface WeightedClip { clip:string; weight:number }

function inputs(state: MotionState) {
  if (state.selector) return state.selector.inputs.map(p=>p.clip);
  if (state.oneShot) return [state.oneShot.input,state.oneShot.clip];
  return (state.blend?.points ?? state.blend2D?.points ?? []).map(point => point.clip);
}

/** A blend input may use any clip or another state. Cycle clips stay
 * concrete so nested states all share the outer state's normalized phase. */
export function validateBlendLinks(states: MotionState[]) {
  const byName = new Map(states.map(s => [s.name,s]));
  const visiting = new Set<string>(), done = new Map<string,number>();
  function depth(name:string):number {
    const state = byName.get(name);
    if (!state) return 0;
    if (visiting.has(name)) throw new Error('Circular motion blend at ' + name + '.');
    if (done.has(name)) return done.get(name)!;
    visiting.add(name);
    const d = 1 + Math.max(0,...inputs(state).map(depth));
    if (d > 32) throw new Error('Motion blend exceeds 32 nested states.');
    visiting.delete(name);
    done.set(name,d);
    return d;
  }
  states.forEach(state => depth(state.name));
}

function heights(edges:Map<string,string[]>) {
  const memo = new Map<string,number>();
  function depth(state:string):number {
    if (!edges.has(state)) return 0;
    if (memo.has(state)) return memo.get(state)!;
    memo.set(state,Infinity);
    const result = 1 + Math.max(0,...edges.get(state)!.map(depth));
    memo.set(state,result);
    return result;
  }
  return depth;
}

function consumersOf(graph:MotionGraph) {
  const consumers = new Map<string,string[]>();
  for (const s of graph.states ?? []) consumers.set(s.name,[]);
  for (const s of graph.states ?? []) for (const name of inputs(s)) consumers.get(name)?.push(s.name);
  return consumers;
}

export function canNestMotion(graph:MotionGraph, target:string) {
  return (graph.states?.length ?? 0) < 128 && heights(consumersOf(graph))(target) < 32;
}

/** Exclude states that would introduce a cycle or exceed the depth limit,
 * including consumers above the edited state and children below each input. */
export function motionInputs(graph:MotionGraph, target:string) {
  const blocked = new Set([target]);
  const consumers = consumersOf(graph);
  const above = heights(consumers)(target);
  const below = heights(new Map((graph.states ?? []).map(s => [s.name,inputs(s)])));
  for (const id of blocked) for (const parent of consumers.get(id) ?? []) blocked.add(parent);
  return [...graph.clips,...(graph.states ?? [])].map(s => s.name)
    .filter(name => !blocked.has(name) && above + below(name) <= 32);
}

export function stateInputs(s:MotionState, params:ReadonlyMap<string,number>): WeightedClip[] {
  if (s.selector || s.discrete) return [{clip:selectionInputs(s)[defaultInput(s,params)].clip,weight:1}];
  if (s.oneShot) return [{clip:s.oneShot.input,weight:1}];
  const tree = s.blend, plane = s.blend2D;
  if (plane) {
    const w = blendWeights2D(plane.points,params.get(plane.x) ?? 0,params.get(plane.y) ?? 0);
    return plane.points.flatMap((p,i) => w[i] > 0 ? [{clip:p.clip,weight:w[i]}] : []);
  }
  if (!tree) return [{clip:s.clip,weight:1}];
  const value = params.get(tree.parameter) ?? 0;
  const points = tree.points;
  if (s.layer) {
    const center = points.length===3 ? 1 : 0;
    const a = points[center], b = points[center && value<a.at ? 0 : center+1];
    const w = Math.max(0,Math.min(1,(value-a.at)/(b.at-a.at))) * (s.layer.weight ?? 1);
    return [{clip:a.clip, weight:s.layer.mode==='additive' || s.layer.mask ? 1 : 1-w},{clip:b.clip,weight:w}];
  }
  const upper = points.findIndex(p => p.at >= value);
  if (upper < 1) return [{clip:points[upper < 0 ? points.length-1 : 0].clip,weight:1}];
  const a = points[upper-1], b = points[upper];
  if (value===b.at || a.clip===b.clip) return [{clip:b.clip,weight:1}];
  const weight = (value-a.at)/(b.at-a.at);
  return [{clip:a.clip,weight:1-weight},{clip:b.clip,weight}];
}

/** Accumulate each link once, including shared subtrees. Duplicate clip
 * leaves contribute to one sample and one root-motion displacement. */
export function motionWeights(graph:MotionGraph, current:string, params:ReadonlyMap<string,number>,
                              selections?:ReadonlyMap<string,WeightedClip[]>):WeightedClip[] {
  if (!graph.states?.length) return [{ clip:current,weight:1 }];
  const states = new Map(graph.states.map(s => [s.name,s]));
  const memo = new Map<string,WeightedClip[]>(), visiting = new Set<string>();
  function visit(name:string):WeightedClip[] {
    const s = states.get(name);
    if (!s) return [{clip:name,weight:1}];
    if (memo.has(name)) return memo.get(name)!;
    if (visiting.has(name) || visiting.size >= 32) throw new Error('Circular or excessive motion blend.');
    visiting.add(name);
    const totals = new Map<string,number>();
    for (const input of selections?.get(name) ?? stateInputs(s,params)) {
      if (input.weight <= 0) continue;
      for (const item of visit(input.clip)) {
        const w = input.weight * item.weight;
        if (w > 0) totals.set(item.clip,(totals.get(item.clip) ?? 0) + w);
      }
    }
    const result = Array.from(totals,([clip,weight]) => ({clip,weight}));
    memo.set(name,result);
    visiting.delete(name);
    return result;
  }
  return visit(current);
}

/** Lowest total transition priority wins, then fewer edges. A missing
 * route allows travel to fall back to a direct play, as in AnimationTree. */
export function motionRoute(graph:MotionGraph, from:string, to:string) {
  if (from === to) return [];
  const links = graph.transitions ?? [];
  const paths = new Map<string,{ cost:number; steps:MotionTransition[] }>([[from,{ cost:0,steps:[] }]]);
  const done = new Set<string>();
  for (;;) {
    let best:string|undefined;
    for (const [name,v] of paths) {
      if (!done.has(name) && (!best || v.cost < paths.get(best)!.cost)) best = name;
    }
    if (!best) return [];
    const path = paths.get(best)!;
    if (best === to) return path.steps;
    done.add(best);
    for (const edge of links) {
      if (edge.from !== best || done.has(edge.to)) continue;
      const cost = path.cost + (edge.priority ?? 1)*257 + 1;
      if (cost < (paths.get(edge.to)?.cost ?? Infinity)) paths.set(edge.to,{ cost,steps:[...path.steps,edge] });
    }
  }
}
