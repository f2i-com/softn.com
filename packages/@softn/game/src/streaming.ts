import type { GameNode, GameProject } from './project';

export interface StreamingSettings {
  /** Width of a square XZ cell in world units. */
  cellSize: number;
  /** Number of neighbours in each direction. */
  radius: number;
  focus?: 'camera'|'player';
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
        !Number.isInteger(s.radius) || s.radius<1 || s.radius>8 ||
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
  return node.role==='scenery' && !node.resident && !node.body && !node.softBody && !node.navigation &&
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

const readCell:WorldLoader=async (path,_cell,signal)=>{
  const response=await fetch('./'+path,{signal});
  if(!response.ok) throw new Error('Could not read '+path);
  return response.json();
};

export interface StreamingStats {
  cells:number; loaded:number; objects:number; pending:number; errors:number;
}

/** Objects stay detached until their entire cell can be published. */
export interface CellStage {
  /** Build up to this absolute count and return how many are ready. */
  build(limit:number):number;
  attach():void;
  discard():void;
}

interface PendingCell { nodes:GameNode[]; stage?:CellStage; built:number }
const aheadLimit=128;
const sliceLimit=32;

export class WorldStream {
  readonly stats:StreamingStats;
  private readonly active=new Map<string,GameNode[]>();
  private readonly busy=new Map<string,{controller?:AbortController}>();
  private readonly failed=new Set<string>();
  // Insertion order is nearest first. Only required cells count towards ready().
  private readonly wanted=new Set<string>();
  private readonly ahead=new Set<string>();
  private readonly staged=new Map<string,PendingCell>();
  private x=NaN;
  private z=NaN;
  private px=NaN;
  private pz=NaN;
  private dx=0;
  private dz=0;
  private stopped=false;
  private waiting:Array<()=>void>=[];
  constructor(private plan:ReturnType<typeof splitWorld>,
    private prepare:(nodes:GameNode[])=>CellStage, private leave:(nodes:GameNode[])=>void,
    private validate:(nodes:GameNode[])=>void, private loader:WorldLoader=readCell) {
    this.stats={cells:plan.cells.size,loaded:0,objects:0,pending:0,errors:0};
  }

  update(px:number,pz:number) {
    const {cellSize,radius}=this.plan.core.streaming!;
    const x=Math.floor(px/cellSize), z=Math.floor(pz/cellSize);
    if(this.stopped || !Number.isFinite(x) || !Number.isFinite(z)) return;
    const initial=Number.isNaN(this.x);
    const changed=x!==this.x || z!==this.z;
    if(changed) {
      this.x=x; this.z=z;
      // Retain a one-cell apron to avoid destroying and reloading the same
      // buffers when the camera oscillates across a boundary.
      for(const [key,nodes] of this.active) {
        const cell=this.plan.cells.get(key)!;
        if(Math.max(Math.abs(cell.x-x),Math.abs(cell.z-z))<=radius+1)continue;
        this.leave(nodes);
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
    if(this.wanted.size || this.ahead.size || this.waiting.length)this.pump(initial);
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
    for(const [key,read] of this.busy)if(!this.wanted.has(key) && !this.ahead.has(key)) {
      this.busy.delete(key);
      read.controller?.abort();
    }
    for(const [key,item] of this.staged)if(!this.wanted.has(key) && (!this.ahead.has(key) || item.built>aheadLimit)) {
      item.stage?.discard();
      this.staged.delete(key);
    }
  }

  private install(key:string,nodes:GameNode[],stage:CellStage) {
    stage.attach();
    this.active.set(key,nodes);
    this.stats.objects+=nodes.length;
    this.stats.loaded=this.active.size;
    this.wanted.delete(key);
    this.staged.delete(key);
  }

  // Archive fetch can cross the ZIPP bridge synchronously. A promise on its
  // own doesn't keep several reads, parses and mesh builds out of one frame.
  // During play start only one job per update. A caller explicitly waiting
  // for the world (including startup) must make progress without a frame loop.
  private pump(initial=false) {
    const drain=this.waiting.length>0;
    const jobs=(this.wanted.size || drain) ? this.wanted : this.ahead;
    for(const key of jobs) {
      if(this.busy.has(key))continue;
      const item=this.staged.get(key);
      if(item) {
        if(jobs===this.ahead && item.stage && item.built>=Math.min(aheadLimit,item.nodes.length))continue;
        try { this.advance(key,item,drain); }
        catch(error) { this.fail(key,error); }
      } else {
        if(this.busy.size>=(jobs===this.ahead ? 1 : 4))continue;
        const read={controller:typeof AbortController==='function' ? new AbortController() : undefined};
        this.busy.set(key,read);
        void this.load(key,read).then(()=>{if(this.waiting.length)this.pump();});
      }
      if(!initial && !drain)break;
    }
    this.stats.pending=this.wanted.size;
    if(!this.stats.pending)for(const done of this.waiting.splice(0))done();
  }

  private advance(key:string,item:PendingCell,drain:boolean) {
    const {nodes}=item;
    if(!item.stage) {
      const cell=this.plan.cells.get(key)!;
      this.validate(nodes);
      const size=this.plan.core.streaming!.cellSize;
      if(nodes.length!==cell.ids.length || nodes.some((n,i)=>n.id!==cell.ids[i] || !staticScenery(n) ||
        Math.floor(n.position[0]/size)!==cell.x || Math.floor(n.position[2]/size)!==cell.z))
        throw new Error('Cell does not match its world index.');
      item.stage=this.prepare(nodes);
      if(!drain)return;
    }
    if(item.built!==nodes.length) {
      const limit=this.wanted.has(key) ? nodes.length : aheadLimit;
      item.built=item.stage.build(drain ? Infinity : Math.min(item.built+sliceLimit,limit));
      if(!drain)return;
    }
    if(this.wanted.has(key))this.install(key,nodes,item.stage);
  }

  private async load(key:string,read:{controller?:AbortController}) {
    const cell=this.plan.cells.get(key)!;
    try {
      const nodes=await this.loader(cellPath(cell),cell,read.controller?.signal);
      if(this.busy.get(key)===read)this.staged.set(key,{nodes,built:0});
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
    for(const nodes of this.active.values())this.leave(nodes);
    this.active.clear();
    this.stats.objects=this.stats.loaded=0;
    this.pump();
  }
}
