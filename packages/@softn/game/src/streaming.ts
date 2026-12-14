import type { GameNode, GameProject } from './project';

export interface StreamingSettings {
  /** Width of a square XZ cell in world units. */
  cellSize: number;
  /** Number of neighbours in each direction. */
  radius: number;
  focus?: 'camera'|'player';
}

export interface WorldCell { x:number; z:number; ids:string[] }
export type WorldLoader = (path:string, cell:Readonly<WorldCell>)=>Promise<GameNode[]>;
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

const readCell:WorldLoader=async path=>{
  const response=await fetch('./'+path);
  if(!response.ok) throw new Error('Could not read '+path);
  return response.json();
};

export interface StreamingStats {
  cells:number; loaded:number; objects:number; pending:number; errors:number;
}

export class WorldStream {
  readonly stats:StreamingStats;
  private readonly active=new Map<string,GameNode[]>();
  private readonly busy=new Set<string>();
  private readonly failed=new Set<string>();
  private readonly wanted=new Set<string>();
  private queue:string[]=[];
  private x=NaN;
  private z=NaN;
  private stopped=false;
  private waiting:Array<()=>void>=[];
  constructor(private plan:ReturnType<typeof splitWorld>,
    private enter:(nodes:GameNode[])=>void, private leave:(nodes:GameNode[])=>void,
    private validate:(nodes:GameNode[])=>void, private loader:WorldLoader=readCell) {
    this.stats={cells:plan.cells.size,loaded:0,objects:0,pending:0,errors:0};
  }

  update(px:number,pz:number) {
    const {cellSize,radius}=this.plan.core.streaming!;
    const x=Math.floor(px/cellSize), z=Math.floor(pz/cellSize);
    if(this.stopped || !Number.isFinite(x) || !Number.isFinite(z) || (x===this.x && z===this.z)) return;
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
    this.queue.length=0;
    for(let r=0;r<=radius;r++)for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++) {
      if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
      const key=(x+dx)+','+(z+dz);
      if(!this.plan.cells.has(key))continue;
      this.wanted.add(key);
      if(this.active.has(key) || this.busy.has(key) || this.failed.has(key))continue;
      const local=this.plan.local.get(key);
      if(local)this.install(key,local);
      else this.queue.push(key);
    }
    this.stats.loaded=this.active.size;
    this.pump();
  }

  private install(key:string,nodes:GameNode[]) {
    this.enter(nodes);
    this.active.set(key,nodes);
    this.stats.objects+=nodes.length;
    this.stats.loaded=this.active.size;
  }

  private pump() {
    while(!this.stopped && this.queue.length && this.busy.size<4) {
      const key=this.queue.shift()!;
      this.busy.add(key);
      void this.load(key);
    }
    this.stats.pending=this.busy.size+this.queue.length;
    if(!this.stats.pending || this.stopped)for(const done of this.waiting.splice(0))done();
  }

  private async load(key:string) {
    const cell=this.plan.cells.get(key)!;
    try {
      const nodes=await this.loader(cellPath(cell),cell);
      if(this.stopped || !this.wanted.has(key))return;
      this.validate(nodes);
      const size=this.plan.core.streaming!.cellSize;
      if(nodes.length!==cell.ids.length || nodes.some((n,i)=>n.id!==cell.ids[i] || !staticScenery(n) ||
        Math.floor(n.position[0]/size)!==cell.x || Math.floor(n.position[2]/size)!==cell.z))
        throw new Error('Cell does not match its world index.');
      this.install(key,nodes);
    } catch(error) {
      if(!this.stopped && this.wanted.has(key)){
        this.failed.add(key);
        this.stats.errors=this.failed.size;
        console.error('World cell '+key+' failed',String(error));
      }
    } finally {
      this.busy.delete(key);
      this.pump();
    }
  }

  ready():Promise<void> {
    return this.stats.pending && !this.stopped ? new Promise(resolve=>this.waiting.push(resolve)) : Promise.resolve();
  }

  retry(){
    this.failed.clear();
    this.stats.errors=0;
    this.x=NaN;
  }

  dispose() {
    this.stopped=true;
    this.queue.length=0;
    for(const nodes of this.active.values())this.leave(nodes);
    this.active.clear();
    this.pump();
  }
}
