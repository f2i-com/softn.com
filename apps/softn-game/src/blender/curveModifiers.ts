import type { BlendRecord } from './dna';
import type { Key } from './curves';

type Remap = (time:number,points:Key[])=>{ time:number; offset?:number };
interface Modifier {
  time?:Remap;
  value?:(time:number,input:number)=>number;
  weight:(time:number)=>number;
  /** Changes that would otherwise interpolate across a discontinuity. */
  jumps?:(first:number,last:number,points:Key[],add:(frame:number)=>void)=>void;
}
export type ModifierStack = Modifier[];

const scalar = (record:BlendRecord,name:string,fallback=0) => record.floats(name,1)?.[0] ?? fallback;
const lerp = (a:number,b:number,t:number) => a+t*(b-a);
const clamp = (x:number,lo:number,hi:number) => Math.max(lo,Math.min(x,hi));
const invalid = () => new Error('Invalid F-curve modifier data.');

function readWeights(record:BlendRecord) {
  const flags = record.int('flag');
  const amount = flags&32 ? clamp(scalar(record,'influence',1),0,1) : 1;
  if (!(flags&16)) return () => amount;
  const a = scalar(record,'sfra'), b = scalar(record,'efra');
  const fadeIn = scalar(record,'blendin'),fadeOut = scalar(record,'blendout');
  return (t:number) => t<a || t>b ? 0 : amount*Math.min(1,fadeIn>0 ? (t-a)/fadeIn : 1,fadeOut>0 ? (b-t)/fadeOut : 1);
}

function generator(data:BlendRecord) {
  const size=data.int('arraysize'), buffer=data.ref('coefficients')?.data;
  if (!buffer || size<1 || size>128 || 4*size>buffer.byteLength) throw invalid();
  const coefficients = Array.from({length:size},(_,i)=>buffer.getFloat32(i*4,data.little));
  if (coefficients.some(x=>!Number.isFinite(x))) throw invalid();
  const factored = data.int('mode')===1, add=!!(data.int('flag')&1);
  if (factored && size%2) throw invalid();
  return (t:number,v:number) => {
    let value = factored ? 1 : 0;
    if (factored) for (let i=0;i<size;i+=2) value *= coefficients[i]*t+coefficients[i+1];
    else for (let i=size-1;i>=0;i--) value = value*t+coefficients[i];
    return add ? value+v : value;
  };
}

function functionGenerator(data:BlendRecord) {
  const amplitude = scalar(data,'amplitude',1), offset = scalar(data,'value_offset');
  const scale = scalar(data,'phase_multiplier',1), shift = scalar(data,'phase_offset');
  const type = data.int('type'), add=!!(data.int('flag')&1);
  const fn = [Math.sin,Math.cos,Math.tan,Math.sqrt,Math.log,(x:number)=>x ? Math.sin(Math.PI*x)/(Math.PI*x) : 1][type];
  if (!fn) throw invalid();
  return (t:number,v:number) => {
    const x=t*scale+shift;
    const out = fn(x);
    if (!Number.isFinite(out)) return add ? v : 0;
    return amplitude*out+offset+(add ? v : 0);
  };
}

function envelope(data:BlendRecord) {
  const count=data.int('totvert'), points=data.ref('data');
  if (!count) return (_:number,v:number)=>v;
  if (!points || count<0 || count>points.count || count>4096) throw invalid();
  const lower=scalar(data,'midval')+scalar(data,'min');
  const span=scalar(data,'max')-scalar(data,'min');
  const controls=Array.from({length:count},(_,i)=>{
    const p=points.at(i);
    return { time:scalar(p,'time'),min:scalar(p,'min'),max:scalar(p,'max') };
  });
  return (t:number,v:number) => {
    if (!span) return v;
    let lo=0,hi=count;
    while (lo<hi) {
      const mid=(lo+hi)>>1;
      if (controls[mid].time<t) lo=mid+1;
      else hi=mid;
    }
    const a=controls[Math.max(0,lo-1)],b=controls[Math.min(count-1,lo)];
    const f=a.time===b.time ? 0 : (t-a.time)/(b.time-a.time);
    return lerp(lerp(a.min,b.min,f),lerp(a.max,b.max,f),(v-lower)/span);
  };
}

function cycles(data:BlendRecord):Pick<Modifier,'time'|'jumps'> {
  const before = data.int('before_mode'),after = data.int('after_mode');
  const left = data.int('before_cycles'),right = data.int('after_cycles');
  return {
    time(t,p) {
      if (p.length<2) return {time:t};
      const start=p[0],end=p[p.length-1],length=end.frame-start.frame;
      if (!length || (t>=start.frame && t<=end.frame)) return {time:t};
      const prior=t<start.frame;
      const mode = prior ? before : after, limit = prior ? left : right;
      const distance = prior ? start.frame-t : t-end.frame;
      if (!mode || (limit && distance>length*limit)) return {time:t};
      const count = Math.ceil(distance/length)*(prior ? -1 : 1);
      const local = t-count*length;
      return {time:mode===3 && count%2 ? start.frame+end.frame-local : local,
        offset:mode===2 ? count*(end.value-start.value) : 0};
    },
    jumps(first,last,p,add) {
      if (p.length<2) return;
      const extent=p[p.length-1].frame-p[0].frame;
      if (!extent) return;
      for (let i=0;i<1024;i++) {
        const a=p[0].frame-i*extent,b=p[p.length-1].frame+i*extent;
        if (a<first && b>last) break;
        if (before===1 && a>=first && (!left || i<=left)) {add(a-.0001);add(a);}
        if (after===1 && b<=last && (!right || i<=right)) {add(b);add(b+.0001);}
      }
    }
  };
}

function stepped(data:BlendRecord):Pick<Modifier,'time'|'jumps'> {
  const step=scalar(data,'step_size'), offset=scalar(data,'offset');
  const flags=data.int('flag'),start=flags&1 ? scalar(data,'start_frame') : -Infinity,end=flags&2 ? scalar(data,'end_frame') : Infinity;
  if (step<.00001) throw invalid();
  return {
    time(t) { return {time:t<start || t>end ? t : offset+Math.trunc((t-offset)/step)*step}; },
    jumps(first,last,_,add) {
      const begin=Math.ceil((Math.max(first,start)-offset)/step);
      for (let i=begin;i<begin+1024;i++) {
        const seam=offset+i*step;
        if (seam>Math.min(last,end)) break;
        if (i) { add(seam);add(seam+(i>0 ? -.0001 : .0001)); }
      }
      if (Number.isFinite(start)) {add(start-.0001);add(start);}
      if (Number.isFinite(end)) {add(end);add(end+.0001);}
    }
  };
}

export function readModifiers(owner:BlendRecord,warnings:Set<string>):ModifierStack {
  const stack:ModifierStack=[];
  for (const m of owner.list('modifiers')) {
    if (m.int('flag')&9) continue;
    if (stack.length>=32) throw new Error('Too many F-curve modifiers.');
    const d=m.ref('data');
    if (!d) continue;
    const weight=readWeights(m);
    switch (d.type) {
      case 'FMod_Generator': stack.push({weight,value:generator(d)});break;
      case 'FMod_FunctionGenerator': stack.push({weight,value:functionGenerator(d)});break;
      case 'FMod_Envelope': stack.push({weight,value:envelope(d)});break;
      case 'FMod_Cycles':
        if (owner.type==='FCurve') stack.push({weight,...cycles(d)});
        else warnings.add('Cycles requires a keyed F-curve. Strip-level Cycles is omitted.');
        break;
      case 'FMod_Stepped': stack.push({weight,...stepped(d)});break;
      case 'FMod_Limits': {
        const bounds=d.embedded('rect');
        if (!bounds) throw invalid();
        const flags=d.int('flag');
        const x0=flags&1 ? scalar(bounds,'xmin') : -Infinity,x1=flags&2 ? scalar(bounds,'xmax') : Infinity;
        const y0=flags&4 ? scalar(bounds,'ymin') : -Infinity,y1=flags&8 ? scalar(bounds,'ymax') : Infinity;
        stack.push({weight,time:t=>({time:clamp(t,x0,x1)}),value:(_,v)=>clamp(v,y0,y1)});
        break;
      }
      case 'FMod_Noise': warnings.add('Noise F-curve modifiers are omitted. Bake noise to keys in Blender to retain it.');break;
      default: warnings.add('An unsupported F-curve modifier was omitted.');
    }
  }
  if (stack.length) warnings.add('Supported F-curve and strip modifiers are sampled into editable keys.');
  return stack;
}

/** Time changes run in reverse stack order. Value changes, including the
 * offset of a repeating cycle, run in forward order on the remapped sample. */
export function modifiedValue(stack:ModifierStack,frame:number,points:Key[],sample:(t:number)=>number) {
  let time=frame;
  let offsets:Map<Modifier,number>|undefined;
  for (let i=stack.length-1;i>=0;i--) {
    const m=stack[i];
    if (!m.time) continue;
    const w=m.weight(time);
    if (!w) continue;
    const next=m.time(time,points);
    if (next.offset) (offsets ??=new Map()).set(m,next.offset*w);
    time=lerp(time,next.time,w);
  }
  let value=sample(time);
  for (const m of stack) {
    if (m.value) {
      const w=m.weight(time);
      if (w) value=lerp(value,m.value(time,value),w);
    }
    value+=offsets?.get(m) ?? 0;
  }
  if (!Number.isFinite(value)) throw new Error('Invalid F-curve modifier result.');
  return value;
}
