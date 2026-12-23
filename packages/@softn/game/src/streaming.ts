import type { FrameBudget } from './frame-budget';
import type { GameNode, GameProject } from './project';
import {largePolygon,PolygonPreparation} from './mesh-preparation';
import {CellDecoder,needsDecode} from './cell-json';

declare const __SOFTN_GAME_GUEST__:boolean;

export interface StreamingSettings {
  /** Width of a square XZ cell in world units. */
  cellSize: number;
  /** Number of neighbours in each direction. */
  radius: number;
  focus?: 'camera'|'player';
  /** Reuse recently visited archive cells, including the starting area. */
  cache?: boolean;
  /** Mounted games can begin play while outer scenery cells are still arriving. */
  incremental?: boolean;
  /** Spread cleanup of detached meshes over later updates. */
  incrementalUnload?: boolean;
}

export interface WorldCell { x:number; z:number; ids:string[] }
export type WorldLoader = (path:string, cell:Readonly<WorldCell>, signal?:AbortSignal)=>Promise<GameNode[]>;
export const cellPath = ({x,z}:WorldCell) => 'world/'+x+'_'+z+'.json';

export function validateWorld(project: GameProject) {
  const {streaming:s, worldCells:cells} = project;
  if ((project.autoLOD!==undefined && typeof project.autoLOD!=='boolean') ||
      (project.lodBias!==undefined && (!Number.isFinite(project.lodBias) || project.lodBias<.25 || project.lodBias>4)) ||
      (project.occlusionCulling!==undefined && typeof project.occlusionCulling!=='boolean') ||
      (s!==undefined && (!s || !Number.isFinite(s.cellSize) || s.cellSize<4 || s.cellSize>512 ||
        !Number.isInteger(s.radius) || s.radius<1 || s.radius>8 || (s.cache!==undefined && typeof s.cache!=='boolean') ||
        (s.incremental!==undefined && typeof s.incremental!=='boolean') ||
        (s.incrementalUnload!==undefined && typeof s.incrementalUnload!=='boolean') ||
        (s.focus!==undefined && s.focus!=='camera' && s.focus!=='player')))) throw new Error('Invalid world settings.');
  if (cells===undefined) return;
  if (!s || !Array.isArray(cells) || cells.length>1024) throw new Error('Invalid world index.');
  const ids=new Set(project.nodes.map(n=>n.id)), seen=new Set<string>();
  for(const cell of cells) {
    if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.z) ||
        Math.abs(cell.x)>2500 || Math.abs(cell.z)>2500 || seen.has(cellPath(cell)) ||
        !Array.isArray(cell.ids) || !cell.ids.length || cell.ids.length>512) throw new Error('Invalid world cell.');
    seen.add(cellPath(cell));
    for(const id of cell.ids) {
      if(typeof id!=='string' || !/^[\w-]{1,80}$/.test(id) || ids.has(id) || ids.size>=4096)
        throw new Error('Invalid or duplicate streamed object.');
      ids.add(id);
    }
  }
}

export function staticScenery(node:GameNode) {
  return node.role==='scenery' && !node.resident && !node.attach && !node.interaction && !node.sound && !node.body && !node.softBody && !node.navigation &&
    !node.terrain && !node.rig && !node.ragdoll && !node.particles && !node.shader &&
    !node.model?.clips.length && !node.model?.joints?.length && !node.animation?.constraints?.length;
}

/** Script-only references are explicitly pinned with node.resident. */
export function splitWorld(project:GameProject) {
  const cells=new Map<string,WorldCell>(), local=new Map<string,GameNode[]>();
  if (!project.streaming || project.worldCells) {
    for(const cell of project.worldCells ?? []) cells.set(cell.x+','+cell.z,cell);
    return {core:project,cells,local};
  }
  const pinned=new Set<string>();
  for (const n of project.nodes) {
    if(n.attach) pinned.add(n.attach);
    for(const p of n.particles?.collisions ?? []) if(p.type==='object') pinned.add(p.target);
    for(const wheel of n.body?.vehicle?.wheels ?? []) if(wheel.visual) pinned.add(wheel.visual);
    for(const pin of n.softBody?.pins ?? []) if(pin.target) pinned.add(pin.target);
    for(const rule of n.animation?.constraints ?? []) {
      if(typeof rule.target==='string') pinned.add(rule.target);
      if(typeof rule.pole==='string') pinned.add(rule.pole);
    }
    const nav=n.navigation;
    if((nav?.type==='agent'||nav?.type==='link') && nav.target) pinned.add(nav.target);
  }
  for(const n of project.graph?.nodes ?? []) if('target' in n) pinned.add(n.target);
  for(const motion of [project.motion,...(project.motionLayers ?? []).map(l=>l.graph)]) if(motion) {
    if(motion.root)pinned.add(motion.root.node);
    for(const clip of motion.clips)for(const track of clip.tracks)pinned.add(track.node);
    for(const layer of [motion.layer,...(motion.states ?? []).map(s=>s.layer)]) {
      for(const item of layer?.mask ?? [])pinned.add(item.node);
    }
  }
  const nodes:GameNode[]=[], size=project.streaming.cellSize;
  for(const node of project.nodes) {
    if(!staticScenery(node) || pinned.has(node.id)) {nodes.push(node); continue;}
    const x=Math.floor(node.position[0]/size), z=Math.floor(node.position[2]/size), key=x+','+z;
    if (!cells.has(key)) {
      cells.set(key,{x,z,ids:[]});
      local.set(key,[]);
    }
    cells.get(key)!.ids.push(node.id);
    local.get(key)!.push(node);
  }
  return {core:{...project,nodes},cells,local};
}

const readCell=async (path:string,signal?:AbortSignal)=>{
  const response=await fetch('./'+path,{signal});
  if(!response.ok) throw new Error('Could not read '+path);
  return response.text();
};

export interface StreamingStats {
  cells:number; loaded:number; objects:number; pending:number; errors:number;
  /** Reused cells since startup, offline cells and detached objects ready for reuse. */
  cacheHits:number; cachedCells:number; cachedObjects:number;
}

/** Objects stay detached until their entire cell can be published. */
export interface CellStage {
  /** Build up to this absolute count and return how many are ready. */
  build(limit:number,deadline?:number):number;
  /** Vertex and index storage for the detached meshes. */
  geometryBytes():number;
  /** One detached mesh for the next WebGPU upload, if any. */
  nextGeometry?():import('three').BufferGeometry|undefined;
  /** Prepare detached registries before publishing a large cell. */
  register?(deadline?:number):boolean;
  attach():void;
  discard():void;
}

interface PendingCell {
  nodes:GameNode[]; stage?:CellStage; built:number; source?:string; reused?:boolean;
  models?:string[];
  registering?:boolean;
  validated?:boolean;
}
const aheadLimit=128;
const sliceLimit=32;

// Keep the original text, never the editable objects that were in the scene.
// The text budget includes active cells. Only retired cells can hold a fresh
// detached copy, prepared on otherwise idle updates for a return or restart.
const sourceChars=512*1024;
const cacheCells=32, cacheObjects=256, cacheGeometry=4*1024*1024;
interface SavedCell { source:string; offline:boolean; prepared?:PendingCell; bytes:number }

class CellCache {
  private readonly entries=new Map<string,SavedCell>();
  private readonly queue=new Set<string>();
  private readonly starting=new Set<string>();
  private chars=0;
  private bytes=0;
  constructor(private stats:StreamingStats) {}

  markStart(keys:Set<string>) {
    for(const key of keys) {
      if(this.starting.size>=cacheCells/2)break;
      this.starting.add(key);
    }
  }

  remember(key:string,source:string) {
    if(source.length>sourceChars)return;
    while(this.entries.size>=cacheCells || this.chars+source.length>sourceChars) {
      // Retain the nearest spawn cells first, then recent visits.
      let oldest:string|undefined;
      for(const id of this.entries.keys()) {
        if(!this.starting.has(id)){oldest=id;break;}
        oldest??=id;
      }
      this.remove(oldest!)?.prepared?.stage?.discard();
    }
    this.entries.set(key,{source,offline:false,bytes:0});
    this.chars+=source.length;
  }

  depart(key:string) {
    const entry=this.entries.get(key);
    if(!entry)return;
    // Recency follows the last visit, even after a long stay.
    this.entries.delete(key);
    this.entries.set(key,entry);
    entry.offline=true;
    this.stats.cachedCells++;
    this.queue.add(key);
  }

  private remove(key:string) {
    const entry=this.entries.get(key);
    if(!entry)return;
    this.queue.delete(key);
    this.entries.delete(key);
    this.chars-=entry.source.length;
    this.bytes-=entry.bytes;
    if(entry.offline)this.stats.cachedCells--;
    this.stats.cachedObjects-=entry.prepared?.built ?? 0;
    return entry;
  }

  take(key:string):PendingCell|string|undefined {
    const entry=this.remove(key);
    if(!entry)return;
    return entry.prepared ?? entry.source;
  }

  ready(key:string) {
    const item=this.entries.get(key)?.prepared;
    return item && item.built===item.nodes.length;
  }

  upcomingGeometry(key:string) {
    return this.entries.get(key)?.prepared?.stage?.nextGeometry?.();
  }

  warm(prepare:(key:string,item:PendingCell)=>void,background:boolean) {
    if(!this.queue.size)return;
    const key=this.queue.values().next().value;
    if(key===undefined)return;
    const entry=this.entries.get(key)!;
    const before=entry.prepared?.built ?? 0;
    let more=false;
    try {
      // Large cells keep their source only. Model loading has its own cache
      // in the renderer and must not start a second speculative decode here.
      if(entry.source.length>32768 || (background && needsDecode(entry.source)))return;
      const item=entry.prepared ?? {nodes:JSON.parse(entry.source) as GameNode[],source:entry.source,built:0,reused:true};
      if(!entry.prepared && (item.nodes.length>aheadLimit || this.stats.cachedObjects+item.nodes.length>cacheObjects ||
        item.nodes.some(n=>n.kind==='gltf' || largePolygon(n))))return;
      entry.prepared=item;
      prepare(key,item);
      const bytes=item.stage!.geometryBytes();
      if(this.bytes-entry.bytes+bytes<=cacheGeometry) {
        this.bytes+=bytes-entry.bytes;
        entry.bytes=bytes;
        this.stats.cachedObjects+=item.built-before;
        more=item.built<item.nodes.length;
        return;
      }
    } catch {
      // A later required request repeats validation and reports actual errors.
    } finally {
      if(!more)this.queue.delete(key);
    }
    if(entry.prepared) {
      entry.prepared.stage?.discard();
      entry.prepared=undefined;
      this.stats.cachedObjects-=before;
      this.bytes-=entry.bytes;
      entry.bytes=0;
    }
  }

  dispose() {
    for(const entry of this.entries.values())entry.prepared?.stage?.discard();
    this.entries.clear();
    this.queue.clear();
    this.stats.cachedCells=this.stats.cachedObjects=0;
  }
}

export class WorldStream {
  readonly stats:StreamingStats;
  private readonly cache?:CellCache;
  private readonly active=new Map<string,GameNode[]>();
  private readonly busy=new Map<string,{controller?:AbortController}>();
  private readonly failed=new Set<string>();
  // Insertion order is nearest first. Only required cells count towards ready().
  private readonly wanted=new Set<string>();
  private readonly ahead=new Set<string>();
  private readonly staged=new Map<string,PendingCell>();
  private readonly background=typeof __SOFTN_GAME_GUEST__!=='undefined' && __SOFTN_GAME_GUEST__ &&
    typeof globalThis.setTimeout==='function' && typeof globalThis.clearTimeout==='function';
  private readonly decoding=new Map<string,{
    decoder:CellDecoder;source?:string;reused:boolean;nodes?:GameNode[];verified:number;
  }>();
  private decodeTimer?:ReturnType<typeof setTimeout>;
  private polygons?:{key:string,work:PolygonPreparation,timer?:ReturnType<typeof setTimeout>};
  private turn=0;
  private x=NaN;
  private z=NaN;
  private px=NaN;
  private pz=NaN;
  private dx=0;
  private dz=0;
  private stopped=false;
  private starting=false;
  private waiting:Array<()=>void>=[];
  constructor(private plan:ReturnType<typeof splitWorld>,
    private prepare:(nodes:GameNode[],prepared?:Map<GameNode,import('three').BufferGeometry>)=>CellStage, private leave:(nodes:GameNode[])=>void,
    private validate:(nodes:GameNode[])=>void, private loader?:WorldLoader, private budget?:FrameBudget) {
    this.stats={cells:plan.cells.size,loaded:0,objects:0,pending:0,errors:0,cacheHits:0,cachedCells:0,cachedObjects:0};
    if(!loader && plan.core.worldCells && plan.core.streaming?.cache!==false)this.cache=new CellCache(this.stats);
  }

  beginActivation() {
    if(!this.stopped && this.plan.core.worldCells)this.starting=true;
  }
  get activating() { return this.starting && this.wanted.size>0; }

  update(px:number,pz:number) {
    const {cellSize,radius}=this.plan.core.streaming!;
    const x=Math.floor(px/cellSize), z=Math.floor(pz/cellSize);
    if(this.stopped || !Number.isFinite(x) || !Number.isFinite(z)) return;
    const initial=Number.isNaN(this.x);
    const changed=x!==this.x || z!==this.z;
    if(changed) {
      this.x=x; this.z=z;
      this.turn=0;
      // Retain a one-cell apron to avoid destroying and reloading the same
      // buffers when the camera oscillates across a boundary.
      for(const [key,nodes] of this.active) {
        const cell=this.plan.cells.get(key)!;
        if(Math.max(Math.abs(cell.x-x),Math.abs(cell.z-z))<=radius+1)continue;
        this.leave(nodes);
        this.cache?.depart(key);
        this.stats.objects-=nodes.length;
        this.active.delete(key);
      }
      this.wanted.clear();
      for(let r=0;r<=radius;r++)for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++) {
        if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
        const key=(x+dx)+','+(z+dz);
        if(!this.plan.cells.has(key) || this.active.has(key) || this.failed.has(key))continue;
        const local=this.plan.local.get(key);
        if(local) {
          // Preserve synchronous updates for editable in-memory projects.
          const stage=this.prepare(local);
          try { stage.build(Infinity); this.install(key,local,stage); }
          catch(error) { stage.discard(); throw error; }
        } else this.wanted.add(key);
      }
      // Publish complete cells first. A cold corner of the same ring may
      // need many build slices before it can be made visible.
      if(this.staged.size)for(const key of [...this.wanted])if(this.staged.get(key)?.built!==this.plan.cells.get(key)!.ids.length) {
        this.wanted.delete(key);
        this.wanted.add(key);
      }
      this.stats.loaded=this.active.size;
      this.stats.pending=this.wanted.size;
      if(initial)this.cache?.markStart(this.wanted);
    }
    if(this.plan.local.size)return;

    // Read the approaching edge of the next ring during the second half
    // of a crossing. Remaining still must not drop already prepared work.
    const dx=px===this.px ? this.dx : px>this.px && px/cellSize-x>=.5 ? 1 : px<this.px && px/cellSize-x<=.5 ? -1 : 0;
    const dz=pz===this.pz ? this.dz : pz>this.pz && pz/cellSize-z>=.5 ? 1 : pz<this.pz && pz/cellSize-z<=.5 ? -1 : 0;
    this.px=px; this.pz=pz;
    if(changed || dx!==this.dx || dz!==this.dz) {
      this.dx=dx; this.dz=dz;
      this.lookAhead(radius);
      this.cancelStale();
    }
    if(!this.wanted.size)this.starting=false;
    if(!this.wanted.size && !this.waiting.length && this.budget?.predict===false)return;
    if(this.wanted.size || this.ahead.size || this.waiting.length)this.pump(initial);
    else this.cache?.warm(this.prepareReturn,this.background);
  }

  private lookAhead(radius:number) {
    this.ahead.clear();
    const {x,z,dx,dz}=this;
    if(!dx && !dz)return;
    let budget=aheadLimit;
    const include=(cx:number,cz:number)=>{
      const key=cx+','+cz, cell=this.plan.cells.get(key);
      if(!cell || this.active.has(key) || this.failed.has(key))return;
      // One large cell can still be read in advance. Only stage its first
      // slice of scenery up to the same memory limit as a row of small cells.
      const cost=Math.min(cell.ids.length,aheadLimit);
      if(cost>budget)return;
      budget-=cost;
      this.ahead.add(key);
    };
    const edge=radius+1;
    for(let i=0;i<=radius;i++) {
      if(dx) {
        include(x+dx*edge,z+i);
        if(i)include(x+dx*edge,z-i);
      }
      if(dz) {
        include(x+i,z+dz*edge);
        if(i)include(x-i,z+dz*edge);
      }
    }
    if(dx && dz)include(x+dx*edge,z+dz*edge);
  }

  private cancelStale() {
    if(this.polygons && !this.wanted.has(this.polygons.key) && !this.ahead.has(this.polygons.key))
      this.stopPolygons();
    for(const [key,item] of this.decoding)if(!this.wanted.has(key) && !this.ahead.has(key)) {
      this.decoding.delete(key);
      if(!this.stopped && item.reused && item.source) {
        this.cache?.remember(key,item.source);
        this.cache?.depart(key);
      }
    }
    this.clearIdleTimer();
    for(const [key,read] of this.busy)if(!this.wanted.has(key) && !this.ahead.has(key)) {
      this.busy.delete(key);
      read.controller?.abort();
    }
    for(const [key,item] of this.staged)if(!this.wanted.has(key) && (!this.ahead.has(key) || item.built>aheadLimit)) {
      item.stage?.discard();
      this.staged.delete(key);
      if(!this.stopped && item.reused && item.source) {
        this.cache?.remember(key,item.source);
        this.cache?.depart(key);
      }
    }
  }

  private install(key:string,nodes:GameNode[],stage:CellStage) {
    stage.attach();
    const item=this.staged.get(key);
    if(item?.source)this.cache?.remember(key,item.source);
    if(item?.reused)this.stats.cacheHits++;
    this.active.set(key,nodes);
    this.stats.objects+=nodes.length;
    this.stats.loaded=this.active.size;
    this.wanted.delete(key);
    this.staged.delete(key);
  }

  // Keep the nearest cell moving, but give short jobs a turn when a dense
  // cell would occupy the whole frame for many consecutive updates. Limit
  // both the search and partially built working set to the front of the ring.
  private requiredJobs() {
    if(this.wanted.size<2)return this.wanted;
    const jobs:string[]=[];
    const short=++this.turn%3===0;
    let first=0,least=Infinity;
    for(const key of this.wanted) {
      if(this.busy.has(key) || this.decoding.has(key) || this.polygons?.key===key)continue;
      // Read the index, never an unvalidated archive payload. Invalid
      // cells are isolated by the normal validation and retry path.
      const count=this.plan.cells.get(key)?.ids?.length ?? Infinity;
      const item=this.staged.get(key);
      const left=this.cache?.ready(key) ? 0 : item?.registering ? count : count-(item?.built ?? 0);
      // Already-built cells can appear now, regardless of whose turn it is.
      if(left<least && (short || !left)) {
        least=left;
        first=jobs.length;
      }
      jobs.push(key);
      if(jobs.length===4)break;
    }
    if(first)jobs.unshift(jobs.splice(first,1)[0]);
    return jobs;
  }

  // Archive fetch can cross the ZIPP bridge synchronously. Allow one read
  // per play update and use spare time for a second required stage. Explicit
  // ready() callers can still run without frames.
  private pump(initial=false) {
    const drain=this.waiting.length>0;
    const required=!drain && !!this.budget && !!this.wanted.size;
    const jobs=required ? this.requiredJobs() : ((this.wanted.size || drain) ? this.wanted : this.ahead);
    const activating=!drain && this.activating;
    const deadline=activating || required ? Math.min(performance.now()+2,this.budget?.requiredDeadline ?? Infinity) : 0;
    const before=this.stats.objects, loaded=this.active.size;
    let steps=0,reading=false,remaining=sliceLimit;
    for(const key of jobs) {
      if(this.busy.has(key) || (!drain && this.polygons?.key===key) || (required && !this.wanted.has(key)))continue;
      if(this.decoding.has(key)) {
        if(!drain)continue;
        this.decode(key,true);
        if(!this.staged.has(key))continue;
      }
      let item=this.staged.get(key);
      if(!item && this.cache) {
        // Direction can change before the leading edge becomes required.
        // Leave a fully warm copy in its slot until actual activation.
        if(jobs===this.ahead && this.cache.ready(key))continue;
        if(!drain && this.decoding.size>=4 && !this.cache.ready(key))continue;
        const cached=this.cache.take(key);
        if(typeof cached==='string') {
          try {
            this.readText(key,cached,true);
            item=this.staged.get(key);
            if(!item)continue;
          } catch(error) {this.fail(key,error);continue;}
        } else if(cached)this.staged.set(key,item=cached);
      }
      if(item) {
        if(jobs===this.ahead && item.stage && item.built>=Math.min(aheadLimit,item.nodes.length))continue;
        try {
          const validating=!item.stage,built=item.built;
          this.advance(key,item,drain,remaining);
          // Validation and the first build may share a frame. Publication
          // still waits for another update, even with a coarse timer.
          if(required && !steps && validating && item.stage && performance.now()<deadline) {
            this.advance(key,item,false,remaining);
            steps++;
          }
          if(required) {
            remaining-=item.built-built;
            if(remaining<=0)break;
          }
        }
        catch(error) { this.fail(key,error); }
      } else {
        if((reading && required && !activating) || this.busy.size+(drain ? 0 : this.decoding.size)>=(jobs===this.ahead ? 1 : 4))continue;
        reading=true;
        const read={controller:typeof AbortController==='function' ? new AbortController() : undefined};
        this.busy.set(key,read);
        void this.load(key,read).then(()=>{if(this.waiting.length)this.pump();});
      }
      if(activating) {
        // Cached cells can attach almost instantly on the CPU, but they
        // still need fresh draw buffers. Yield after restoring one, even
        // when the CPU deadline would allow another complete cell.
        if((item?.reused && this.active.size>loaded) || ++steps>=4 ||
           this.active.size-loaded>=2 || this.stats.objects-before>=sliceLimit ||
           performance.now()>=deadline)break;
      } else if(required) {
        if(this.active.size>loaded || ++steps>=2 || performance.now()>=deadline)break;
      } else if(!initial && !drain){this.stats.pending=this.wanted.size;return;}
    }
    this.stats.pending=this.wanted.size;
    if(!this.stats.pending)this.starting=false;
    if(!this.stats.pending)for(const done of this.waiting.splice(0))done();
    if(!drain && jobs===this.ahead && this.budget?.predict!==false)this.cache?.warm(this.prepareReturn,this.background);
  }

  private checkIndex(key:string,nodes:GameNode[]) {
    const cell=this.plan.cells.get(key)!;
    const size=this.plan.core.streaming!.cellSize;
    if(nodes.length!==cell.ids.length || nodes.some((n,i)=>n.id!==cell.ids[i] || !staticScenery(n) ||
      Math.floor(n.position[0]/size)!==cell.x || Math.floor(n.position[2]/size)!==cell.z))
      throw new Error('Cell does not match its world index.');
  }

  private readonly prepareReturn=(key:string,item:PendingCell)=>this.advance(key,item,false);

  // Called at draw time so a superseded cell can never issue a stale upload.
  // Warm returns skip staging. Keep them in the cache until activation so
  // changing direction can't evict them just to get an upload hint.
  upcomingGeometry() {
    for(const item of this.staged.values()) {
      const geometry=item.stage?.nextGeometry?.();
      if(geometry)return geometry;
    }
    if(this.cache)for(const key of this.ahead) {
      const geometry=this.cache.upcomingGeometry(key);
      if(geometry)return geometry;
    }
  }

  /** At most one archive hint per update. Direction changes drop stale work
   * with its staged cell. Required cells take priority over speculation. */
  upcomingModel() {
    if(this.cache && !this.wanted.size)for(const key of this.ahead) {
      const models=this.staged.get(key)?.models;
      if(models?.length)return models.shift();
    }
  }

  private advance(key:string,item:PendingCell,drain:boolean,remaining=sliceLimit) {
    const {nodes}=item;
    const resumed=!!item.stage;
    if(!item.stage) {
      // An explicit ready() must settle even when the timer clock is paused.
      if(drain && this.polygons?.key===key)this.stopPolygons();
      if(!drain && this.background && nodes.some(largePolygon)) {
        if(!this.wanted.has(key) && nodes.length>aheadLimit)return;
        if(this.polygons && !this.wanted.has(this.polygons.key) && this.wanted.has(key))this.stopPolygons();
        if(!this.polygons) {
          this.checkIndex(key,nodes);
          this.polygons={key,work:new PolygonPreparation(nodes)};
          this.polygons.timer=globalThis.setTimeout(this.buildPolygons,0);
        }
        return;
      }
      item.stage=this.startStage(key,item);
      if(!drain)return;
    }
    if(item.built!==nodes.length) {
      const required=this.wanted.has(key);
      const limit=required ? nodes.length : aheadLimit;
      item.built=item.stage.build(drain ? Infinity : Math.min(item.built+remaining,limit),
        required ? this.budget?.requiredDeadline : this.budget?.deadline);
      if(!drain)return;
    }
    if(this.wanted.has(key)){
      if(item.stage.register && !item.stage.register(drain ? Infinity : this.budget?.requiredDeadline)) {
        item.registering=true;
        return;
      }
      // The editor can change the index between build slices.
      if(resumed)this.checkIndex(key,nodes);
      this.install(key,nodes,item.stage);
    }
  }

  private startStage(key:string,item:PendingCell,work?:PolygonPreparation) {
    const {nodes}=item;
    if(work)work.validate(()=>this.validate(nodes));
    else if(!item.validated)this.validate(nodes);
    this.checkIndex(key,nodes);
    if(this.cache && this.ahead.has(key)) {
      for(const node of nodes)if(node.model && !node.model.source) {
        const id=node.model.archiveId ?? node.id;
        const models=item.models??=[];
        if(!models.includes(id))models.push(id);
        if(models.length===4)break;
      }
    }
    return this.prepare(nodes,work?.geometries);
  }

  // One scratch owner per stream. Only detached geometry is completed on
  // timers. Live scene attachment remains a frame-scheduled, atomic action.
  private readonly buildPolygons=()=>{
    const task=this.polygons;
    if(!task)return;
    const {key,work}=task;
    task.timer=undefined;
    const item=this.staged.get(key);
    if(!item || this.stopped)return this.stopPolygons();
    try {
      const deadline=performance.now()+(this.budget?.milliseconds ?? 2);
      for(let i=0;i<32;i++) {
        if(work.step()) {
          item.stage=this.startStage(key,item,work);
          this.polygons=undefined;
          return;
        }
        if(performance.now()>=deadline)break;
      }
      task.timer=globalThis.setTimeout(this.buildPolygons,0);
    } catch(error) {
      this.stopPolygons();
      this.fail(key,error);
    }
  };

  private stopPolygons() {
    if(!this.polygons)return;
    if(this.polygons.timer!==undefined)globalThis.clearTimeout(this.polygons.timer);
    this.polygons.work.dispose();
    this.polygons=undefined;
  }

  private readText(key:string,text:string,reused=false) {
    const source=this.cache && text.length<=sourceChars ? text : undefined;
    const count=this.plan.cells.get(key)!.ids.length;
    if(!this.background || this.waiting.length || (!needsDecode(text) && count<64)) {
      this.staged.set(key,{nodes:JSON.parse(text),built:0,source,reused});
      return;
    }
    this.decoding.set(key,{decoder:new CellDecoder(text,count),source,reused,verified:0});
    this.scheduleDecode();
  }

  private scheduleDecode() {
    if(this.decodeTimer===undefined && this.decoding.size)
      this.decodeTimer=globalThis.setTimeout(this.decodeNext,0);
  }

  private clearIdleTimer() {
    if(!this.decoding.size && this.decodeTimer!==undefined) {
      globalThis.clearTimeout(this.decodeTimer);
      this.decodeTimer=undefined;
    }
  }

  // One queue per world keeps simultaneous responses from multiplying the
  // background allowance. A required read always preempts a speculative one.
  private readonly decodeNext=()=>{
    this.decodeTimer=undefined;
    let next:string|undefined;
    for(const key of this.decoding.keys()) {
      if(this.wanted.has(key)){next=key;break;}
      next??=key;
    }
    if(next!==undefined)this.decode(next,false);
    this.scheduleDecode();
  };

  private decode(key:string,drain:boolean) {
    const task=this.decoding.get(key)!;
    const {decoder,source,reused}=task;
    const deadline=drain ? Infinity : performance.now()+(this.budget?.milliseconds ?? 2);
    try {
      let remaining=16;
      for(;;) {
        if(!task.nodes) {
          const nodes=decoder.step();
          if(nodes) {
            // Plain scenery has no cross-object relationships or resource
            // totals. Validate in groups, then check the full ordered index
            // at staging and publication, including IDs across group edges.
            if(nodes.length<64 || nodes.some(n=>!staticScenery(n) || n.mesh!==undefined ||
               n.model!==undefined || n.prefab!==undefined || n.modifiers!==undefined)) {
              this.staged.set(key,{nodes,built:0,source,reused});
              break;
            }
            task.nodes=nodes;
          }
        } else {
          const nodes=task.nodes;
          const end=Math.min(nodes.length,task.verified+16);
          this.validate(nodes.slice(task.verified,end));
          task.verified=end;
          if(end===nodes.length) {
            this.staged.set(key,{nodes,built:0,source,reused,validated:true});
            break;
          }
        }
        if(!drain && (--remaining===0 || performance.now()>=deadline))return;
      }
    } catch(error) {
      this.fail(key,error);
    }
    this.decoding.delete(key);
    this.clearIdleTimer();
  }

  private async load(key:string,read:{controller?:AbortController}) {
    const cell=this.plan.cells.get(key)!;
    try {
      const path=cellPath(cell), signal=read.controller?.signal;
      if(this.loader) {
        // Loaders may reuse their own buffers between requests. Keep both
        // the index and the staged/live nodes independent of those buffers.
        const result=await this.loader(path,{...cell,ids:cell.ids.slice()},signal);
        if(this.busy.get(key)!==read)return;
        if(!Array.isArray(result) || result.length!==cell.ids.length)
          throw new Error('Cell does not match its world index.');
        const nodes=typeof structuredClone==='function' ? structuredClone(result) : JSON.parse(JSON.stringify(result));
        this.staged.set(key,{nodes,built:0});
      } else {
        const text=await readCell(path,signal);
        if(this.busy.get(key)!==read)return;
        this.readText(key,text);
      }
    } catch(error) {
      if(this.busy.get(key)===read)this.fail(key,error);
    } finally {
      if(this.busy.get(key)===read)this.busy.delete(key);
    }
  }

  private fail(key:string,error:unknown) {
    this.staged.get(key)?.stage?.discard();
    this.staged.delete(key);
    // A speculative miss must not poison a later required read.
    this.ahead.delete(key);
    if(this.wanted.delete(key)) {
      this.failed.add(key);
      this.stats.pending=this.wanted.size;
      this.stats.errors=this.failed.size;
      console.error('World cell '+key+' failed',String(error));
    }
  }

  ready():Promise<void> {
    if(!this.wanted.size || this.stopped)return Promise.resolve();
    return new Promise(resolve=>{
      this.waiting.push(resolve);
      this.pump();
    });
  }

  retry(){
    this.failed.clear();
    this.stats.errors=0;
    this.x=NaN;
  }

  dispose() {
    this.stopped=true;
    this.wanted.clear();
    this.ahead.clear();
    this.cancelStale();
    this.cache?.dispose();
    for(const nodes of this.active.values())this.leave(nodes);
    this.active.clear();
    this.stats.objects=this.stats.loaded=0;
    this.pump();
  }
}
