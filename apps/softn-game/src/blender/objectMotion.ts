import type { GameNode,MotionGraph,MotionKey,MotionTrack } from '@softn/game';
import type { BlendRecord } from './dna';
import { valueAt,type Key } from './curves';
import { readChannels } from './nla';

export interface ObjectTarget { object: BlendRecord; nodes: GameNode[] }
export type SampleChannels = (object:BlendRecord,field:string,base:number[]) => number[];
type Placement = Pick<GameNode,'position'|'rotation'|'scale'>;
type Curve = Key[];
type Channels = Map<string, Map<number, Curve>>;

const fields = new Map([
  ['location','loc'],['rotation_euler','rot'],['rotation_quaternion','quat'],['scale','size'],
  ['delta_location','dloc'],['delta_rotation_euler','drot'],['delta_rotation_quaternion','dquat'],['delta_scale','dscale']
]);

/** Active object actions share a scene clock. Flatten ordinary parents, including
 * animated empties, into the same Y-up world space as the imported geometry. */
export function readObjectMotion(targets:ObjectTarget[],scene:BlendRecord|undefined,warnings:Set<string>,
  evaluate:(object:BlendRecord,sample:SampleChannels)=>Placement):MotionGraph|undefined {
  const channels = new Map<DataView,Channels>();
  const curves = new Set<Curve>();
  const active:ObjectTarget[] = [];
  const budget = {keys:100000,samples:100000};
  const render = scene?.embedded('r');
  const rate = (render?.int('frs_sec',24) ?? 24)/(render?.floats('frs_sec_base',1)?.[0] ?? 1);
  const fps = rate>0 && rate<=1000 ? rate : 24;
  function inspect(object:BlendRecord) {
    const found = channels.get(object.data);
    if (found) return found;
    const data:Channels = new Map();
    channels.set(object.data,data);
    const animation = object.ref('adt');
    if (!animation) return data;
    for (const {path,index:component,points:samples} of readChannels(animation,false,fps,warnings,budget,render)) {
      let index = component;
      let field = fields.get(path);
      if (path === 'rotation_axis_angle') {
        field = index ? 'rotAxis' : 'rotAngle';
        index = Math.max(0,index-1);
      }
      if (path === 'hide_viewport') { field = 'hidden'; index = 0; }
      if (!field || index<0 || index>=(field.endsWith('quat') ? 4 : 3)) {
        warnings.add('Object actions retain transform and viewport visibility channels only.');
        continue;
      }
      if (!data.has(field)) data.set(field,new Map());
      data.get(field)!.set(index,samples);
      curves.add(samples);
    }
    return data;
  }

  for (const target of targets) {
    try {
      let object:BlendRecord|undefined = target.object;
      let animated = false;
      for (let depth=0; object && depth<64; depth++) {
        if (inspect(object).size) animated = true;
        object = object.ref('parent');
      }
      if (animated) active.push(target);
    } catch (e) { warnings.add(e instanceof Error ? e.message : 'Invalid object action skipped.'); }
  }
  if (!active.length || !curves.size) return;

  let start = Infinity,end = -Infinity;
  for (const curve of curves) {
    start = Math.min(start,curve[0].frame);
    end = Math.max(end,curve.at(-1)!.frame);
  }
  if (end-start>fps*300) {
    end = start+fps*300;
    warnings.add('Object actions are limited to five minutes.');
  }
  const duration = Math.max(1/fps,(end-start)/fps);
  const count = active.reduce((sum,t) => sum+t.nodes.length,0);
  const limit = Math.min(3000,Math.floor(32000/count));
  const grid = new Set<number>([start,end]);
  for (const curve of curves) for (const [i,k] of curve.entries()) {
    if (k.frame>end) continue;
    grid.add(k.frame);
    // Bound the interpolation interval around a step without freezing other axes.
    if (i && curve[i-1].mode === 0) grid.add(Math.max(curve[i-1].frame,k.frame-.0001));
  }
  if (grid.size>limit) { grid.clear(); grid.add(start); grid.add(end); }
  const steps = Math.min(Math.ceil((end-start)*Math.min(30,fps)/fps),limit-grid.size+1);
  for (let i=1;i<steps;i++) grid.add(start+(end-start)*(i/steps));
  const frames = [...grid].sort((a,b)=>a-b);
  const tracks:MotionTrack[] = [];
  for (const {object,nodes} of active) {
    try {
      const hide = channels.get(object.data)?.get('hidden')?.get(0);
      const sampled = frames.map(frame => {
        const sample:SampleChannels = (item,field,base) => {
          const values = channels.get(item.data)?.get(field);
          if (values) for (const [index,curve] of values) base[index] = valueAt(curve,frame);
          return base;
        };
        const {position,rotation,scale} = evaluate(object,sample);
        if ([...position,...rotation,...scale].some(n => !Number.isFinite(n) || Math.abs(n)>1e6)) throw new Error('Object action out of range.');
        const key:MotionKey = {time:(frame-start)/fps,position,rotation,scale};
        if (hide) key.visible = valueAt(hide,frame)<.5;
        return key;
      });
      for (const node of nodes) tracks.push({node:node.id,keys:sampled});
    } catch { warnings.add('An invalid object action was skipped.'); }
  }
  if (!tracks.length) return;
  warnings.add('Active object actions use sampled world transforms in Motion. Object parents are flattened.');
  return {clips:[{name:'Scene action',duration,tracks,loop:true}],current:'Scene action',playing:true};
}
