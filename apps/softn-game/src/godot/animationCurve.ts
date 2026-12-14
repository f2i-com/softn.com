import { MathUtils, Quaternion } from 'three';
import { numeric, tuple, unquote, type Props, type Warn } from './text';

export interface Curve {
  field: string;
  axis?: 'x' | 'y' | 'z';
  times: number[];
  values: number[][];
  transitions: number[];
  bezier: boolean;
  cubic: boolean;
  step: boolean;
}

function array(text: string, key: 'times' | 'points' | 'transitions') {
  const start = text.indexOf('"' + key + '"');
  if (start < 0) return;
  const match = /^\s*:\s*(?:(?:PackedFloat32|PoolReal)Array\s*\(([^()]*)\)|\[([^\]]*)\])/.exec(text.slice(start + key.length + 2));
  if (!match) return;
  return (match[1] ?? match[2]).split(',',327681).map(Number);
}

export function curveFor(p: Props, prefix: string, property: string, axis: string, length: number, wrap: boolean,
                         warn: Warn): Curve | undefined {
  const raw = p[prefix + 'keys'];
  if (typeof raw !== 'string' || raw.length > 4_000_000) return;
  const type = unquote(String(p[prefix + 'type']));
  const interp = numeric(p[prefix + 'interp'], 1);
  const cubic = interp === 2 || interp === 4;
  const bezier = type === 'bezier';
  let step = interp === 0;
  let field: string;
  let times: number[] = [], transitions: number[] = [];
  const values: number[][] = [];
  if (type === 'value' || bezier) {
    field = property === 'translation' ? 'position' : property;
    if (!/^(position|rotation_degrees|rotation|scale|quaternion|visible)$/.test(field)) return;
    if (axis && (!/^[xyz]$/.test(axis) || field === 'quaternion' || field === 'visible')) return;
    times = array(raw,'times') ?? [];
    if (!times.length || times.length > 65536) return;
    if (bezier) {
      const points = array(raw,'points');
      if (!axis || !points || points.length !== times.length * 5) return;
      for (let i = 0; i < points.length; i += 5) values.push(points.slice(i,i + 5));
    } else {
      const data = /"values"\s*:\s*\[([^\]]*)\]/.exec(raw);
      if (!data) return;
      for (const [item] of data[1].matchAll(/(?:Vector3|Quaternion|Quat)\s*\([^()]*\)|[^,\s]+/g)) {
        if (field === 'visible' && !/^(true|false)$/.test(item)) return;
        const v = axis ? [Number(item)] : field === 'visible' ? [Number(item === 'true')] :
          tuple(item.replace(/\s+\(/,'('), field === 'quaternion' ? 4 : 3);
        if (!v || values.length >= times.length) return;
        values.push(v);
      }
      if (values.length !== times.length) return;
      transitions = array(raw,'transitions') ?? [];
      step ||= field === 'visible' || /"update"\s*:\s*1/.test(raw);
    }
  } else {
    if (!/^(position_3d|rotation_3d|scale_3d|transform)$/.test(type) || property) return;
    field = type === 'rotation_3d' ? 'quaternion' : type === 'transform' ? type : type.slice(0, -3);
    const stride = field === 'transform' ? 12 : field === 'quaternion' ? 6 : 5;
    const packed = /^(?:(?:PackedFloat32|PoolReal)Array\s*\(([^()]*)\)|\[([^\]]*)\])$/.exec(raw);
    if (!packed) return;
    const parts = (packed[1] ?? packed[2]).split(',',65536 * stride + 1);
    if (parts.length > 65536 * stride || parts.length % stride) return;
    for (let i = 0; i < parts.length; i += stride) {
      times.push(Number(parts[i]));
      transitions.push(Number(parts[i + 1]));
      values.push(parts.slice(i + 2, i + stride).map(Number));
    }
  }
  if (!times.length || times.some((t,i) => !Number.isFinite(t) || t < 0 || t > 86400 || (i && t <= times[i-1])) ||
      transitions.some(v => !Number.isFinite(v)) || transitions.length && transitions.length !== times.length ||
      values.some(v => v.some(n => !Number.isFinite(n) || Math.abs(n) > 1e6))) return;
  if (!transitions.length) transitions = times.map(() => 1);
  if (wrap && !bezier && times.length > 1 && p[prefix + 'loop_wrap'] !== 'false') {
    const last = times.length - 1;
    const [firstTime,firstValue,firstEase] = [times[0],values[0],transitions[0]];
    if (times[last] <= length && firstTime > 0) {
      times.unshift(times[last] - length);
      values.unshift(values[last]);
      transitions.unshift(transitions[last]);
    }
    if (times[times.length - 1] < length) {
      times.push(length + firstTime);
      values.push(firstValue);
      transitions.push(firstEase);
    }
  }
  // Unroll short-arc rotations before evaluating cubic tangents.
  if ((interp === 3 || interp === 4) && field !== 'quaternion') {
    const period = field === 'rotation_degrees' ? 360 : 2 * Math.PI;
    for (let i = 1; i < values.length; i++) {
      values[i] = values[i].map((v,k) => v - period * Math.round((v - values[i-1][k]) / period));
    }
  }
  if (cubic && (field === 'quaternion' || field === 'transform')) {
    warn('Cubic rotation curves were sampled with normalized quaternion interpolation.');
  }
  return { field, axis:axis as Curve['axis'], times, values, transitions, bezier, cubic, step };
}

// Godot transitions use positive power curves for ease-in/out, and
// negative exponents for mirrored ease-in-out. Zero holds the first key.
function ease(t: number, curve: number) {
  if (curve === 0) return 0;
  if (curve > 0) return curve >= 1 ? t ** curve : 1 - (1 - t) ** (1 / curve);
  return t < .5 ? .5 * (2*t) ** -curve : 1 - .5 * (2 - 2*t) ** -curve;
}

function bezierValue(a: number[], b: number[], duration: number, time: number) {
  const interpolate = (x:number,c:number,d:number,y:number,t:number) =>
    x*(1-t)**3 + 3*c*t*(1-t)**2 + 3*d*t*t*(1-t) + y*t**3;
  // Handle X values are time offsets. Solve X for the Bezier parameter,
  // then evaluate the Y curve with that parameter.
  let lo = 0, hi = 1;
  for (let i = 0; i < 20; i++) {
    const t = (lo + hi) * .5;
    if (interpolate(0,a[3],duration+b[1],duration,t) < time) lo = t;
    else hi = t;
  }
  return interpolate(a[0],a[0]+a[4],b[0]+b[2],b[0],(lo+hi)*.5);
}

export function sample({ times, values, field, step, transitions, cubic, bezier }: Curve, time: number) {
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= time) lo = mid + 1;
    else hi = mid;
  }
  const i = Math.max(0,lo - 1);
  if (step || lo === 0 || lo === times.length || times[i] === time) return values[i];
  const span = times[lo] - times[i];
  const a = values[i], b = values[lo];
  if (bezier) return [bezierValue(a,b,span,time - times[i])];
  const t = ease((time - times[i])/span,transitions[i]);
  const rotate = field === 'quaternion';
  if (!cubic) {
    if (rotate) return new Quaternion(...a).normalize().slerp(new Quaternion(...b).normalize(),t).toArray();
    return a.map((v,k) => MathUtils.lerp(v,b[k],t));
  }
  // Non-uniform Catmull-Rom. Include time spacing in the endpoint slopes
  // so a short segment next to a long one does not overshoot by its length.
  const p = values[i-1] ?? a, q = values[lo+1] ?? b;
  const left = i === 0 ? span : times[i] - times[i-1];
  const right = lo+1 === times.length ? span : times[lo+1] - times[lo];
  const sign = (x:number[],y:number[]) => rotate && x.reduce((sum,v,k) => sum + v*y[k],0) < 0 ? -1 : 1;
  const sp = sign(a,p), sb = sign(a,b), sq = sb*sign(b,q);
  const v = a.map((x,k) => {
    const y = sb*b[k], delta = y - x;
    const start = (span*span*(x - sp*p[k])/left + left*delta) / (left + span);
    const end = (span*span*(sq*q[k] - y)/right + right*delta) / (right + span);
    return x + (delta*(3 - 2*t)*t + start*(1-t)**2 - end*t*(1-t))*t;
  });
  return rotate ? new Quaternion(...v).normalize().toArray() : v;
}
