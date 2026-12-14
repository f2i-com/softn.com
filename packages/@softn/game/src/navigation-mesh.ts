import { Euler, Vector3 } from 'three';
import { primitiveMesh, triangulate } from './modeling';
import { sampleTerrainHeight } from './terrain';
import type { GameNode, GameProject, Vec3 } from './project';

export type NavigationRole =
  | { type:'surface' }
  | { type:'link'; target?:string; bidirectional?:boolean }
  | { type:'obstacle'; size?:Vec3 }
  | { type:'agent'; target?:string; speed?:number; offset?:number; facePath?:boolean };

/** A regular quad mesh. Null polygons are holes, each other entry is the
 * world height at the polygon's centre. Rows run from -Z to +Z. */
export interface NavigationMesh {
  x:number; z:number; cols:number; rows:number; cell:number;
  heights:(number|null)[];
  /** Additional pages are stacked bottom to top, with the same XZ bounds.
   * Edges connect adjacent floors even where their page number changes. */
  levels?:number;
  edges?:number[][];
  /** Discontinuous edges, +X bit 0 and +Z bit 1. Absent on continuous floors. */
  seams?:number[];
}
export interface NavigationSettings {
  cellSize?:number;
  radius?:number;
  height?:number;
  stepHeight?:number;
  maxSlope?:number;
  show?:boolean;
  /** Saved in a playable archive. The editor bakes from geometry. */
  mesh?:NavigationMesh;
}
export const navigationDefaults={cellSize:.4,radius:.22,height:1.6,stepHeight:.35,maxSlope:42};
const maxCells=16384, maxLevels=16, maxPolygons=65536;
const number=(v:unknown,min:number,max:number)=>typeof v==='number' && v>=min && v<=max;
const optional=(v:unknown,min:number,max:number)=>v===undefined || number(v,min,max);
export function validateNavigation(project:GameProject) {
  const s=project.navigation;
  if(s!==undefined){
    if(!s || typeof s!=='object' || Array.isArray(s) || !optional(s.cellSize,.05,100) ||
      !optional(s.radius,0,10) || !optional(s.height,.01,100) || !optional(s.stepHeight,0,50) ||
      !optional(s.maxSlope,0,89) || (s.show!==undefined && typeof s.show!=='boolean'))
      throw Error('Check navigation mesh resolution, slope and agent clearance.');
    const m=s.mesh;
    if(m!==undefined && (!m || !Number.isInteger(m.cols) || !Number.isInteger(m.rows) ||
      m.cols<1 || m.rows<1 || m.cols*m.rows>maxCells || !number(m.cell,.05,1e7) ||
      !number(m.x,-1e8,1e8) || !number(m.z,-1e8,1e8) || !Array.isArray(m.heights) ||
      !Number.isInteger(m.levels ?? 1) || !number(m.levels ?? 1,1,maxLevels) ||
      m.heights.length!==m.cols*m.rows*(m.levels ?? 1) || m.heights.length>maxPolygons ||
      ((m.levels ?? 1)>1 && !m.edges) ||
      (m.edges!==undefined && (!Array.isArray(m.edges) || m.edges.length!==m.heights.length ||
        m.edges.some((list,i)=>!Array.isArray(list) || list.length>64 || list.some(j=>
          j===i || !Number.isInteger(j) || m.heights[i]==null || m.heights[j]==null)))) || m.heights.some(h=>h!==null && !number(h,-1e8,1e8)) ||
      (m.seams!==undefined && (!Array.isArray(m.seams) || m.seams.length!==m.heights.length ||
        m.seams.some(v=>!Number.isInteger(v) || v<0 || v>3)))))
      throw Error('Invalid navigation mesh.');
  }
  for(const n of project.nodes) {
    const role=n.navigation;
    if(role===undefined)continue;
    if(!role || (role.type!=='agent' && role.type!=='link' && role.type!=='surface' && role.type!=='obstacle') ||
      role.type==='surface' && !['box','terrain','mesh'].includes(n.kind) ||
      role.type==='obstacle' && role.size!==undefined && (!Array.isArray(role.size) || role.size.length!==3 ||
        role.size.some(x=>!number(x,.01,10000))) ||
      role.type==='link' && (role.bidirectional!==undefined && typeof role.bidirectional!=='boolean' ||
        role.target!==undefined && !project.nodes.some(o=>o!==n && o.id===role.target)) ||
      role.type==='agent' && (!optional(role.speed,0,100) || !optional(role.offset,-100,100) ||
        role.facePath!==undefined && typeof role.facePath!=='boolean' ||
        role.target!==undefined && !project.nodes.some(o=>o!==n && o.id===role.target)))
      throw Error('Check the navigation role on '+n.name+'.');
  }
}

export function navCenter(m:NavigationMesh,i:number):Vec3 {
  return [m.x+(i%m.cols+.5)*m.cell,m.heights[i] ?? 0,m.z+(Math.floor(i/m.cols)%m.rows+.5)*m.cell];
}

/** Choose the nearest floor before testing occupancy. A closed door on
 * one deck must never redirect a query onto the deck above it. */
export function navigationCell(m:NavigationMesh,p:Vec3) {
  const x=Math.floor((p[0]-m.x)/m.cell),z=Math.floor((p[2]-m.z)/m.cell);
  if(x<0 || x>=m.cols || z<0 || z>=m.rows)return -1;
  let best=-1,distance=Infinity;
  for(let i=z*m.cols+x;i<m.heights.length;i+=m.cols*m.rows){
    const y=m.heights[i];
    if(y!==null && Math.abs(y-p[1])<distance){distance=Math.abs(y-p[1]);best=i;}
  }
  return best;
}

function surface(n:GameNode) {
  const rotation=new Euler(...n.rotation.map(x=>x*Math.PI/180) as Vec3);
  const transform=(p:Vec3)=>new Vector3(...p).multiply(scale).applyEuler(rotation).add(offset);
  const scale=new Vector3(...n.scale),offset=new Vector3(...n.position);
  if(n.terrain) {
    const r=n.terrain.size/2;
    return {n,vertices:[transform([-r,0,-r]),transform([-r,0,r]),transform([r,0,-r]),transform([r,0,r])],faces:[]};
  }
  const mesh=n.mesh ?? primitiveMesh('box');
  return {n,vertices:mesh.vertices.map(transform),faces:mesh.faces.flatMap(face=>triangulate(mesh.vertices,face))};
}

/** Sample walkable triangles, remove cliffs and erode exterior boundaries.
 * Budget is independent of world extent. Moving obstacles remain separate. */
export function bakeNavigationMesh(project:GameProject):NavigationMesh|undefined {
  const patches=project.nodes.filter(n=>!n.hidden && n.navigation?.type==='surface').map(surface);
  if(!patches.length)return;
  const {radius,stepHeight,maxSlope,cellSize,height:clearance}={...navigationDefaults,...project.navigation};
  const slope=Math.tan(maxSlope*Math.PI/180);
  let x=Infinity,z=Infinity,endX=-Infinity,endZ=-Infinity;
  for(const patch of patches) for(const p of patch.vertices){
    x=Math.min(x,p.x); z=Math.min(z,p.z); endX=Math.max(endX,p.x);endZ=Math.max(endZ,p.z);
  }
  let cell=Math.max(cellSize,Math.sqrt((endX-x)*(endZ-z)/maxCells));
  let cols=0,rows=0;
  do {
    cols=Math.max(1,Math.ceil((endX-x)/cell)); rows=Math.max(1,Math.ceil((endZ-z)/cell));
    if(cols*rows<=maxCells)break;
    cell*=Math.max(1.01,Math.sqrt(cols*rows/maxCells));
  }while(cols*rows>maxCells);
  const area=cols*rows;
  type Sample={h:number;dx:number;dz:number;floor:boolean};
  const columns:Sample[][]=Array.from({length:area},()=>[]);
  let budget=3000000;
  function sample(points:Vector3[],height:(px:number,pz:number)=>number|undefined,dx=0,dz=0,terrain?:GameNode,floor=true) {
    const xs=points.map(p=>(p.x-x)/cell),zs=points.map(p=>(p.z-z)/cell);
    const x0=Math.floor(Math.min(...xs)),x1=Math.min(cols-1,Math.floor(Math.max(...xs)));
    const z0=Math.floor(Math.min(...zs)),z1=Math.min(rows-1,Math.floor(Math.max(...zs)));
    budget-=(x1-x0+1)*(z1-z0+1);
    if(budget<0)throw Error('Increase navigation cell size or simplify overlapping walkable surfaces.');
    for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
      const px=x+(i+.5)*cell,pz=z+(j+.5)*cell;
      const h=height(px,pz);
      const k=j*cols+i;
      if(h!==undefined){
        if(terrain){
          const r=cell*.49;
          dx=((sampleTerrainHeight(terrain,px+r,pz) ?? h)-(sampleTerrainHeight(terrain,px-r,pz) ?? h))/(2*r);
          dz=((sampleTerrainHeight(terrain,px,pz+r) ?? h)-(sampleTerrainHeight(terrain,px,pz-r) ?? h))/(2*r);
          if(Math.hypot(dx,dz)>slope+.00001)continue;
        }
        const column=columns[k];
        if(column.length>=128)throw Error('Too many overlapping navigation triangles.');
        column.push({h:Math.round(h*10000)/10000,dx,dz,floor});
      }
    }
  }
  for(const {n,vertices,faces} of patches) {
    if(n.terrain)sample(vertices,(px,pz)=>sampleTerrainHeight(n,px,pz),0,0,n);
    for(const [i,j,k] of faces) {
      const a=vertices[i],b=vertices[j],c=vertices[k];
      const u=b.clone().sub(a),v=c.clone().sub(a),normal=u.clone().cross(v);
      if(Math.abs(normal.y)<=1e-10)continue;
      const floor=normal.y>0 && Math.hypot(normal.x,normal.z)<=normal.y*slope+1e-8;
      sample([a,b,c],(px,pz)=>{
        const dx=px-a.x,dz=pz-a.z;
        const s=(dz*v.x-dx*v.z)/normal.y,t=(dx*u.z-dz*u.x)/normal.y;
        if(s>=-1e-6 && t>=-1e-6 && s+t<=1.000001)return a.y+s*u.y+t*v.y;
      },-normal.x/normal.y,-normal.z/normal.y,undefined,floor);
    }
  }
  // Include undersides when testing headroom. Keep only one coplanar
  // sample along shared triangle edges and overlapping tiles.
  let levels=1;
  for(const column of columns) {
    column.sort((a,b)=>a.h-b.h || Number(a.floor)-Number(b.floor));
    let count=0;
    for(let i=0;i<column.length;i++){
      const p=column[i],above=column[i+1];
      if(p.floor && (!above || above.h-p.h>=clearance-.0001))column[count++]=p;
    }
    column.length=count;
    levels=Math.max(levels,count);
  }
  if(levels>maxLevels || area*levels>maxPolygons)
    throw Error('Increase navigation cell size or reduce stacked surfaces.');
  const heights:(number|null)[]=new Array(area*levels).fill(null);
  const mesh:NavigationMesh={x,z,cell,cols,rows,heights};
  if(levels>1)mesh.levels=levels;
  const edges:number[][]=Array.from({length:heights.length},()=>[]);
  for(let c=0;c<area;c++)for(let l=0;l<columns[c].length;l++)heights[c+l*area]=columns[c][l].h;
  // Match each shared boundary once, preferring the closest continuous
  // plane. This joins a ramp to an upper floor without jumping between
  // two overlapping floors when the step allowance is large.
  for(let c=0;c<area;c++)for(const axis of [1,2]){
    if(axis===1 ? c%cols===cols-1 : c>=area-cols)continue;
    const d=c+(axis===1 ? 1 : cols);
    const candidates:{i:number;j:number;gap:number}[]=[];
    for(let l=0;l<columns[c].length;l++)for(let r=0;r<columns[d].length;r++){
      const a=columns[c][l],b=columns[d][r],rise=b.h-a.h;
      const grade=axis===1 ? a.dx+b.dx : a.dz+b.dz;
      const gap=Math.min(Math.abs(rise),Math.abs(rise-grade*cell*.5));
      if(gap<=stepHeight+.0001)candidates.push({i:c+l*area,j:d+r*area,gap});
      else if(levels===1){
        mesh.seams ??= new Array(area).fill(0);
        mesh.seams[c]|=axis;
      }
    }
    const matched=new Set<number>();
    for(const {i,j} of candidates.sort((a,b)=>a.gap-b.gap)){
      if(matched.has(i) || matched.has(j))continue;
      matched.add(i);matched.add(j);
      edges[i].push(j);edges[j].push(i);
    }
  }
  const margin=Math.ceil(radius/cell-.5);
  if(margin>0) {
    const queue:number[]=[],distance=new Int32Array(heights.length);
    for(let i=0;i<heights.length;i++)if(heights[i]!==null && edges[i].length<4){
      queue.push(i);distance[i]=1;
    }
    // Flood connected neighbours including diagonals, never through a ceiling.
    for(let head=0;head<queue.length;head++){
      const i=queue[head];
      heights[i]=null;
      if(distance[i]>=margin)continue;
      const visit=(j:number)=>{
        if(!distance[j]){distance[j]=distance[i]+1;queue.push(j);}
      };
      for(const j of edges[i]){
        visit(j);
        for(const k of edges[j])if(Math.abs(k%cols-i%cols)===1 &&
          Math.abs(Math.floor(k/cols)%rows-Math.floor(i/cols)%rows)===1)visit(k);
      }
    }
  }
  const links=project.nodes.filter(n=>!n.hidden && n.navigation?.type==='link' && n.navigation.target);
  if(levels>1 || links.length){
    mesh.edges=edges.map((list,i)=>heights[i]===null ? [] : list.filter(j=>heights[j]!==null));
    const add=(i:number,j:number)=>{
      const list=mesh.edges![i];
      if(!list.includes(j))list.push(j);
      if(list.length>64)throw Error('Too many links on one navigation polygon.');
    };
    for(const node of links){
      const role=node.navigation;
      if(role?.type!=='link')continue;
      const target=project.nodes.find(n=>n.id===role.target);
      if(!target)continue;
      const i=navigationCell(mesh,node.position),j=navigationCell(mesh,target.position);
      if(i<0 || j<0 || i===j)continue;
      add(i,j);
      if(role.bidirectional!==false)add(j,i);
    }
  }
  return mesh;
}
