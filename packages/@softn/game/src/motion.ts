import { Euler, Quaternion, Vector3, type Object3D } from 'three';
import { MotionClocks, clockRate, type MotionRequest, type MotionOneShot, type MotionWindow } from './motionClock';
import { validateSwitch,type InputWindow,type MotionSelector } from './motionSwitch';
export type { MotionInput,MotionSelector } from './motionSwitch';
export type { MotionRequest,MotionOneShot } from './motionClock';
import { samplePose, type PoseKey } from './model';
import type { BlendTree2D } from './blend2d';
import { motionWeights, motionRoute, stateInputs, validateBlendLinks } from './motionTree';
import { allows, layerFrame, validateEvents, validateLayer, type MotionEvent, type MotionLayer, type MotionMarker } from './motionLayer';
export type { MotionLayer,MotionChannel,MotionMask,MotionMarker,MotionEvent } from './motionLayer';
export { canNestMotion, motionInputs, motionWeights, motionRoute, type WeightedClip } from './motionTree';
export * from './blend2d';
import type { GameNode, Vec3 } from './project';

export interface MotionKey {
  time: number;
  position?: Vec3;
  /** Absolute XYZ degrees, like GameNode.rotation. */
  rotation?: Vec3;
  scale?: Vec3;
  visible?: boolean;
  step?: boolean;
}
export interface MotionTrack {
  node: string;
  keys: MotionKey[];
  /** Authored bone keys sampled in parallel with the object track. */
  pose?: PoseKey[];
}
export interface MotionClip {
  name: string;
  duration: number;
  loop?: boolean;
  tracks: MotionTrack[];
  events?: MotionMarker[];
}
export interface MotionState {
  name: string;
  /** The reference clip supplies the state's cycle length. */
  clip: string;
  speed?: number;
  blend?: { parameter: string; points: { at: number; clip: string }[] };
  /** Parameter plane. Choose one of blend and blend2D. */
  blend2D?: BlendTree2D;
  /** Layer the second input over the first, or either side over the center of three. */
  layer?: MotionLayer;
  oneShot?: MotionOneShot;
  /** Named transition inputs with individual playback clocks. */
  selector?: MotionSelector;
  /** Optional nearest point mode for a 1D or 2D blend. */
  discrete?: 'reset'|'carry';
  /** Address this branch independently via seekMotionInput. */
  seekable?:boolean;
  seekTime?:number;
  /** Optional live non-negative speed multiplier parameter. */
  timeScale?:string;
}
export interface MotionTransition {
  from: string;
  to: string;
  parameter?: string;
  op?: '>' | '<' | '>=' | '<=' | '==' | '!=';
  value?: number;
  /** Minimum normalized phase, including 1 for a complete cycle. */
  exitTime?: number;
  fade?: number;
  /** Only follow this edge on explicit travel. */
  manual?: boolean;
  /** Preserve normalized playback phase at entry. */
  sync?: boolean;
  priority?: number;
}
export interface MotionGraph {
  /** Additive reference, sampled at time zero. Defaults to the scene and bind pose. */
  reference?:string;
  /** How this clock contributes to the scene's lower layers. */
  layer?: MotionLayer;
  clips: MotionClip[];
  states?: MotionState[];
  transitions?: MotionTransition[];
  parameters?: Record<string,number>;
  current?: string;
  time?: number;
  speed?: number;
  loop?: boolean;
  playing?: boolean;
  /** Extract object or root-bone translation onto the actor. X=1,Y=2,Z=4. */
  root?: { node: string; bone?: number; axes?: number; local?: boolean };
}

const range = (n: number, min = -1e6, max = 1e6) => Number.isFinite(n) && n >= min && n <= max;
const vector = (v: Vec3) => Array.isArray(v) && v.length === 3 && v.every(n => range(n));
const flag = (v?: boolean) => v === undefined || typeof v === 'boolean';
const name = (s: string) => typeof s === 'string' && s.trim().length > 0 && s.length <= 128;
const invalid = (what: string): never => { throw new Error('Invalid motion ' + what + '.'); };

export function validateMotion(graph: MotionGraph | undefined, nodes: GameNode[]) {
  if (graph === undefined) return;
  if (!graph || !Array.isArray(graph.clips) || !graph.clips.length || graph.clips.length > 128 ||
    !flag(graph.playing) || !flag(graph.loop) || (graph.time !== undefined && !range(graph.time,0,86400)) ||
    (graph.speed !== undefined && !range(graph.speed,0,16))) invalid('settings or clip count');
  const known = new Map(nodes.map(n => [n.id,n]));
  validateLayer(graph.layer,known);
  const names = new Set<string>();
  const bone = (node: GameNode | undefined, i: number) => Number.isInteger(i) && i >= 0 && i < (node?.model?.joints?.length ?? 0);
  const root = graph.root;
  if (root !== undefined && (!root || !known.has(root.node) || !flag(root.local) ||
    (root.bone !== undefined && !bone(known.get(root.node),root.bone)) ||
    (root.axes !== undefined && (!Number.isInteger(root.axes) || !range(root.axes,0,7))))) invalid('root');
  let budget = 65536;
  for (const clip of graph.clips) {
    if (!clip || !name(clip.name) || names.has(clip.name) || !flag(clip.loop) || !range(clip.duration,.00001,86400) ||
      !Array.isArray(clip.tracks) || clip.tracks.length > 128) invalid('clip or duplicate name');
    names.add(clip.name);
    validateEvents(clip);
    if ((budget -= clip.events?.length ?? 0) < 0) invalid('key count (maximum 65,536)');
    const seen = new Set<string>();
    for (const track of clip.tracks) {
      if (!track || !known.has(track.node) || seen.has(track.node) || !Array.isArray(track.keys) ||
        (track.pose !== undefined && !Array.isArray(track.pose))) invalid('track or target');
      seen.add(track.node);
      if ((budget -= track.keys.length + (track.pose?.length ?? 0)) < 0) invalid('key count (maximum 65,536)');
      let previous = -1;
      for (const key of track.keys) {
        if (!key || !range(key.time,0,clip.duration) || key.time <= previous || !flag(key.visible) || !flag(key.step) ||
          [key.position,key.rotation,key.scale].some(v => v !== undefined && !vector(v))) invalid('key or key order');
        previous = key.time;
      }
      for (const key of track.pose ?? []) {
        if (!key || !bone(known.get(track.node),key.bone) || !range(key.time,0,clip.duration) || !vector(key.rotation) ||
          (key.translation !== undefined && !vector(key.translation)) || (key.scale !== undefined && !vector(key.scale))) invalid('bone key');
      }
    }
  }
  const parameters = graph.parameters;
  if (parameters !== undefined && (!parameters || typeof parameters !== 'object' || Array.isArray(parameters) ||
    Object.keys(parameters).length > 64 || Object.entries(parameters).some(([k,v]) => !name(k) || !range(v)))) invalid('parameters');
  const { states = [], transitions = [] } = graph;
  if (!Array.isArray(states) || !Array.isArray(transitions) || states.length > 128 || transitions.length > 256) invalid('state machine');
  const clips = new Set(names);
  if (graph.reference!==undefined && !clips.has(graph.reference)) invalid('additive reference');
  for (const state of states) {
    if (!state || !name(state.name) || names.has(state.name) || !clips.has(state.clip) ||
      (state.speed !== undefined && !range(state.speed,0,16))) invalid('state or duplicate name');
    names.add(state.name);
  }
  for (const state of states) {
    const b = state.blend;
    validateSwitch(state,names);
    validateLayer(state.layer,known);
    const fx=state.oneShot;
    if (state.timeScale!==undefined && !name(state.timeScale)) invalid('time scale parameter');
    if (fx!==undefined && (!fx || b || state.blend2D || !names.has(fx.input) || !clips.has(fx.clip) ||
      !flag(fx.start) || (fx.timeScale!==undefined && !name(fx.timeScale)) ||
      (fx.eventTargets!==undefined && (!Array.isArray(fx.eventTargets) || fx.eventTargets.length>128 ||
        fx.eventTargets.some(path=>typeof path!=='string' || path.length>512))) ||
      [fx.fadeIn,fx.fadeOut,fx.restart].some(t=>t!==undefined && !range(t,0,86400)))) invalid('one-shot');
    if (state.layer && !fx && (!b || !Array.isArray(b.points) || b.points.length>3)) invalid('layer inputs');
    if (b !== undefined && (!b || !name(b.parameter) || !Array.isArray(b.points) || b.points.length < 2 || b.points.length > 32 ||
      b.points.some((p,i) => !p || !names.has(p.clip) || !range(p.at) || (i > 0 && b.points[i-1].at >= p.at)))) invalid('blend thresholds');
    const plane = state.blend2D;
    if (plane !== undefined && (b || !plane || !name(plane.x) || !name(plane.y) || plane.x===plane.y ||
      !Array.isArray(plane.points) || plane.points.length<2 || plane.points.length>32 ||
      plane.points.some((p,i) => !p || !names.has(p.clip) || !range(p.x) || !range(p.y) ||
        plane.points.some((q,j) => j<i && q.x===p.x && q.y===p.y)))) invalid('2D blend points or axes');
  }
  validateBlendLinks(states);
  if (graph.current !== undefined && !names.has(graph.current)) invalid('starting state');
  for (const t of transitions) {
    if (!t || !flag(t.manual) || !flag(t.sync) || (t.priority !== undefined && (!Number.isInteger(t.priority) || !range(t.priority,0,1000000))) ||
      !names.has(t.from) || !names.has(t.to) || t.from === t.to ||
      (t.exitTime !== undefined && !range(t.exitTime,0,1)) || (t.fade !== undefined && !range(t.fade,0,60)) ||
      (t.parameter !== undefined && !name(t.parameter)) || (t.value !== undefined && !range(t.value)) ||
      (t.op !== undefined && !['>','>=','<','<=','==','!='].includes(t.op))) invalid('transition');
  }
}

export function removeMotionNode(graph: MotionGraph | undefined, id: string): MotionGraph | undefined {
  if (!graph) return;
  const clips = graph.clips.map(c => ({ ...c,tracks:c.tracks.filter(t => t.node !== id) }));
  const clean = (layer?:MotionLayer) => layer?.mask ? {...layer,mask:layer.mask.filter(m=>m.node!==id)} : layer;
  return { ...graph,clips,root:graph.root?.node === id ? undefined : graph.root,layer:clean(graph.layer),
    states:graph.states?.map(s=>s.layer ? {...s,layer:clean(s.layer)} : s) };
}

const rad = Math.PI/180;
const quat = (v: Vec3) => new Quaternion().setFromEuler(new Euler(v[0]*rad,v[1]*rad,v[2]*rad));
const degrees = (q: Quaternion): Vec3 => {
  const e = new Euler().setFromQuaternion(q);
  return [e.x/rad,e.y/rad,e.z/rad];
};
const lerp = (a: Vec3,b: Vec3,t: number) => new Vector3(...a).lerp(new Vector3(...b),t).toArray();
type Frame = MotionKey & { pose?: number[][] };
type Frames = Map<string,Frame>;
type Channel = 'position'|'rotation'|'scale'|'visible';
const fields: Channel[] = ['position','rotation','scale','visible'];
const channelCache = new WeakMap<MotionTrack,Map<Channel,MotionKey[]>>();

/** Sparse channels interpolate independently. Step keys hold until the next key. */
export function sampleMotionTrack(track: MotionTrack, time: number): MotionKey {
  let channels = channelCache.get(track);
  if (!channels) {
    channels = new Map(fields.map(k => [k,track.keys.filter(key => key[k] !== undefined)]));
    channelCache.set(track,channels);
  }
  const result: MotionKey = { time };
  for (const [k,keys] of channels) {
    if (!keys.length) continue;
    let lo = 0, hi = keys.length;
    while (lo < hi) {
      const mid = (lo+hi) >> 1;
      if (keys[mid].time <= time) lo = mid+1;
      else hi = mid;
    }
    const a = keys[Math.max(0,lo-1)], b = keys[Math.min(keys.length-1,lo)];
    if (k === 'visible') { result.visible = a.visible; continue; }
    const t = a === b || a.step ? 0 : (time-a.time)/(b.time-a.time);
    result[k] = !t ? [...a[k]!] : k === 'rotation' ?
      degrees(quat(a[k]!).slerp(quat(b[k]!),t)) : lerp(a[k]!,b[k]!,t);
  }
  return result;
}

function blendPose(a: number[][], b: number[][], t: number) {
  const left = new Map(a.map(row => [row[0],row])), right = new Map(b.map(row => [row[0],row]));
  const result: number[][] = [];
  for (const i of new Set([...left.keys(),...right.keys()])) {
    const x = left.get(i), y = right.get(i);
    const q = (v?: number[]) => v ? new Quaternion().fromArray(v,1) : new Quaternion();
    const row = [i,...q(x).slerp(q(y),t).toArray()];
    for (let k=5; k<11; k++) {
      const from = x?.[k] ?? (k < 8 ? 0 : 1), to = y?.[k] ?? (k < 8 ? 0 : 1);
      row.push(from+(to-from)*t);
    }
    result.push(row);
  }
  return result;
}

function mixFrames(left: Frames, right: Frames, alpha: number, nodes: Map<string,GameNode>) {
  const frames: Frames = new Map();
  for (const node of new Set([...left.keys(),...right.keys()])) {
    const a = left.get(node), b = right.get(node), base = nodes.get(node)!;
    const frame: Frame = { time:(a?.time ?? 0)*(1-alpha)+(b?.time ?? 0)*alpha };
    for (const k of fields) {
      if (a?.[k] === undefined && b?.[k] === undefined) continue;
      if (k === 'visible') { frame.visible = (alpha < .5 ? a : b)?.visible ?? !base.hidden; continue; }
      const x = a?.[k] ?? base[k], y = b?.[k] ?? base[k];
      frame[k] = k === 'rotation' ? degrees(quat(x).slerp(quat(y),alpha)) : lerp(x,y,alpha);
    }
    if (a?.pose || b?.pose) frame.pose = blendPose(a?.pose ?? [],b?.pose ?? [],alpha);
    frames.set(node,frame);
  }
  return frames;
}

interface Cursor { current: string; time: number; ended: boolean; clocks?: MotionClocks }
interface Sample { frames: Frames; movement: Vector3 }

/** The stable input order is separate from update order. Paused layers keep
 * contributing without accumulating their deltas on subsequent frames. */
export class MotionStack {
  readonly players:MotionPlayer[]=[];
  readonly frames:Frames=new Map();
}

function matches(t: MotionTransition, value: number) {
  const threshold = t.value ?? 0;
  switch (t.op) {
    case '<': return value < threshold;
    case '<=': return value <= threshold;
    case '>=': return value >= threshold;
    case '==': return value === threshold;
    case '!=': return value !== threshold;
    default: return value > threshold;
  }
}

/** Independent runtime clock per scene. The editable graph is never mutated. */
export class MotionPlayer {
  private nodes: Map<string,GameNode>;
  private parameters: Map<string,number>;
  private cursor: Cursor;
  private route: MotionTransition[] = [];
  private fade?: { source: Cursor; elapsed: number; duration: number };
  private playing: boolean;
  private last = 0;
  private frames: Frames = new Map();
  private layerWeight:number;
  private atStart = false;
  private readonly layered:boolean;
  private readonly reference:Frames=new Map();
  private readonly rootTracks=new WeakMap<PoseKey[],PoseKey[]>();
  readonly events:MotionEvent[]=[];
  private rootOrigin?: Vector3;
  private localPose = new Vector3();

  constructor(readonly graph: MotionGraph, nodes: GameNode[], private objects: Map<string,Object3D>,
              private stack = new MotionStack(), private layerId = '') {
    stack.players.push(this);
    this.layerWeight=graph.layer?.weight ?? 1;
    this.layered=!!graph.states?.some(s=>s.layer || s.oneShot || s.timeScale || s.selector || s.discrete || s.seekable);
    const neutral=graph.clips.find(c=>c.name===graph.reference);
    for (const t of neutral?.tracks ?? []) this.reference.set(t.node,{
      ...sampleMotionTrack(t,0),pose:t.pose && samplePose(t.pose,0)
    });
    this.nodes = new Map(nodes.map(n => [n.id,n]));
    this.parameters = new Map(Object.entries(graph.parameters ?? {}));
    this.cursor = { current:graph.current ?? graph.clips[0].name, time:0,ended:false };
    this.playing = graph.playing !== false;
    if (graph.root) this.rootOrigin = new Vector3(...this.nodes.get(graph.root.node)!.position);
    this.seek(graph.time ?? 0);
    this.atStart=!graph.time;
  }

  private state(c = this.cursor) { return this.graph.states?.find(s => s.name === c.current); }
  private clip(c = this.cursor) {
    const name = this.state(c)?.clip ?? c.current;
    return this.graph.clips.find(clip => clip.name === name)!;
  }
  private runtimeSpeed?: number;
  setSpeed(value: number) {
    if (!range(value,0,16)) return false;
    this.runtimeSpeed = value;
    return true;
  }
  private speed(c = this.cursor) {
    const state=this.state(c);
    return (this.runtimeSpeed ?? this.graph.speed ?? 1)*(state?.speed ?? 1)*clockRate(state?.timeScale,this.parameters);
  }

  request(name:string,action:MotionRequest='fire') {
    const state=this.graph.states?.find(s=>s.name===name);
    if (!state?.oneShot) return false;
    if (action==='fire' && this.cursor.ended) this.playing=true;
    const clocks=this.cursor.clocks ??= new MotionClocks();
    return clocks.request(state,action);
  }

  select(name:string,input:string) {
    const state=this.graph.states?.find(s=>s.name===name);
    if (!state?.selector) return false;
    const clocks=this.cursor.clocks ??= new MotionClocks();
    return clocks.input(state,this.graph,this.parameters).request(input);
  }

  seekInput(name:string,seconds:number) {
    const state=this.graph.states?.find(s=>s.name===name);
    if ((!state?.seekable && !state?.selector && !state?.discrete) || !range(seconds,0,86400)) return false;
    const clocks=this.cursor.clocks ??= new MotionClocks();
    clocks.seek(name,seconds);
    if (!this.fade) this.apply(this.sample(this.cursor,this.cursor.time,0));
    return true;
  }

  status() {
    return { current:this.cursor.current, time:this.cursor.time, playing:this.playing, ended:this.cursor.ended, speed:this.speed(),
      duration:this.clip().duration, parameters:Object.fromEntries(this.parameters), weights:this.sources(this.cursor),
      weight:this.layerWeight,mode:this.graph.layer?.mode ?? 'override',
      shots:this.cursor.clocks?.status(this.graph) ?? {},
      inputs:this.cursor.clocks?.inputStatus() ?? {},
      times:this.cursor.clocks?.times() ?? {},
      transition:this.fade && { from:this.fade.source.current,weight:this.fade.elapsed/this.fade.duration } };
  }

  setWeight(value:number) {
    if (!range(value,0,1)) return false;
    this.layerWeight=value;
    this.apply({frames:this.frames,movement:new Vector3()});
    return true;
  }

  parameter(name: string, value: number) {
    if (!Number.isFinite(value) || typeof name !== 'string' || !name.trim() || name.length > 128 ||
        (!this.parameters.has(name) && this.parameters.size >= 64)) return false;
    this.parameters.set(name,value);
    return true;
  }

  travel(name:string) {
    if (this.cursor.current === name) {
      this.route = [];
      return this.play();
    }
    const route = motionRoute(this.graph,this.cursor.current,name);
    if (!route.length) return this.play(name);
    this.route = route;
    this.playing = true;
    this.takeRoute(this.cursor.time / this.clip().duration);
    return true;
  }

  private takeRoute(progress:number) {
    const next = this.route[0];
    if (!next || progress < (next.exitTime ?? 0)) return false;
    const rest = this.route.slice(1);
    this.transition(next);
    this.route = rest;
    return true;
  }

  private transition(rule:MotionTransition) {
    const phase = this.cursor.time / this.clip().duration;
    if (this.play(rule.to,rule.fade ?? .2) && rule.sync) {
      this.cursor.time = this.clip().duration * phase;
      this.atStart=phase===0;
      if (!this.fade) this.apply(this.sample(this.cursor,this.cursor.time,0));
    }
  }

  play(name?: string, fade = 0) {
    if (name === undefined) {
      if (this.cursor.ended) { this.seek(0); this.atStart=true; }
      this.playing = true;
      return true;
    }
    if (!range(fade,0,60) || !this.graph.clips.some(c => c.name === name) &&
      !this.graph.states?.some(s => s.name === name)) return false;
    this.route = [];
    this.fade = fade > 0 ? { source:this.cursor,elapsed:0,duration:fade } : undefined;
    this.cursor = { current:name,time:0,ended:false };
    this.atStart = true;
    this.playing = true;
    if (!this.fade) this.apply(this.sample(this.cursor,0,0));
    return true;
  }

  pause() { this.playing = false; }

  seek(time: number) {
    if (!Number.isFinite(time)) return false;
    this.cursor.time = Math.max(0,Math.min(this.clip().duration,time));
    this.cursor.clocks=undefined;
    this.atStart = false;
    this.cursor.ended = false;
    this.fade = undefined;
    this.localPose.set(0,0,0);
    if (this.rootOrigin) this.objects.get(this.graph.root!.node)!.position.copy(this.rootOrigin);
    this.apply(this.sample(this.cursor,0,0));
    return true;
  }

  get active() { return this.playing; }
  tracked(id: string) { return this.frames.has(id) || this.graph.root?.node === id; }
  skin(id: string, lower?:number[][]) {
    const f = this.stack.frames.get(id);
    if (!f?.pose) return;
    if (!lower?.length) return {pose:f.pose,time:f.time};
    // A rig can also have an ordinary glTF clip or local authored animation.
    // Keep that pose under the stack, including bones untouched by any layer.
    let result:Frame|undefined={time:f.time,pose:lower};
    for (const p of this.stack.players) {
      const src=p.frames.get(id);
      if (src?.pose) result=layerFrame(result,src,this.nodes.get(id)!,p.graph.layer,p.layerWeight,p.reference.get(id));
    }
    return {pose:result?.pose ?? lower,time:f.time};
  }

  private sources(c: Cursor) { return motionWeights(this.graph,c.current,this.parameters,c.clocks?.selections()); }

  private sample(c: Cursor, before: number, cycles: number, dt=0): Sample {
    const duration = this.clip(c).duration;
    const main:MotionWindow={duration,before,cycles,time:c.time,dt,atStart:this.atStart};
    const sample = (clip: MotionClip,window=main): Sample => {
      const time = window.time/window.duration*clip.duration;
      const frames: Frames = new Map(), movement = new Vector3();
      for (const t of clip.tracks) {
        const frame: Frame = sampleMotionTrack(t,time);
        if (t.pose) frame.pose = samplePose(t.pose,time);
        frames.set(t.node,frame);
        const root = this.graph.root;
        if (!root || t.node !== root.node) continue;
        const translation = (moment: number): Vec3 => {
          if (root.bone === undefined) return sampleMotionTrack(t,moment).position ?? [0,0,0];
          // Root motion must stay frame-accurate even on distant actors.
          // Interpolate just its translation rather than rebuilding the
          // complete skeleton for the prior frame and both loop endpoints.
          if(!t.pose)return [0,0,0];
          let track=this.rootTracks.get(t.pose);
          if(!track) {
            track=t.pose.filter(k=>k.bone===root.bone).sort((a,b)=>a.time-b.time);
            this.rootTracks.set(t.pose,track);
          }
          if(!track.length)return [0,0,0];
          let lo=0,hi=track.length;
          while(lo<hi) {
            const m=(lo+hi)>>1;
            if(track[m].time<=moment)lo=m+1;
            else hi=m;
          }
          const a=track[Math.max(0,lo-1)],b=track[Math.min(lo,track.length-1)];
          const ratio=b.time===a.time ? 0 : (moment-a.time)/(b.time-a.time);
          const out:Vec3=[0,0,0];
          for(let axis=0;axis<3;axis++) {
            const value=a.translation?.[axis] ?? 0;
            out[axis]=value+((b.translation?.[axis] ?? 0)-value)*ratio;
          }
          return out;
        };
        const start = translation(0), end = window.cycles ? translation(clip.duration) : start;
        const from = translation(window.before/window.duration*clip.duration), to = translation(time);
        const bone = frame.pose?.find(row => row[0] === root.bone);
        for (let j=0; j<3; j++) if ((root.axes ?? 7) & (1<<j)) {
          movement.setComponent(j,to[j]-from[j]+window.cycles*(end[j]-start[j]));
          if (bone?.length === 11) bone[5+j] = start[j];
        }
      }
      return { frames,movement };
    };
    if (this.layered) return this.sampleLayers(c,main,sample);
    const active=this.sources(c);
    if (dt && c===this.cursor && this.layerWeight>0) {
      this.collectEvents(new Map([[main,new Map(active.map(s=>[s.clip,s.weight]))]]));
    }
    const samples = active.map(({clip,weight}) => ({
      ...sample(this.graph.clips.find(item=>item.name===clip)!), weight
    }));
    const movement = samples[0].movement;
    let {frames,weight} = samples[0];
    for (let i=1;i<samples.length;i++) {
      const next = samples[i];
      weight += next.weight;
      const alpha = next.weight/weight;
      frames = mixFrames(frames,next.frames,alpha,this.nodes);
      movement.lerp(next.movement,alpha);
    }
    // A three-way visibility vote must consider all three sources together.
    if (samples.length>2) for (const [id,frame] of frames) if (frame.visible!==undefined) {
      const shown = !this.nodes.get(id)!.hidden;
      frame.visible = samples.reduce((sum,s) => sum+((s.frames.get(id)?.visible ?? shown) ? s.weight : 0),0)>=.5;
    }
    return { frames,movement };
  }

  /** A masked or additive mix cannot be reduced to one global weight per
   * clip. Compose its subtree once, before its parent mixes the result. */
  private sampleLayers(c:Cursor,main:MotionWindow,sample:(clip:MotionClip,window:MotionWindow)=>Sample) {
    type Sources=Map<MotionWindow,Map<string,number>>;
    const cache = new Map<string,Sample & {sources:Sources}>();
    const clocks=c.clocks ??= new MotionClocks();
    const find=(name:string)=>this.graph.clips.find(candidate=>candidate.name===name)!;
    function merge(into:Sources,from:Sources,gain:number) {
      if (!gain) return;
      for (const [win,entries] of from) {
        if (!into.has(win)) into.set(win,new Map());
        const clips=into.get(win)!;
        for (const [name,weight] of entries) clips.set(name,(clips.get(name) ?? 0)+gain*weight);
      }
    }
    const visit=(key:string,window:MotionWindow):Sample & {sources:Sources}=>{
      const saved=cache.get(key);
      if (saved) return saved;
      const state=this.graph.states?.find(s=>s.name===key);
      if (!state) return {...sample(find(key),window),sources:new Map([[window,new Map([[key,1]])]])};
      const selection=state.selector || state.discrete;
      const seek=clocks.takeSeek(key);
      if (state.timeScale && key!==c.current || state.seekable && !selection) {
        const clip=find(state.clip);
        const rate=key===c.current ? 1 : (state.speed ?? 1)*clockRate(state.timeScale,this.parameters);
        window=clocks.scale(state,clip,window,rate,clip.loop ?? this.graph.loop ?? true,selection ? undefined : seek);
      }
      const sources:Sources=new Map();
      const inputs:InputWindow[]=selection ?
        clocks.input(state,this.graph,this.parameters).sample(window,this.parameters,seek) : stateInputs(state,this.parameters);
      const base=visit(inputs[0].clip,inputs[0].window ?? window);
      const result={frames:base.frames,movement:base.movement.clone(),sources};
      const overlay=(next:Sample,alpha:number)=>{
        if (!alpha) return;
        const frames=new Map(result.frames);
        for (const [id,frame] of next.frames) {
          const value=layerFrame(frames.get(id),frame,this.nodes.get(id)!,state.layer,alpha,this.reference.get(id));
          if (value) frames.set(id,value);
        }
        result.frames=frames;
        const root=this.graph.root;
        if (root && allows(state.layer,root.node,root.bone ?? 'position') && next.frames.has(root.node)) {
          if (state.layer?.mode==='additive') result.movement.addScaledVector(next.movement,alpha);
          else result.movement.lerp(next.movement,alpha);
        }
      };
      if (state.oneShot) {
        const fx=state.oneShot, clip=find(fx.clip);
        const action=clocks.shot(state,clip,window.dt,clockRate(fx.timeScale,this.parameters));
        const gain=state.layer?.weight ?? 1;
        const alpha=(action?.weight ?? 0)*gain;
        merge(sources,base.sources,state.layer?.mask || state.layer?.mode==='additive' ? 1 : 1-alpha);
        if (action && gain) {
          overlay(sample(clip,action.window),alpha);
          sources.set(action.window,new Map([[clip.name,action.eventWeight*gain]]));
        }
      } else {
        let weight=inputs[0].weight;
        merge(sources,base.sources,weight);
        for (const src of inputs.slice(1)) {
          if (!src.weight) continue;
          const next=visit(src.clip,src.window ?? window);
          merge(sources,next.sources,src.weight);
          if (state.layer) {
            overlay(next,src.weight);
          } else {
            weight+=src.weight;
            result.frames=mixFrames(result.frames,next.frames,src.weight/weight,this.nodes);
            result.movement.lerp(next.movement,src.weight/weight);
          }
        }
      }
      cache.set(key,result);
      return result;
    };
    const result=visit(c.current,main);
    if (main.dt && c===this.cursor && this.layerWeight>0) this.collectEvents(result.sources);
    return result;
  }

  private apply({ frames,movement }: Sample) {
    const root = this.graph.root;
    const changed=new Set([...this.frames.keys(),...frames.keys()]);
    this.frames=frames;
    for (const id of changed) {
      const obj = this.objects.get(id)!, node = this.nodes.get(id)!;
      const prev=this.stack.frames.get(id);
      let f:Frame|undefined;
      for (const p of this.stack.players) f=layerFrame(f,p.frames.get(id),node,p.graph.layer,p.layerWeight,p.reference.get(id));
      if (f) this.stack.frames.set(id,f);
      else this.stack.frames.delete(id);
      const owner=this.stack.players.find(p=>p.graph.root?.node===id && p.layerWeight>0 &&
        allows(p.graph.layer,id,p.graph.root.bone ?? 'position'));
      const actor=owner?.graph.root;
      if (prev?.rotation || f?.rotation) obj.quaternion.copy(quat(f?.rotation ?? node.rotation));
      if (actor && actor.local && actor.bone === undefined) {
        // Remove only the previous in-place pose. A single local stride axis
        // can move the actor across all three world axes after steering.
        const pose=owner!.localPose;
        obj.position.sub(pose);
        pose.set(0,0,0);
        if (f?.position) for (let j=0;j<3;j++) {
          if (!((actor.axes ?? 7)&(1<<j))) pose.setComponent(j,f.position[j]);
        }
        obj.position.add(pose.applyQuaternion(obj.quaternion));
      } else if (prev?.position || f?.position) {
        const p = f?.position ?? node.position;
        for (let j=0;j<3;j++) if (!actor || !((actor.axes ?? 7)&(1<<j))) obj.position.setComponent(j,p[j]);
      }
      if (prev?.scale || f?.scale) obj.scale.fromArray(f?.scale ?? node.scale);
      if (prev?.visible !== undefined || f?.visible !== undefined) obj.visible = f?.visible ?? !node.hidden;
    }
    if (root && allows(this.graph.layer,root.node,root.bone ?? 'position')) {
      movement.multiplyScalar(this.layerWeight);
      const actor = this.objects.get(root.node)!;
      if (root.bone !== undefined) movement.multiply(actor.scale);
      if (root.local ?? root.bone !== undefined) movement.applyQuaternion(actor.quaternion);
      actor.position.add(movement);
    }
  }

  private next(c: Cursor,dt: number) {
    const before = c.time, clip = this.clip(c);
    const time = before+dt*this.speed(c);
    const loop = clip.loop ?? this.graph.loop ?? true;
    const cycles = loop ? Math.floor(time/clip.duration) : 0;
    c.time = loop ? time%clip.duration : Math.min(time,clip.duration);
    c.ended = !loop && time >= clip.duration;
    const sampled=this.sample(c,before,cycles,time-before);
    if (c===this.cursor && time>before) this.atStart=false;
    return { ...sampled,progress:cycles ? 1 : c.time/clip.duration };
  }

  /** Dispatch only on forward crossings. A seek is silent. At a loop seam
   * the end marker precedes the next cycle's zero marker. Limit burst size
   * even when a very short clip wraps millions of times in one step. */
  private collectEvents(sources:Map<MotionWindow,Map<string,number>>) {
    if (!this.graph.clips.some(c=>c.events?.length)) return;
    const pending:{at:number;event:MotionEvent}[]=[];
    for (const [{before,time,cycles,duration,dt,atStart,eventTargets},clips] of sources) {
      if (!dt || !cycles && before>=time) continue;
      const targets=eventTargets && new Set(eventTargets);
      for (const [name,weight] of clips) {
        const clip=this.graph.clips.find(candidate=>candidate.name===name)!;
        if (!clip.events?.length) continue;
        const events=targets ? clip.events.filter(m=>m.target===undefined || targets.has(m.target)) : clip.events;
        if (!events.length) continue;
        let count=0;
        for (let i=0;i<=Math.min(64,cycles) && count<64;i++) for (const marker of events) {
          const t=marker.time/clip.duration*duration;
          if (!i && t<=before && !(atStart && t===0) || i===cycles && t>time) continue;
          pending.push({at:(i*duration+t-before)/dt,event:{...marker,args:marker.args?.slice(),weight:weight*this.layerWeight,
            layer:this.layerId,clip:clip.name}});
          if (++count>=64) break;
        }
        if (pending.length>128) {
          pending.sort((a,b)=>a.at-b.at);
          pending.length=64;
        }
      }
    }
    pending.sort((a,b)=>a.at-b.at);
    for (const item of pending.slice(0,64)) this.events.push(item.event);
  }

  update(seconds: number) {
    this.events.length=0;
    const dt = Math.max(0,seconds-this.last);
    this.last = seconds;
    if (!dt || !this.playing) return;
    const current = this.next(this.cursor,dt);
    if (this.fade) {
      const source = this.next(this.fade.source,dt);
      const weight = Math.min(1,(this.fade.elapsed += dt)/this.fade.duration);
      current.frames = mixFrames(source.frames,current.frames,weight,this.nodes);
      current.movement = source.movement.lerp(current.movement,weight);
      if (weight >= 1) this.fade = undefined;
    }
    this.apply(current);
    if (!this.fade) {
      if (this.route.length) {
        this.takeRoute(current.progress);
        return;
      }
      let rule:MotionTransition|undefined;
      for (const t of this.graph.transitions ?? []) {
        if (!t.manual && t.from === this.cursor.current &&
            current.progress >= (t.exitTime ?? (t.parameter ? 0 : 1)) &&
            (!t.parameter || matches(t,this.parameters.get(t.parameter) ?? 0)) &&
            (!rule || (t.priority ?? 1) < (rule.priority ?? 1))) rule = t;
      }
      if (rule) this.transition(rule);
      else if (this.cursor.ended && !this.cursor.clocks?.active && !this.state()?.selector &&
        !this.state()?.discrete && !this.state()?.seekable) this.playing = false;
    }
  }
}
