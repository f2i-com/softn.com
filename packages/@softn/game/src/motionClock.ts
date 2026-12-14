import type { MotionClip, MotionGraph, MotionState } from './motion';
import { MotionSwitch } from './motionSwitch';

export type MotionRequest='fire'|'abort'|'fadeOut';
/** An independent clip over the continuously advancing input. */
export interface MotionOneShot {
  input:string;
  clip:string;
  fadeIn?:number;
  fadeOut?:number;
  /** Optional automatic repeat delay in simulation seconds. */
  restart?:number;
  /** Start on entering this state. */
  start?:boolean;
  /** Multiply this clip's speed by a live parameter. */
  timeScale?:string;
  /** Optional method-track receiver filter. Named timeline markers remain independent. */
  eventTargets?:string[];
}

export interface MotionWindow {
  before:number;
  time:number;
  duration:number;
  cycles:number;
  dt:number;
  atStart:boolean;
  eventTargets?:string[];
}

interface Action {
  time:number;
  active:boolean;
  weight:number;
  waiting?:number;
  release?:{time:number;weight:number};
}

export function clockRate(name:string|undefined,parameters:ReadonlyMap<string,number>) {
  return name ? Math.min(16,Math.max(0,parameters.get(name) ?? 1)) : 1;
}

/** Each active state owns its clocks. Outgoing cross-fades advance a separate
 * instance. Sharing a subgraph never ticks its clock twice in one update. */
export class MotionClocks {
  private scaled=new Map<string,number>();
  private waitingForStart=new Set<string>();
  private actions=new Map<string,Action>();
  private switches=new Map<string,MotionSwitch>();
  private seeks=new Map<string,number>();

  input(state:MotionState,graph:MotionGraph,parameters:ReadonlyMap<string,number>) {
    if (!this.switches.has(state.name)) this.switches.set(state.name,new MotionSwitch(state,graph,parameters));
    return this.switches.get(state.name)!;
  }
  inputStatus() {
    return Object.fromEntries([...this.switches].map(([name,clock])=>[name,clock.status()]));
  }
  selections() {
    if (this.switches.size) return new Map([...this.switches].map(([name,clock])=>[name,clock.inputs()]));
  }
  seek(name:string,seconds:number) {this.seeks.set(name,seconds);}
  takeSeek(name:string) {
    const target=this.seeks.get(name);
    this.seeks.delete(name);
    return target;
  }
  times() {return Object.fromEntries(this.scaled);}

  private start(fx:MotionOneShot):Action {
    return {active:true,time:0,weight:fx.fadeIn ? 0 : 1};
  }

  request(state:MotionState,action:MotionRequest) {
    const fx=state.oneShot;
    if (!fx || !['fire','abort','fadeOut'].includes(action)) return false;
    const prior=this.actions.get(state.name);
    if (action==='fire') this.actions.set(state.name,this.start(fx));
    else if (action==='fadeOut' && prior?.active && fx.fadeOut) {
      prior.release ??= {time:prior.time,weight:prior.weight};
    } else this.actions.set(state.name,{time:0,weight:0,active:false});
    return true;
  }

  get active() {
    for (const a of this.actions.values()) if (a.active || a.waiting!==undefined) return true;
    return false;
  }

  status(graph:MotionGraph) {
    return Object.fromEntries((graph.states ?? []).flatMap(state=>{
      const fx=state.oneShot;
      if (!fx) return [];
      const item=this.actions.get(state.name);
      return [[state.name,{active:item?.active ?? false,weight:item?.weight ?? 0,time:item?.time ?? 0,
        fadingOut:!!item?.active && !!item.release,clip:fx.clip,duration:graph.clips.find(c=>c.name===fx.clip)!.duration}] as const];
    }));
  }

  scale(state:MotionState,clip:MotionClip,parent:MotionWindow,rate:number,loop:boolean,seek?:number):MotionWindow {
    const duration=clip.duration;
    if (!this.scaled.has(state.name)) seek ??= state.seekTime;
    if (seek!==undefined) {
      const time=Math.min(seek,duration);
      this.scaled.set(state.name,time);
      this.waitingForStart.delete(state.name);
      return {before:time,time,duration,dt:0,cycles:0,atStart:false};
    }
    const dt=parent.dt*rate;
    const start=parent.before*rate;
    const before=this.scaled.get(state.name) ?? (loop ? start%duration : Math.min(duration,start));
    const end=this.scaled.has(state.name) || dt ? before+dt : parent.time*rate;
    const time=loop ? end%duration : Math.min(duration,end);
    this.scaled.set(state.name,time);
    const atStart=before===0 && (parent.atStart || this.waitingForStart.has(state.name));
    if (atStart && !dt) this.waitingForStart.add(state.name);
    else this.waitingForStart.delete(state.name);
    return {before,time,dt,duration,cycles:loop ? Math.floor(end/duration) : 0,atStart};
  }

  shot(state:MotionState,clip:MotionClip,dt:number,rate:number) {
    const fx=state.oneShot!;
    let a=this.actions.get(state.name);
    if (!a) {
      a=fx.start ? this.start(fx) : {active:false,time:0,weight:0};
      this.actions.set(state.name,a);
    }
    if (!a.active && a.waiting!==undefined && dt>0) {
      a.waiting-=dt;
      if (a.waiting<=0) {
        dt=-a.waiting;
        a=this.start(fx);
        this.actions.set(state.name,a);
      }
    }
    if (!a.active) return;
    const before=a.time, duration=clip.duration;
    const end=Math.min(duration,a.release ? a.release.time+(fx.fadeOut ?? 0) : duration);
    a.time=Math.min(end,before+dt*rate);
    const initial=a.weight;
    const attack=fx.fadeIn ? Math.min(1,a.time/fx.fadeIn) : 1;
    const tail=fx.fadeOut ? Math.min(1,(duration-a.time)/fx.fadeOut) : 1;
    const stop=a.release && fx.fadeOut ? a.release.weight*Math.max(0,1-(a.time-a.release.time)/fx.fadeOut) : 1;
    a.weight=Math.min(attack,tail,stop);
    if (a.time>=end) {
      a.active=false;
      a.weight=0;
      if (!a.release && fx.restart!==undefined) {
        // Carry the unused part of the frame across the repeat delay.
        // Bound catch-up to one cycle for tiny looping clips.
        a.waiting=Math.max(-duration,fx.restart-(rate ? dt-(a.time-before)/rate : 0));
      }
    }
    return {window:{before,duration,time:a.time,cycles:0,dt:dt*rate,atStart:before===0,eventTargets:fx.eventTargets},
      weight:a.weight,eventWeight:Math.max(a.weight,initial) || 1};
  }
}
