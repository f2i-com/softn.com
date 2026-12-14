import { validateMotion, type GameNode, type MotionGraph, type MotionMask, type MotionState, type MotionTransition } from '@softn/game';
import { numeric, tuple, unquote, type Entry, type Props, type readProject, type Warn } from './text';

type Document = ReturnType<typeof readProject>;
export interface TreeBinding {
  layer: string;
  parameters: Map<string,string[]>;
  states: Map<string,string>;
  playback: Map<string,string>;
  shots:Map<string,string>;
  switches:Map<string,{state:string;inputs:string[]}>;
  seeks:Map<string,string>;
  initial: string;
}

interface Source { name:string; clip:string }
interface Port { start:string; exits:string[] }
type Input = (index:number) => Source;
const text = (v:Props[string]) => typeof v === 'string' ? unquote(v.replace(/^&/,'')) : '';
const join = (a:string,b:string) => a ? a + '/' + b : b;
const valid = (n:number) => Number.isFinite(n) && Math.abs(n) <= 1e6;
function unique(label:string,fallback:string,taken:Set<string>) {
  const base = label.trim().slice(0,115) || fallback;
  let candidate = base;
  for (let i=2; taken.has(candidate); i++) candidate = base + ' ' + i;
  taken.add(candidate);
  return candidate;
}

function wires(raw:Props[string]) {
  const inputs = new Map<string,Map<number,string>>();
  if (typeof raw !== 'string' || raw.length > 65536) throw new Error('Missing or oversized BlendTree connections.');
  const list:unknown = JSON.parse(raw.replace(/([[,]\s*)&"/g,'$1"'));
  if (!Array.isArray(list) || list.length > 768 || list.length % 3) throw new Error('Invalid BlendTree connections.');
  for (let i=0; i<list.length; i+=3) {
    const dst = list[i], index = list[i+1], src = list[i+2];
    if (typeof src !== 'string' || typeof dst !== 'string' || !Number.isInteger(index) ||
        index < 0 || index > 31 || inputs.get(dst)?.has(index)) throw new Error('Invalid BlendTree input.');
    if (!inputs.has(dst)) inputs.set(dst,new Map());
    inputs.get(dst)!.set(index,src);
  }
  return inputs;
}

function guardTransitions(links:MotionTransition[]) {
  const immediate = new Map<string,MotionTransition>();
  for (const link of links) {
    if (link.manual || link.parameter || link.exitTime) continue;
    const best = immediate.get(link.from);
    if (!best || (link.priority ?? 1) < (best.priority ?? 1)) immediate.set(link.from,link);
  }
  const seen = new Set<string>();
  for (const link of links) {
    let current:string|undefined = link.from;
    const path = new Set<string>();
    while (current && !seen.has(current)) {
      if (path.has(current)) throw new Error('Circular chain of unconditional immediate transitions.');
      path.add(current);
      current = immediate.get(current)?.to;
    }
    for (const name of path) seen.add(name);
  }
}

/** Lower each mix into an editable state. A state input refers to another
 * mix by name, not a baked snapshot of its initial parameter value. Build
 * a candidate graph in isolation so a malformed tree never drops clips. */
export function compileTree(tree:Entry,root:Entry,graph:MotionGraph,layer:string,resource:Document['resource'],
                            nodes:GameNode[],warn:Warn,filter:(filters:Props[string],targets?:string[])=>MotionMask[]) {
  const states = [...graph.states ?? []], links = [...graph.transitions ?? []];
  const parameters = new Map(Object.entries(graph.parameters ?? {}));
  const labels = new Set(parameters.keys());
  const taken = new Set([...states,...graph.clips].map(s => s.name));
  const binding: TreeBinding = { layer,states:new Map(),playback:new Map(),shots:new Map(),switches:new Map(),
    seeks:new Map(),parameters:new Map(),initial:'' };
  const stack = new Set<Entry>();
  let work = 8192, visits = 0;

  function limited<T>(node:Entry,fn:()=>T) {
    if (++visits > 1024 || stack.size >= 32) throw new Error('Animation tree exceeds 32 levels or 1,024 nodes.');
    if (stack.has(node)) throw new Error('Circular animation resource or BlendTree connection.');
    stack.add(node);
    try { return fn(); } finally { stack.delete(node); }
  }
  function axes(path:string,names:string[],values:number[]) {
    const key = join('parameters',path);
    const previous = binding.parameters.get(key);
    if (previous) return previous;
    if (labels.size + names.length > 64) throw new Error('The player exceeds 64 motion parameters.');
    const result = names.map((name,i) => {
      const id = unique(name,'blend',labels);
      parameters.set(id,valid(values[i]) ? values[i] : 0);
      return id;
    });
    binding.parameters.set(key,result);
    return result;
  }
  function scalar(path:string,label:string) {
    const value = tree.props[join('parameters',path)];
    return axes(path,[label],[value === 'true' ? 1 : numeric(value)])[0];
  }
  function add(title:string,src:Source,fields:Partial<MotionState>) {
    if (states.length >= 128) throw new Error('Too many animation states.');
    const name = unique(title,'Blend space',taken);
    states.push({ name,clip:src.clip,...fields });
    return { name,clip:src.clip };
  }

  function mix(node:Entry|undefined,path:string,title:string,force=false,input?:Input):Source {
    if (!node) throw new Error('Missing animation node or resource.');
    return limited(node,():Source => {
      const p = node.props;
      const filtered=p.filter_enabled==='true';
      if (filtered && !/^AnimationNode(?:(?:Blend|Add)[23]|OneShot)$/.test(node.type)) {
        throw new Error('Track filters are supported on Blend2/3, Add2/3 and OneShot nodes.');
      }
      if (node.type === 'AnimationNodeAnimation') {
        const clip = text(p.animation);
        if (!graph.clips.some(c => c.name === clip)) throw new Error('Missing animation clip ' + clip + '.');
        if (numeric(p.play_mode) !== 0 || p.use_custom_timeline === 'true') {
          throw new Error('Reversed and custom leaf timelines are unsupported.');
        }
        const direct = {name:clip,clip};
        return force ? add(title,direct,{}) : direct;
      }
      if (node.type === 'AnimationNodeBlendTree') {
        const connections = wires(p.node_connections);
        const cache = new Map<string,Source>();
        const read = (name:string,index:number,output=false):Source => {
          const child = connections.get(name)?.get(index);
          if (!child) throw new Error('Unconnected BlendTree input ' + name + ' ' + index + '.');
          const cached = cache.get(child);
          if (cached) return cached;
          const result = mix(resource(p['nodes/' + child + '/node']),join(path,child),
            output ? title : join(title,child),output && force,i => read(child,i));
          cache.set(child,result);
          return result;
        };
        return read('output',0,true);
      }
      if (node.type==='AnimationNodeTransition' && input) {
        const ports=Object.keys(p).filter(k=>/^input_\d+\/name$/.test(k)).length;
        if (!ports || ports>32) throw new Error('A Transition node needs 1–32 named inputs.');
        let first:Source|undefined;
        const branches=Array.from({length:ports},(_,i)=>{
          const prefix='input_'+i+'/';
          const name=text(p[prefix+'name']);
          if (!name.trim() || name.length>128) throw new Error('Invalid or missing Transition input name.');
          const child=input(i);
          first ??= child;
          return {name,clip:child.name,reset:p[prefix+'reset']!=='false',
            breakLoop:p[prefix+'break_loop_at_end']==='true',autoAdvance:p[prefix+'auto_advance']==='true'};
        });
        if (p.xfade_curve) warn('A Transition crossfade uses a linear weight in Game Studio.');
        const prefix=join('parameters',path);
        const requested=text(tree.props[prefix+'/transition_request']) || text(tree.props[prefix+'/current_state']);
        const index=numeric(tree.props[prefix+'/current_index'],0);
        const initial=branches.find(i=>i.name===requested)?.name ?? branches[index]?.name ?? branches[0].name;
        const result=add(title,first!,{selector:{inputs:branches,initial,
          fade:Math.min(60,Math.max(0,numeric(p.xfade_time))),sync:p.sync==='true',
          allowSelf:p.allow_transition_to_self==='true'}});
        binding.switches.set(prefix,{state:result.name,inputs:branches.map(i=>i.name)});
        return result;
      }
      if (node.type==='AnimationNodeTimeSeek' && input) {
        const child=input(0);
        const key=join('parameters',join(path,'seek_request'));
        const value=numeric(tree.props[key],-1);
        const settings={seekable:true,seekTime:value>=0 ? Math.min(86400,value) : undefined};
        const nested=states.find(s=>s.name===child.name);
        if (nested?.seekable) throw new Error('Chained TimeSeek nodes on the same branch are unsupported.');
        const result=nested ? Object.assign(nested,settings) : add(title,child,settings);
        binding.seeks.set(key,result.name);
        if (p.explicit_elapse==='false') warn('TimeSeek updates the sampled pose without firing skipped method keys.');
        return result;
      }
      if (node.type==='AnimationNodeTimeScale' && input) {
        const child=input(0);
        const value=numeric(tree.props[join('parameters',join(path,'scale'))],1);
        if (value<0 || value>16) warn('TimeScale is limited to forward rates between 0 and 16.');
        const parameter=axes(join(path,'scale'),[path.split('/').at(-1) || 'rate'],[Math.max(0,Math.min(16,value))])[0];
        const nested=states.find(s=>s.name===child.name);
        if (!nested) return add(title,child,{timeScale:parameter});
        if (nested.timeScale) throw new Error('Chained TimeScale nodes on the same branch are unsupported.');
        nested.timeScale=parameter;
        return child;
      }
      if (node.type==='AnimationNodeOneShot' && input) {
        const base=input(0),action=input(1);
        const branch=states.find(s=>s.name===action.name);
        if (branch?.blend || branch?.blend2D || branch?.oneShot || branch?.selector || branch?.seekable) {
          throw new Error('OneShot requires a single animation or a time-scaled animation on its action input.');
        }
        if (p.fadein_curve || p.fadeout_curve) warn('OneShot custom curves use linear fade envelopes.');
        if (numeric(p.autorestart_random_delay)) warn('Random OneShot delays use a fixed repeat interval.');
        if (graph.clips.find(c=>c.name===action.clip)?.loop && p.break_loop_at_end!=='true') {
          warn('Looped OneShot inputs play for one cycle. Enable repeat for continuous retriggering.');
        }
        const seconds=(key:string,d=0)=>Math.max(0,Math.min(86400,numeric(p[key],d)));
        const prefix=join('parameters',path);
        const eventTargets:string[]|undefined=filtered ? [] : undefined;
        const shot=add(title,base,{
          layer:{mode:numeric(p.mix_mode)===1 ? 'additive' : 'override',mask:filtered ? filter(p.filters,eventTargets) : undefined},
          oneShot:{input:base.name,clip:action.clip,timeScale:branch?.timeScale,eventTargets,
            fadeIn:seconds('fadein_time'),fadeOut:seconds('fadeout_time'),
            start:numeric(tree.props[prefix+'/request'])===1 || tree.props[prefix+'/active']==='true',
            restart:p.autorestart==='true' ? seconds('autorestart_delay',1) : undefined}
        });
        binding.shots.set(prefix,shot.name);
        return shot;
      }
      if (/^AnimationNode(?:Blend|Add)[23]$/.test(node.type) && input) {
        const triple = node.type.endsWith('3');
        const additive = node.type.startsWith('AnimationNodeAdd');
        const src = [input(0),input(1)];
        if (triple) src.push(input(2));
        const parameter = scalar(join(path,additive ? 'add_amount' : 'blend_amount'),path.split('/').at(-1) || 'weight');
        const mask=filtered ? filter(p.filters) : undefined;
        return add(title,src[triple ? 1 : 0],{
          layer:additive || filtered ? {mode:additive ? 'additive':'override',mask} : undefined,
          blend:{ parameter,
          points:src.map((s,i) => ({at:i - Number(triple),clip:s.name})) } });
      }
      const plane = node.type === 'AnimationNodeBlendSpace2D';
      if (!plane && node.type !== 'AnimationNodeBlendSpace1D') throw new Error('Unsupported animation node ' + node.type + '.');
      const mode=numeric(p.blend_mode);
      if (![0,1,2].includes(mode)) throw new Error('Invalid blend mode.');
      const discrete=mode===1 ? 'reset' : mode===2 ? 'carry' : undefined;
      const points: { x:number; y:number; source:Source }[] = [];
      for (const key in p) {
        if (--work < 0) throw new Error('Oversized blend space.');
        const match = /^blend_point_(\d+)\/node$/.exec(key);
        if (!match) continue;
        if (points.length >= 32) throw new Error('Use up to 32 blend points.');
        const pos = p['blend_point_' + match[1] + '/pos'];
        const pair = plane ? tuple(pos,2) : [numeric(pos,NaN),0];
        if (!pair?.every(valid) || points.some(v => v.x === pair[0] && v.y === pair[1])) {
          throw new Error('Blend point coordinates must be valid and distinct.');
        }
        let source:Source;
        try { source = mix(resource(p[key]),join(path,match[1]),join(title,match[1])); }
        catch (e) { throw new Error('Every point needs a playable source. ' + (e as Error).message); }
        points.push({ x:pair[0],y:pair[1],source });
      }
      if (points.length < 2) throw new Error('At least two blend points are required.');
      const param = join(path,'blend_position');
      if (!plane) {
        const parameter = scalar(param,text(p.value_label) || path.split('/').at(-1) || 'blend');
        return add(title,points[0].source,{ discrete,blend:{ parameter,points:points.map(point =>
          ({at:point.x,clip:point.source.name})).sort((a,b) => a.at - b.at) } });
      }
      if (!discrete && (p.auto_triangles === 'false' || p.triangles !== undefined)) {
        warn('Custom AnimationTree triangles are rebuilt from the blend points in Game Studio.');
      }
      const start = tuple(tree.props[join('parameters',param)],2) ?? [0,0];
      const [x,y] = axes(param,[text(p.x_label) || 'blend_x',text(p.y_label) || 'blend_y'],start);
      return add(title,points[0].source,{ discrete,blend2D:{ x,y,points:points.map(v => ({x:v.x,y:v.y,clip:v.source.name})) } });
    });
  }

  function machine(node:Entry,path:string):Port {
    return limited(node,():Port => {
      binding.playback.set(join('parameters',join(path,'playback')),path ? path + '/' : '');
      const ports = new Map<string,Port>();
      for (const key in node.props) {
        if (--work < 0) throw new Error('Oversized state machine.');
        const name = /^states\/([^/]{1,128})\/node$/.exec(key)?.[1];
        if (!name || name === 'Start' || name === 'End') continue;
        const child = resource(node.props[key]);
        const location = join(path,name);
        let port:Port;
        if (child?.type === 'AnimationNodeStateMachine') port = machine(child,location);
        else {
          const state = mix(child,location,location,true);
          port = {start:state.name,exits:[state.name]};
        }
        binding.states.set(location,port.start);
        ports.set(name,port);
      }
      if (!ports.size) throw new Error('Expected named states or a direct AnimationNodeBlendSpace2D root.');
      let first:string|undefined;
      const exits = new Set<string>();
      let priority = Infinity;
      for (let i=0;i<256;i++) {
        const key = 'transitions/' + i;
        if (!node.props[key]) break;
        const edge = resource(node.props[key]);
        const from = text(node.props[key+'/from']), to = text(node.props[key+'/to']);
        const a = ports.get(from), b = ports.get(to);
        if (edge?.type !== 'AnimationNodeStateMachineTransition' || (!a && from !== 'Start') || (!b && to !== 'End')) {
          warn('Skipped a transition with a missing state or resource.');
          continue;
        }
        const p = edge.props;
        const mode = numeric(p.advance_mode,1);
        if (mode === 0) continue;
        const rank = Math.round(Math.max(0,Math.min(1e6,numeric(p.priority,1))));
        const condition = text(p.advance_condition);
        if (text(p.advance_expression)) {
          warn('Skipped an expression-based transition. Godot expressions are never executed.');
          continue;
        }
        if (!a && b) {
          if (mode === 2 && rank < priority && (!condition || tree.props['parameters/' + join(path,'conditions/' + condition)] === 'true')) {
            first = b.start;
            priority = rank;
          }
          continue;
        }
        if (!a) continue;
        if (!b) {
          for (const end of a.exits) exits.add(end);
          if (!path) warn('Root End transitions are omitted. Use a non-looping terminal clip.');
          continue;
        }
        const parameter = condition ? scalar(join(path,'conditions/' + condition),condition) : undefined;
        for (const source of a.exits) {
          if (links.length >= 256) throw new Error('Animation tree exceeds 256 transitions.');
          if (source === b.start) { warn('Skipped a self transition.'); continue; }
          links.push({ from:source,to:b.start,priority:rank,manual:mode !== 2,sync:numeric(p.switch_mode) === 1,
            fade:Math.min(60,Math.max(0,numeric(p.xfade_time))),exitTime:numeric(p.switch_mode) === 2 ? 1 : 0,
            ...(parameter ? { parameter,op:'>' as const,value:.5 } : {}) });
        }
      }
      if (!first) warn('No automatic Start edge. The first state was selected for manual playback.');
      return { start:first ?? [...ports.values()][0].start,
        exits:exits.size ? [...exits] : [...ports.values()].flatMap(port => port.exits) };
    });
  }

  const initial = root.type === 'AnimationNodeStateMachine' ? machine(root,'').start : mix(root,'',tree.name,true).name;
  guardTransitions(links);
  const next = { ...graph,states,transitions:links,parameters:Object.fromEntries(parameters) };
  if (states.some(s=>s.layer?.mode==='additive')) {
    const reset=graph.clips.find(c=>c.name==='RESET') ?? graph.clips.find(c=>c.name.endsWith('/RESET'));
    if (reset) next.reference=reset.name;
    warn(reset ? 'Additive reference uses frame zero of '+reset.name+'.' :
      'Additive layers use the imported scene transform as their reference pose.');
  }
  validateMotion(next,nodes);
  binding.initial = initial;
  Object.assign(graph,next);
  return binding;
}
