import type { MotionClip, MotionGraph, MotionState } from './motion';
import type { MotionWindow } from './motionClock';
import type { WeightedClip } from './motionTree';

export interface MotionInput {
  name:string;
  /** Clip or state name. */
  clip:string;
  reset?:boolean;
  autoAdvance?:boolean;
  breakLoop?:boolean;
}

export interface MotionSelector {
  inputs:MotionInput[];
  initial?:string;
  fade?:number;
  allowSelf?:boolean;
  sync?:boolean;
}
export interface InputWindow extends WeightedClip { window?:MotionWindow }

export function validateSwitch(state:MotionState,names:Set<string>) {
  const s=state.selector;
  const flag=(v:unknown)=>v===undefined || typeof v==='boolean';
  if (!flag(state.seekable) || (state.seekTime!==undefined && (!state.seekable ||
      !Number.isFinite(state.seekTime) || state.seekTime<0 || state.seekTime>86400))) {
    throw new Error('Invalid motion seek settings.');
  }
  if (state.discrete!==undefined && ((!state.blend && !state.blend2D) || state.layer ||
    !['reset','carry'].includes(state.discrete))) throw new Error('Invalid discrete blend mode.');
  if (s===undefined) return;
  if (!s || state.blend || state.blend2D || state.oneShot || state.layer ||
      !Array.isArray(s.inputs) || !s.inputs.length || s.inputs.length>32 ||
      !flag(s.allowSelf) || !flag(s.sync) ||
      (s.fade!==undefined && (!Number.isFinite(s.fade) || s.fade<0 || s.fade>60)) ||
      s.inputs.some(i=>!i || typeof i.name!=='string' || !i.name.trim() || i.name.length>128 ||
        !names.has(i.clip) || !flag(i.autoAdvance) || !flag(i.reset) || !flag(i.breakLoop)) ||
      new Set(s.inputs.map(i=>i.name)).size!==s.inputs.length ||
      (s.initial!==undefined && !s.inputs.some(i=>i.name===s.initial))) throw new Error('Invalid motion input selector.');
}

/** Pick the first authored point in case of a tie. */
export function discretePoint(state:MotionState,params:ReadonlyMap<string,number>) {
  const line=state.blend,plane=state.blend2D;
  const x=params.get(line?.parameter ?? plane!.x) ?? 0;
  const y=plane ? params.get(plane.y) ?? 0 : 0;
  let index=0,best=Infinity;
  const points=line?.points ?? plane!.points;
  points.forEach((p,i)=>{
    const distance='at' in p ? Math.abs(p.at-x) : Math.hypot(p.x-x,p.y-y);
    if (distance<best) {index=i;best=distance;}
  });
  return index;
}

export function defaultInput(state:MotionState,params:ReadonlyMap<string,number>) {
  const s=state.selector;
  if (s) return Math.max(0,s.inputs.findIndex(i=>i.name===s.initial));
  return discretePoint(state,params);
}

export function selectionInputs(state:MotionState):MotionInput[] {
  return state.selector?.inputs ?? (state.blend?.points ?? state.blend2D!.points).map(p=>({name:p.clip,clip:p.clip}));
}

interface Branch {
  source:MotionInput;
  clip:MotionClip;
  time:number;
  loop:boolean;
  started:boolean;
  weight:number;
}

/** A transition keeps independent branch clocks. When interrupted, fade from
 * the actual current weights to avoid popping to the previous destination. */
export class MotionSwitch {
  private branches:Branch[];
  private current:number;
  private pending?:number;
  private fade?:{from:number[];time:number;duration:number};
  private first=true;

  constructor(private state:MotionState,graph:MotionGraph,params:ReadonlyMap<string,number>) {
    this.current=defaultInput(state,params);
    this.branches=selectionInputs(state).map((source,i)=>{
      const child=graph.states?.find(s=>s.name===source.clip);
      const clip=graph.clips.find(c=>c.name===(child?.clip ?? source.clip))!;
      return {source,clip,time:0,loop:clip.loop ?? graph.loop ?? true,started:false,weight:Number(i===this.current)};
    });
  }

  request(name:string) {
    const index=this.branches.findIndex(b=>b.source.name===name);
    if (!this.state.selector || index<0) return false;
    this.pending=index;
    return true;
  }

  status() {
    const b=this.branches[this.current];
    return {name:b.source.name,index:this.current,time:b.time,duration:b.clip.duration,
      fading:!!this.fade,weights:this.branches.map(b=>b.weight)};
  }
  inputs():WeightedClip[] {
    return this.branches.flatMap(b=>b.weight ? [{clip:b.source.clip,weight:b.weight}] : []);
  }

  private change(index:number) {
    const selector=this.state.selector;
    if (index===this.current && !selector?.allowSelf) return;
    const next=this.branches[index], prior=this.branches[this.current];
    const fade=index===this.current ? 0 : selector?.fade ?? 0;
    this.fade=fade ? {from:this.branches.map(b=>b.weight),time:0,duration:fade} : undefined;
    if (!fade) this.branches.forEach((b,i)=>{ b.weight=Number(i===index); });
    if (this.state.discrete==='carry') {
      next.time=next.loop ? prior.time%next.clip.duration : Math.min(prior.time,next.clip.duration);
      next.started=prior.started;
    } else if (next.source.reset!==false) {
      next.time=0;
      next.started=false;
    }
    this.current=index;
  }

  sample(parent:MotionWindow,params:ReadonlyMap<string,number>,seek?:number):InputWindow[] {
    const selector=this.state.selector;
    if (this.state.discrete) this.change(discretePoint(this.state,params));
    if (this.pending!==undefined) {this.change(this.pending);this.pending=undefined;}
    if (this.first && !parent.dt) seek ??= this.state.seekTime ?? parent.time;
    this.first=false;
    const dt=seek===undefined ? parent.dt : 0;
    if (this.fade) {
      const {from,duration}=this.fade;
      const t=Math.min(1,(this.fade.time+=dt)/duration);
      this.branches.forEach((b,i)=>{b.weight=from[i]*(1-t)+(i===this.current ? t : 0);});
      if (t===1) this.fade=undefined;
    }
    const inputs:InputWindow[]=[];
    this.branches.forEach((b,i)=>{
      if (!b.weight && !selector?.sync && i!==this.current) return;
      const duration=b.clip.duration;
      if (seek!==undefined) {
        b.time=Math.min(seek,duration);
        b.started=b.time>0;
      }
      const before=b.time, total=before+dt;
      const atStart=!b.started && before===0;
      if (dt>0) b.started=true;
      const loop=b.loop && !(b.source.autoAdvance && b.source.breakLoop);
      const cycles=loop && dt ? Math.floor(total/duration) : 0;
      b.time=cycles ? total%duration : Math.min(total,duration);
      if (b.weight) inputs.push({clip:b.source.clip,weight:b.weight,
        window:{before,duration,time:b.time,dt,cycles,atStart}});
      if (i===this.current && dt && b.source.autoAdvance && !loop && !this.fade &&
          b.time>=Math.max(0,duration-(selector?.fade ?? 0))) this.pending=(i+1)%this.branches.length;
    });
    return inputs;
  }
}
