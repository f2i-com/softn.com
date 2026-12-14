import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import type { GameNode, MotionClip, MotionGraph, MotionKey, Vec3 } from '@softn/game';
import { transform } from './geometry';
import { curveFor, sample, type Curve } from './animationCurve';
import { compileTree, type TreeBinding } from './animationTree';
import { methodKeys, trackFilter, timelineMarkers } from './animationLayer';
import { bakeBones,boneTarget,type BoneTracks } from './animationBones';
import { numeric, unquote, type Entry, type Props, type readProject, type Warn } from './text';

type Document = ReturnType<typeof readProject>;

function resolve(base: string, path: string) {
  const parts = base ? base.split('/') : [];
  for (const piece of path.split('/')) {
    if (piece === '..') {
      if (!parts.pop()) return;
    } else if (piece && piece !== '.') parts.push(piece);
  }
  return parts.join('/');
}

function pathOf(value: Props[string]) {
  if (typeof value === 'string') return /^NodePath\("([^"]*)"\)$/.exec(value)?.[1];
}

function localMatrix(rest: Matrix4, curves: Curve[], time: number) {
  const pos = new Vector3(), rot = new Quaternion(), scale = new Vector3();
  rest.decompose(pos, rot, scale);
  for (const curve of curves) {
    const { field, axis } = curve;
    if (field === 'visible') continue;
    const value = sample(curve,time);
    if (field === 'position' || field === 'scale') {
      const v = field === 'position' ? pos : scale;
      if (axis) v[axis] = value[0];
      else v.fromArray(value);
    } else if (field === 'quaternion') rot.fromArray(value).normalize();
    else {
      const e = new Euler().setFromQuaternion(rot,'YXZ');
      const v = field === 'rotation_degrees' ? value.map(MathUtils.degToRad) : value;
      if (axis) e[axis] = v[0];
      else e.set(v[0],v[1],v[2]);
      rot.setFromEuler(e);
    }
  }
  return new Matrix4().compose(pos,rot,scale);
}

// Scene import flattens hierarchies into independent Studio objects. Bake
// animation through the same parent chain, retaining primitive dimensions,
// imported model offsets and the orientation of legacy capsules.
function bake(clip: MotionClip, entries: Document['entries'], visuals: Map<Entry,GameNode[]>,
              curves: Map<Entry,Curve[]>, budget: { keys: number; work: number },hasReference:boolean) {
  for (const [entry,nodes] of visuals) {
    const chain: Entry[] = [];
    for (let item: Entry | undefined = entry; item; item = item.parent === undefined ? undefined : entries.get(item.parent)) {
      if (chain.length >= 128) throw new Error('animation hierarchy exceeds 128 levels');
      chain.unshift(item);
    }
    const active = chain.flatMap(item => curves.get(item) ?? []);
    if (!active.length) continue;
    const step = active.every(c => c.step);
    const points = new Set<number>([0,clip.duration]);
    for (const c of active) {
      if ((budget.work -= c.times.length) < 0) throw new Error('animation sampling budget exceeded');
      for (let i = 0; i < c.times.length; i++) {
        const time = c.times[i];
        if (time < 0) continue;
        if (time <= clip.duration) points.add(time);
        if (i === 0) continue;
        const start = Math.max(0,c.times[i-1]), end = Math.min(clip.duration,time);
        if (end <= start) continue;
        // A discrete channel may share a transform with continuous keys.
        // Hold it until just before its next authored value.
        if ((c.step && !step && c.field !== 'visible') || c.transitions[i-1] === 0) {
          points.add(end - Math.min(1e-6,(end-start)/2));
        }
        let n = !c.step && (c.bezier || c.cubic || c.transitions[i-1] !== 1)
          ? MathUtils.clamp(Math.ceil((end-start)*30),8,96) : 1;
        // A rotating parent moves its children along arcs. Intermediate
        // samples preserve those paths between authored quaternion keys.
        if (!c.step && (c.field === 'quaternion' || c.field.startsWith('rotation'))) {
          const a = c.values[i - 1], b = c.values[i];
          const angle = c.field === 'quaternion' ? new Quaternion(...a).normalize().angleTo(new Quaternion(...b).normalize()) :
            Math.max(...a.map((v,j) => Math.abs(v - b[j]))) * (c.field === 'rotation' ? 1 : Math.PI / 180);
          n = Math.max(n,Math.min(64, Math.ceil(angle * 6)));
        }
        for (let j = 1; j < n; j++) points.add(MathUtils.lerp(start,end,j / n));
        if (points.size > budget.keys) throw new Error('animation key budget exceeded');
      }
    }
    if ((budget.keys -= points.size * nodes.length) < 0 || clip.tracks.length + nodes.length > 128 ||
        (budget.work -= points.size * (active.length + chain.length)) < 0) throw new Error('animation sampling budget exceeded');
    const times = [...points].sort((a,b) => a - b);
    const transforms = chain.map(item => ({ item, rest: transform(item.props), channels: curves.get(item) }));
    const rest = new Matrix4();
    for (const { item, rest: local } of transforms) {
      if (item.props.top_level === 'true') rest.identity();
      rest.multiply(local);
    }
    if (Math.abs(rest.determinant()) < 1e-12) throw new Error('singular rest transform');
    rest.invert();
    const hasVisibility = active.some(c => c.field === 'visible');
    const hasPose = active.some(c => c.field !== 'visible');
    for (const node of nodes) {
      const offset = rest.clone().multiply(new Matrix4().compose(new Vector3(...node.position),
        new Quaternion().setFromEuler(new Euler(...node.rotation.map(MathUtils.degToRad))), new Vector3(...node.scale)));
      const keys = times.map((time): MotionKey => {
        const world = new Matrix4();
        let visible = true;
        for (const { item, rest, channels } of transforms) {
          const visibility = channels?.find(c => c.field === 'visible');
          visible &&= visibility ? !!sample(visibility,time)[0] : item.props.visible !== 'false';
          if (item.props.top_level === 'true') world.identity();
          world.multiply(channels ? localMatrix(rest,channels,time) : rest);
        }
        const key: MotionKey = { time };
        if (hasVisibility) key.visible = visible;
        if (step) key.step = true;
        if (hasPose) {
          const p = new Vector3(), q = new Quaternion(), s = new Vector3();
          world.multiply(offset).decompose(p,q,s);
          const e = new Euler().setFromQuaternion(q.normalize());
          key.position = p.toArray();
          key.rotation = [e.x,e.y,e.z].map(MathUtils.radToDeg) as Vec3;
          key.scale = s.toArray();
          if ([...key.position,...key.rotation,...key.scale].some(v => !Number.isFinite(v) || Math.abs(v) > 1e6)) {
            throw new Error('out-of-range animated transform');
          }
        }
        return key;
      });
      // Drop unchanged transform channels so a different player's tracks
      // (or gameplay script) can independently drive them.
      for (const field of ['position','rotation','scale'] as const) {
        // A channel equal to the scene transform can still have a non-zero
        // additive offset when the Godot RESET pose differs from that scene.
        if (hasReference && active.some(c=>c.field===field ||
            field==='rotation' && (c.field==='quaternion' || c.field==='rotation_degrees'))) continue;
        if (keys.every(k => !k[field] || k[field].every((v,i) => Math.abs(v-node[field][i]) < 1e-8))) {
          for (const key of keys) delete key[field];
        }
      }
      clip.tracks.push({ node: node.id, keys });
    }
  }
}

export function importAnimations(document: Document, visuals: Map<Entry,GameNode[]>, warn: Warn) {
  const players = [...document.entries].filter(([,entry]) => entry.type === 'AnimationPlayer');
  const budget = { keys:65536, work:2_000_000, text:16_000_000 };
  const playerIds = new Map<Entry,string>();
  const graphs = new Map<Entry,MotionGraph>();
  let motion: MotionGraph | undefined;
  const layers: { id:string; name:string; graph:MotionGraph }[] = [];
  const animated = new Set<string>();
  if (players.length > 16) warn('Only the first 16 AnimationPlayers were imported.');
  for (const [path,entry] of players.slice(0,16)) {
    const graph = readPlayer(document,path,entry,visuals,warn,budget);
    if (!graph) { warn('No usable clips on AnimationPlayer ' + entry.name + '.'); continue; }
    const id = motion ? 'player-' + (layers.length + 2) : '';
    playerIds.set(entry,id);
    graphs.set(entry,graph);
    if (!motion) motion = graph;
    else layers.push({ id, name:path.slice(-128).trim() || id, graph });
    const targets = new Set(graph.clips.flatMap(c => c.tracks.map(t => t.node)));
    for (const node of targets) {
      if (animated.has(node)) warn('Multiple AnimationPlayers affect the same object. Game Studio applies layers in scene order.');
      animated.add(node);
    }
  }
  const trees = attachBlendTrees(document,graphs,playerIds,visuals,warn);
  const markers = [...graphs.values()].flatMap(g=>g.clips.flatMap(c=>c.events ?? [])).filter(e=>e.target!==undefined);
  return { motion, layers, playerIds, trees, markers };
}

// AnimationTree targets a player by NodePath, not by sibling order. Resolve
// it after all libraries and scene instances have supplied their clips.
function attachBlendTrees({ entries,resource }: Document, graphs: Map<Entry,MotionGraph>, playerIds:Map<Entry,string>,
                          visuals:Map<Entry,GameNode[]>,warn: Warn) {
  const nodes=[...visuals.values()].flat();
  const active = new Set<MotionGraph>();
  const trees = new Map<Entry,TreeBinding>();
  let remaining = 128;
  for (const [path,tree] of entries) {
    if (tree.type !== 'AnimationTree') continue;
    if (--remaining < 0) { warn('Skipped AnimationTrees after the first 128.'); break; }
    const p = tree.props;
    const link = pathOf(p.anim_player);
    const target = link && resolve(path,link);
    const player = target ? entries.get(target) : undefined;
    const graph = player && graphs.get(player);
    const root = resource(p.tree_root);
    try {
      if (!graph || !player) throw new Error('Missing AnimationPlayer or playable clips.');
      if (!root) throw new Error('Missing tree root.');
      const base=resolve(target!,pathOf(player.props.root_node) ?? '..')!;
      const binding = compileTree(tree,root,graph,playerIds.get(player)!,resource,nodes,warn,
        (filters,targets)=>trackFilter(filters,key=>resolve(base,key),visuals,entries,warn,targets));
      trees.set(tree,binding);
      if (p.active !== 'false') {
        if (active.has(graph)) warn('Only the first active AnimationTree starts on each player.');
        else {
          active.add(graph);
          graph.current = binding.initial;
          graph.playing = true;
        }
      }
      warn(graph.states?.some(s=>s.oneShot || s.timeScale || s.selector || s.seekable || s.discrete) ?
        'Switched inputs, one-shots, TimeSeek and TimeScale use independent clocks. Other blends share the cycle clip phase.' :
        'AnimationTree mixes use a shared normalized phase. The cycle clip controls duration.');
    } catch (e) { warn('Skipped AnimationTree ' + tree.name + '. ' + (e as Error).message); }
  }
  return trees;
}

function readPlayer({ entries,resource }: Document, playerPath: string, player: Entry, visuals: Map<Entry,GameNode[]>,
                    warn: Warn, budget: { keys:number;work:number;text:number }): MotionGraph | undefined {
  const base = resolve(playerPath,pathOf(player.props.root_node) ?? '..');
  if (base === undefined) { warn('Missing AnimationPlayer root.'); return; }
  const animations = new Map<string,Entry>();
  let lookups = 4096;
  for (const [key,ref] of Object.entries(player.props)) {
    if (!/^(libraries|anims)\//.test(key)) continue;
    if (--lookups < 0) { warn('Animation library lookup budget exceeded.'); break; }
    const entry = resource(ref);
    if (!entry) continue;
    if (key.startsWith('anims/')) animations.set(key.slice(6),entry);
    else if (entry.type === 'AnimationLibrary') {
      const library = key.slice(10);
      for (const [path,value] of Object.entries(entry.props)) {
        if (--lookups < 0 || animations.size > 128) break;
        if (!path.startsWith('_data/')) continue;
        const animation = resource(value);
        if (animation) animations.set((library ? library + '/' : '') + path.slice(6),animation);
      }
    }
    if (animations.size > 128) { warn('The first 128 animation clips were considered.'); break; }
  }
  const clips: MotionClip[] = [];
  const hasReference=[...animations.keys()].some(name=>name==='RESET' || name.endsWith('/RESET'));
  for (const [name,entry] of [...animations].slice(0,128)) {
    const p = entry.props, duration = numeric(p.length,1);
    if (entry.type !== 'Animation' || !name.trim() || name.length > 128 || duration < .00001 || duration > 86400) {
      warn('Skipped an invalid animation or clip length.');
      continue;
    }
    const clip: MotionClip = { name, duration, tracks:[], loop:numeric(p.loop_mode) !== 0 || p.loop === 'true' };
    const pingPong = numeric(p.loop_mode) === 2;
    const curves = new Map<Entry,Curve[]>();
    const bones:BoneTracks=new Map();
    if (p.markers!==undefined) {
      try {
        const markers=timelineMarkers(p.markers,duration);
        if ((budget.keys-=markers.length)<0) throw new Error('Too many animation markers');
        clip.events=markers;
      } catch { warn('Skipped invalid timeline markers on '+name+'.'); }
    }
    try {
      let count = 0;
      for (const key of Object.keys(p)) {
        if (!/^tracks\/\d+\/type$/.test(key)) continue;
        const prefix = key.slice(0,-4);
        if (p[prefix + 'enabled'] === 'false') continue;
        if (++count > 512) throw new Error('more than 512 channels');
        const keys = p[prefix + 'keys'];
        if (typeof keys === 'string' && (budget.text -= keys.length) < 0) throw new Error('oversized animation data');
        const [path,property,axis] = pathOf(p[prefix + 'path'])?.split(':') ?? [];
        const target = path === undefined ? undefined : resolve(base,path);
        const node = target !== undefined && entries.get(target);
        if (target!==undefined && property && /^(position|rotation|scale)_3d$/.test(unquote(String(p[key])))) {
          const joint=boneTarget(target,property,visuals,entries);
          const curve=joint && curveFor(p,prefix,'','',duration,clip.loop === true && !pingPong,warn);
          if (joint && curve) {
            if (!bones.has(joint.node)) bones.set(joint.node,new Map());
            const tracks=bones.get(joint.node)!;
            if (!tracks.has(joint.index)) tracks.set(joint.index,[]);
            tracks.get(joint.index)!.push(curve);
          } else warn('No unique glTF bone or compatible keys for '+path+':'+property+'.');
          continue;
        }
        if (unquote(String(p[key]))==='method' && node) {
          try {
            const markers=methodKeys(keys,target!,duration);
            if ((clip.events?.length ?? 0)+markers.length>256 || (budget.keys-=markers.length)<0) {
              throw new Error('Too many animation events');
            }
            (clip.events ??= []).push(...markers);
          } catch (e) { warn('Skipped animation method track in '+name+'. '+(e as Error).message); }
          continue;
        }
        const curve = node && curveFor(p,prefix,property,axis,duration,clip.loop === true && !pingPong,warn);
        if (!node || !curve) { warn('Skipped unsupported animation tracks or targets in ' + name + '.'); continue; }
        if (!curves.has(node)) curves.set(node,[]);
        const channels = curves.get(node)!;
        // A Godot 3 transform key combines position, quaternion and scale.
        if (curve.field === 'transform') {
          for (const [field,start,end] of [['position',0,3],['quaternion',3,7],['scale',7,10]] as const) {
            channels.push({ ...curve,field,values:curve.values.map(v => v.slice(start,end)) });
          }
        } else channels.push(curve);
      }
      if (curves.size) bake(clip,entries,visuals,curves,budget,hasReference);
      bakeBones(clip,bones,budget,pingPong);
      if (pingPong) {
        if (duration > 43200) throw new Error('ping-pong cycle exceeds 24 hours');
        // The editable Studio loop contains both legs of a ping-pong cycle.
        for (const track of clip.tracks) {
          const keys = track.keys;
          if (!keys.length) continue;
          const end = keys.length - 1;
          if ((budget.keys -= end) < 0) throw new Error('ping-pong key budget exceeded');
          for (let i = end - 1; i >= 0; i--) {
            const key = keys[i];
            const time = 2*duration-key.time;
            if (key.visible !== keys[i+1].visible || key.step) {
              if (--budget.keys < 0) throw new Error('ping-pong key budget exceeded');
              const after = 2*duration-keys[i+1].time;
              const at = after + Math.min(1e-6,(time-after)*.5);
              if (at > after && at < time) {
                keys.push({ ...(key.step ? key : keys[i+1]),visible:key.visible,time:at });
              }
            }
            if (time > keys[keys.length-1].time) keys.push({ ...key,time });
          }
        }
        const back=clip.events?.filter(e=>e.time>0 && e.time<duration).map(e=>({...e,time:2*duration-e.time}));
        if (back?.length && clip.events) {
          if (back.length+clip.events.length>256 || (budget.keys-=back.length)<0) {
            warn('Skipped return-leg animation events above the marker limit.');
          } else clip.events.push(...back);
        }
        clip.duration *= 2;
        warn('Ping-pong clips contain both directions. Their playback clock spans a full round trip.');
      }
      clip.events?.sort((a,b)=>a.time-b.time);
      if (clip.tracks.length || clip.events?.length) clips.push(clip);
      else warn('No visible animation targets for ' + name + '.');
    } catch (error) { warn('Skipped animation ' + name + '. ' + String(error)); }
  }
  if (!clips.length) return;
  const autoplay = unquote(String(player.props.autoplay ?? '').replace(/^&/,''));
  const auto = clips.find(c => c.name === autoplay);
  const first = auto ?? clips.find(c => c.name !== 'RESET') ?? clips[0];
  return { clips, current:first.name, playing:!!auto && player.props.active !== 'false',
    speed:MathUtils.clamp(numeric(player.props.speed_scale ?? player.props.playback_speed,1),0,16) };
}
