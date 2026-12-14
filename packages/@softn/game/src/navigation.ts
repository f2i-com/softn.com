import type { Object3D } from 'three';
import type { GameNode, GameProject, Vec3 } from './project';
import { bakeNavigationMesh, navigationDefaults, navigationCell, navCenter, type NavigationMesh } from './navigation-mesh';

declare const __SOFTN_GAME_GUEST__:boolean;
export interface AgentOptions { speed?:number; offset?:number; facePath?:boolean }
interface Agent {
  target:string|Vec3; options:AgentOptions; path:Vec3[]; index:number;
  goal:number; revision:number; status:'moving'|'blocked'|'arrived';
}
type Block={node:GameNode; object?:Object3D; last:number[]};
const valid=(p:Vec3)=>Array.isArray(p) && p.length===3 && p.every(Number.isFinite);

/** A* over adjacent polygons. The line test visits both cells at a corner,
 * so pulling a path taut cannot tunnel between diagonally touching walls. */
function route(m:NavigationMesh,blocked:Uint8Array,limit:number,from:number,to:number):number[] {
  const {cols,heights}=m;
  if(from<0 || to<0 || blocked[from] || blocked[to] || heights[from]==null || heights[to]==null)return [];
  if(from===to)return [from];
  const row=(i:number)=>Math.floor(i/cols)%m.rows;
  const edge=(i:number,j:number)=>heights[j]!=null && !blocked[j] &&
    (m.edges ? m.edges[i].includes(j) : !((m.seams?.[Math.min(i,j)] ?? 0)&(row(i)===row(j)?1:2)) &&
    Math.abs(heights[i]!-heights[j]!)<=limit+.0001);
  const visible=(start:number,end:number)=>{
    if(Math.floor(start/(cols*m.rows))!==Math.floor(end/(cols*m.rows)))return false;
    const dx=end%cols-start%cols,dz=row(end)-row(start);
    const nx=Math.abs(dx),nz=Math.abs(dz),sx=Math.sign(dx),sz=Math.sign(dz)*cols;
    let at=start;
    for(let x=0,z=0;x<nx || z<nz;){
      const d=(1+2*x)*nz-(1+2*z)*nx;
      if(d<=0 && !edge(at,at+sx) || d>=0 && !edge(at,at+sz))return false;
      if(d===0) {
        if(!edge(at+sx,at+sx+sz) || !edge(at+sz,at+sx+sz))return false;
        const mid=(heights[at]!+heights[at+sx+sz]!)/2;
        if(heights[at+sx]!>mid+.04 || heights[at+sz]!>mid+.04)return false;
      }
      if(d<=0){x++;at+=sx;}
      if(d>=0){z++;at+=sz;}
      // Retain a waypoint on changes of grade or the agent would cut through hills.
      const expected=heights[start]!+(heights[end]!-heights[start]!)*(x+z)/(nx+nz);
      if(Math.abs(expected-heights[at]!)>.04)return false;
    }
    return true;
  };
  if(visible(from,to))return [from,to];
  const cost=new Float64Array(heights.length).fill(Infinity);
  const prev=new Int32Array(heights.length);
  const closed=new Uint8Array(heights.length);
  const queue:{cell:number;f:number}[]=[];
  function push(i:number,g:number,parent:number) {
    cost[i]=g;prev[i]=parent;
    const h=Math.hypot(i%cols-to%cols,row(i)-row(to),(heights[i]!-heights[to]!)/m.cell);
    const entry={cell:i,f:g+h};
    let index=queue.length;
    while(index>0){
      const before=(index-1)>>1;
      if(queue[before].f<=entry.f)break;
      queue[index]=queue[before];index=before;
    }
    queue[index]=entry;
  }
  push(from,0,-1);
  while(queue.length) {
    const i=queue[0].cell,tail=queue.pop()!;
    if(i===to)break;
    if(queue.length) {
      let index=0;
      while(index*2+1<queue.length){
        let child=index*2+1;
        if(child+1<queue.length && queue[child+1].f<queue[child].f)child++;
        if(queue[child].f>=tail.f)break;
        queue[index]=queue[child];index=child;
      }
      queue[index]=tail;
    }
    if(closed[i])continue;
    closed[i]=1;
    for(const j of m.edges?.[i] ?? [i+cols,i-cols,i-1,i+1]) {
      if(closed[j] || !edge(i,j) || !m.edges && Math.abs(j%cols-i%cols)+Math.abs(row(j)-row(i))!==1)continue;
      const next=cost[i]+Math.hypot(i%cols-j%cols,row(i)-row(j),(heights[j]!-heights[i]!)/m.cell);
      if(next<cost[j])push(j,next,i);
    }
  }
  if(cost[to]===Infinity)return [];
  const cells=[];
  for(let i=to;i!==-1;i=prev[i])cells.push(i);
  cells.reverse();
  const result=[from];
  for(let a=0;a<cells.length-1;){
    let b=a+1;
    while(b+1<cells.length && b-a<96 && visible(cells[a],cells[b+1]))b++;
    result.push(cells[b]);a=b;
  }
  return result;
}

export class NavigationWorld {
  readonly mesh?:NavigationMesh;
  private readonly blocks:Block[]=[];
  private readonly agents=new Map<string,Agent>();
  private readonly settings;
  private readonly blocked:Uint8Array;
  private readonly next:Uint8Array;
  private revision=0;
  constructor(private readonly project:GameProject,private readonly objects?:Map<string,Object3D>) {
    this.settings={...navigationDefaults,...project.navigation};
    this.mesh=typeof __SOFTN_GAME_GUEST__!=='undefined' && __SOFTN_GAME_GUEST__ ?
      project.navigation?.mesh : bakeNavigationMesh(project) ?? project.navigation?.mesh;
    this.blocked=new Uint8Array(this.mesh?.heights.length ?? 0);
    this.next=new Uint8Array(this.blocked.length);
    for(const node of project.nodes)if(node.navigation?.type==='obstacle')
      this.blocks.push({node,object:objects?.get(node.id),last:[]});
    this.reset();
  }

  reset(){
    this.agents.clear();
    this.refresh();
    for(const node of this.project.nodes)if(!node.hidden && node.navigation?.type==='agent' && node.navigation.target)
      this.moveTo(node.id,node.navigation.target);
  }

  /** Rebuild the occupancy mask only when an obstacle's transform changes.
   * Routes need updating only when the set of blocked cells actually changes. */
  private refresh(){
    const m=this.mesh;
    if(!m || !this.blocks.length)return;
    let dirty=false;
    for(const block of this.blocks){
      const {node,object:o}=block;
      const size=node.navigation?.type==='obstacle' ? node.navigation.size : undefined;
      const now=[o ? Number(o.visible) : Number(!node.hidden),o?.position.x ?? node.position[0],
        o?.position.y ?? node.position[1],o?.position.z ?? node.position[2],o?.rotation.y ?? node.rotation[1]*Math.PI/180,
        size?.[0] ?? o?.scale.x ?? node.scale[0],size?.[1] ?? o?.scale.y ?? node.scale[1],size?.[2] ?? o?.scale.z ?? node.scale[2]];
      if(now.some((v,i)=>v!==block.last[i])){block.last=now;dirty=true;}
    }
    if(!dirty)return;
    this.next.fill(0);
    const {height,radius}=this.settings;
    const margin=radius+m.cell*.5;
    for(const {last:[active,x,y,z,yaw,width,tall,depth]} of this.blocks) {
      if(!active)continue;
      const cos=Math.cos(yaw),sin=Math.sin(yaw);
      const bound=Math.hypot(width/2+margin,depth/2+margin);
      const x0=Math.max(0,Math.floor((x-bound-m.x)/m.cell)),x1=Math.min(m.cols-1,Math.floor((x+bound-m.x)/m.cell));
      const z0=Math.max(0,Math.floor((z-bound-m.z)/m.cell)),z1=Math.min(m.rows-1,Math.floor((z+bound-m.z)/m.cell));
      for(let level=0;level<(m.levels ?? 1);level++)for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
        const k=(level*m.rows+j)*m.cols+i,h=m.heights[k];
        if(h===null || h>=y+tall/2 || h+height<=y-tall/2)continue;
        const dx=m.x+(i+.5)*m.cell-x,dz=m.z+(j+.5)*m.cell-z;
        const pad=radius+.5*m.cell*(Math.abs(cos)+Math.abs(sin));
        if(Math.abs(dx*cos-dz*sin)<width/2+pad && Math.abs(dx*sin+dz*cos)<depth/2+pad)this.next[k]=1;
      }
    }
    if(this.next.some((v,i)=>v!==this.blocked[i])){
      this.blocked.set(this.next);
      this.revision++;
    }
  }

  walkable(index:number){
    return this.mesh?.heights[index]!=null && !this.blocked[index];
  }
  private cell(p:Vec3) {
    const m=this.mesh;
    if(!m || !valid(p))return -1;
    return navigationCell(m,p);
  }
  closestPoint(position:Vec3,maxDistance=Infinity) {
    this.refresh();
    const m=this.mesh;
    if(!m || !valid(position))return;
    let point:Vec3|undefined;
    for(let i=0;i<m.heights.length;i++)if(this.walkable(i)) {
      const p=navCenter(m,i);
      const distance=Math.hypot(p[0]-position[0],p[1]-position[1],p[2]-position[2]);
      if(distance<=maxDistance){point=p;maxDistance=distance;}
    }
    return point;
  }
  /** Exact XZ endpoints. Blocked or off-mesh destinations are unreachable. */
  findPath(start:Vec3,goal:Vec3):Vec3[]{
    this.refresh();
    const m=this.mesh;
    if(!m)return [];
    const {stepHeight,maxSlope}=this.settings;
    const limit=Math.max(stepHeight,m.cell*Math.tan(maxSlope*Math.PI/180));
    const ids=route(m,this.blocked,limit,this.cell(start),this.cell(goal));
    if(!ids.length)return [];
    const path=ids.map(i=>navCenter(m,i));
    const a:Vec3=[start[0],path[0][1],start[2]],b:Vec3=[goal[0],path[path.length-1][1],goal[2]];
    if(ids.length===1)return [a,b];
    if(Math.hypot(path[0][0]-a[0],path[0][2]-a[2])>1e-5)path.unshift(a);
    const end=path[path.length-1];
    if(Math.hypot(end[0]-b[0],end[2]-b[2])>1e-5)path.push(b);
    return path;
  }
  private position(id:string):Vec3|undefined {
    const p=this.objects?.get(id)?.position;
    return p ? [p.x,p.y,p.z] : this.project.nodes.find(n=>n.id===id)?.position;
  }
  moveTo(id:string,target:string|Vec3,options:AgentOptions={}) {
    const node=this.project.nodes.find(n=>n.id===id);
    if(!node || node.role==='player' || node.body && node.body.type!=='kinematic' || !this.mesh ||
      (typeof target==='string' ? !this.position(target) || target===id : !valid(target)) ||
      (options.speed!==undefined && !(options.speed>=0 && options.speed<=100)) ||
      (options.offset!==undefined && !(options.offset>=-100 && options.offset<=100)))return false;
    const defaults=node.navigation?.type==='agent' ? node.navigation : {};
    const agent:Agent={target,options:{...defaults,...options},path:[],index:0,goal:-1,revision:-1,status:'blocked'};
    this.agents.set(id,agent);
    this.refresh();
    this.plan(id,agent);
    return agent.status!=='blocked';
  }
  stop(id:string){return this.agents.delete(id);}
  state(id:string){
    const a=this.agents.get(id);
    if(a)return {status:a.status,remaining:a.path.slice(a.index).map(v=>v.slice() as Vec3)};
  }
  private plan(id:string,a:Agent){
    const goal=typeof a.target==='string' ? this.position(a.target)! : a.target;
    const cell=this.cell(goal);
    if(a.revision===this.revision && a.goal===cell){
      const last=a.path[a.path.length-1];
      if(last && (last[0]!==goal[0] || last[2]!==goal[2])){
        last[0]=goal[0];last[2]=goal[2];
        a.index=Math.min(a.index,a.path.length-1);a.status='moving';
      }
      return;
    }
    const [x,y,z]=this.position(id)!;
    a.path=this.findPath([x,y-(a.options.offset ?? 0),z],goal);
    a.index=1;
    a.status=a.path.length ? 'moving':'blocked';
    a.goal=cell;a.revision=this.revision;
  }
  step(dt:number){
    if(!this.agents.size || !this.objects)return;
    this.refresh();
    for(const [id,a] of this.agents){
      const o=this.objects.get(id);
      if(!o?.visible)continue;
      this.plan(id,a);
      if(a.status!=='moving')continue;
      let left=dt*(a.options.speed ?? 3);
      const offset=a.options.offset ?? 0;
      while(a.index<a.path.length && left>0) {
        const [x,y,z]=a.path[a.index],p=o.position;
        const dx=x-p.x,dz=z-p.z,d=Math.hypot(dx,y+offset-p.y,dz);
        if(Math.abs(dx)+Math.abs(dz)>.00001 && a.options.facePath!==false)o.rotation.y=Math.atan2(dx,dz);
        if(d>left) {
          const t=left/d;
          p.set(p.x+dx*t,p.y+(y+offset-p.y)*t,p.z+dz*t);
          break;
        }
        p.set(x,y+offset,z);
        left-=d;a.index++;
      }
      if(a.index===a.path.length)a.status='arrived';
    }
  }
}
