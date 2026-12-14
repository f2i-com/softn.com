import type { BlendRecord } from './dna';
import { modifiedValue,readModifiers,type ModifierStack } from './curveModifiers';

export type Key = { frame: number; value: number; left: number[]; right: number[]; mode: number;
  ease?:number; back?:number; amplitude?:number; period?:number };
export type Curve = Key[] & { modifiers?:ModifierStack; linear?:boolean };

function pointerArray(owner: BlendRecord, field: string, max: number) {
  const count = owner.int(field + '_num');
  const table = owner.ref(field);
  if (count < 0 || count > max || (count && !table)) throw new Error('Invalid or oversized action table.');
  const result: BlendRecord[] = [];
  for (let i = 0; i < count; i++) {
    const item = table!.slot(i);
    if (!item) throw new Error('Missing animation channel data.');
    result.push(item);
  }
  return result;
}

// Legacy actions link FCurves directly. Layered actions introduced a slot
// handle per animated object and share strip data across their layers.
export function actionCurves(action: BlendRecord, animation: BlendRecord, warnings: Set<string>) {
  const layers = pointerArray(action, 'layer_array', 64);
  if (!layers.length) return Array.from(action.list('curves'));
  const slot = animation.int('action_slot_handle',animation.int('slot_handle'));
  const strips = pointerArray(action, 'strip_keyframe_data_array', 256);
  const layer = layers[action.int('layer_active_index')] ?? layers[0];
  const entries = pointerArray(layer, 'strip_array', 256);
  if (layers.length > 1 || entries.length > 1 || layer.floats('influence', 1)?.[0] !== 1) {
    warnings.add('Using the active layer’s first keyframe strip at full influence.');
  }
  for (const entry of entries) {
    const data = strips[entry.int('data_index')] ?? entry;
    const bags = pointerArray(data, 'channelbag_array', 256);
    const bag = bags.find(item => item.int('slot_handle') === slot) ?? (bags.length === 1 && !slot ? bags[0] : undefined);
    if (bag) return pointerArray(bag, 'fcurve_array', 2048);
  }
  return [];
}

export function keys(curve: BlendRecord, warnings: Set<string>) {
  const data = curve.ref('bezt') ?? curve.ref('fpt');
  const count = curve.int('totvert');
  const result: Curve = [];
  const modifiers=readModifiers(curve,warnings);
  if (modifiers.length) result.modifiers=modifiers;
  if (curve.int('extend')===1) result.linear=true;
  if (!count) return result;
  if (!data || count <= 0 || count > data.count || count > 20000) throw new Error('Invalid animation key count.');
  for (let i = 0; i < count; i++) {
    const item = data.at(i);
    const sampled = data.type === 'FPoint';
    const vec = item.floats('vec', sampled ? 2 : 9);
    if (!vec) throw new Error('Missing keyframe points.');
    const [frame,value] = sampled ? vec : vec.slice(3);
    const mode = sampled ? 1 : item.int('ipo', 1);
    if (mode>12) warnings.add('Unknown easing modes use linear interpolation.');
    if (Math.abs(frame) > 1e8 || Math.abs(value) > 1e8 || (i && result[i-1].frame >= frame)) {
      throw new Error('Invalid animation keyframe range.');
    }
    result.push({ frame, value, left: vec.slice(0,2), right: vec.slice(6,8), mode,
      ease:mode>2 ? item.int('easing') : undefined,back:mode===3 ? item.floats('back',1)?.[0] : undefined,
      amplitude:mode===7 ? item.floats('amplitude',1)?.[0] : undefined,period:mode===7 ? item.floats('period',1)?.[0] : undefined });
  }
  return result;
}

function cubic(a: number, b: number, c: number, d: number, t: number) {
  const s = 1 - t;
  return s*s*s*a + 3*s*s*t*b + 3*s*t*t*c + t*t*t*d;
}

function easing(key:Key,t:number,width:number,change:number) {
  const mode=key.mode;
  if (mode<=2) return t;
  const dir=key.ease || (mode===3 || mode===4 || mode===7 ? 2 : 1);
  function easeIn(x:number) {
    switch (mode) {
      case 3: {
        const b=(key.back ?? 1.70158)*(dir===3 ? 1.525 : 1);
        return x*x*((b+1)*x-b);
      }
      case 4: {
        const r=1-x;
        const [delta,offset]=r<1/2.75 ? [0,0] : r<2/2.75 ? [1.5/2.75,.75] :
          r<2.5/2.75 ? [2.25/2.75,.9375] : [2.625/2.75,.984375];
        return 1-7.5625*(r-delta)**2-offset;
      }
      case 5:return 1-Math.sqrt(Math.max(0,1-x*x));
      case 6:return x*x*x;
      case 7: {
        if (!change || x===0 || x===1) return x;
        const period=key.period || width*(dir===3 ? .45 : .3);
        const elapsed=(1-x)*width;
        const ratio=(key.amplitude ?? 0)/Math.abs(change);
        // With a small amplitude Blender joins the endpoint continuously
        // by fading down from full displacement in the first quarter-wave.
        const size=ratio>=1 ? ratio : 1+(ratio-1)*Math.min(1,4*elapsed/period);
        const phase=ratio>1 ? Math.asin(Math.sign(change)/ratio) : Math.PI/2;
        return size*2**(10*(x-1))*Math.sin(2*Math.PI*elapsed/period+phase);
      }
      case 8:return (2**(10*x)-1)/1023;
      case 9:return x*x;
      case 10:return x**4;
      case 11:return x**5;
      case 12:return 1-Math.cos(Math.PI*x/2);
      default:return x;
    }
  }
  if (dir===3) return t<.5 ? .5*easeIn(2*t) : 1-.5*easeIn(2-2*t);
  return dir===2 ? 1-easeIn(1-t) : easeIn(t);
}

function extrapolate(curve:Curve,frame:number,before:boolean) {
  const key=curve[before ? 0 : curve.length-1];
  if (!curve.linear || !key.mode || curve.length<2) return key.value;
  const neighbour=curve[before ? 1 : curve.length-2];
  const [x,y]=key.mode===2 ? before ? key.left : key.right : [neighbour.frame,neighbour.value];
  return x===key.frame ? key.value : key.value+(frame-key.frame)*(y-key.value)/(x-key.frame);
}

export function valueAt(curve:Curve,frame:number):number {
  return curve.modifiers ? modifiedValue(curve.modifiers,frame,curve,t=>rawValue(curve,t)) : rawValue(curve,frame);
}

function rawValue(curve:Curve,frame:number) {
  if (!curve.length) return 0;
  let low = 0, high = curve.length - 1;
  if (frame <= curve[low].frame) return extrapolate(curve,frame,true);
  if (frame >= curve[high].frame) return extrapolate(curve,frame,false);
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (curve[mid].frame <= frame) low = mid;
    else high = mid;
  }
  const a = curve[low], b = curve[high];
  if (a.mode === 0 || a.frame === frame) return a.value;
  if (a.mode !== 2) return a.value + easing(a,(frame-a.frame)/(b.frame-a.frame),b.frame-a.frame,b.value-a.value)*(b.value-a.value);
  // Solve the cubic's time coordinate before reading its value. Blender
  // permits horizontally overlapping handles, so shorten them proportionally.
  const width = b.frame - a.frame;
  const extent = Math.abs(a.right[0] - a.frame) + Math.abs(b.frame - b.left[0]);
  const scale = extent > width ? width / extent : 1;
  const x1 = a.frame + (a.right[0] - a.frame) * scale, x2 = b.frame + (b.left[0] - b.frame) * scale;
  let left = 0, right = 1;
  for (let i = 0; i < 18; i++) {
    const t = (left + right) / 2;
    if (cubic(a.frame, x1, x2, b.frame, t) < frame) left = t;
    else right = t;
  }
  return cubic(a.value, a.value + (a.right[1] - a.value) * scale,
    b.value + (b.left[1] - b.value) * scale, b.value, (left + right) / 2);
}
