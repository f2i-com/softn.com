import { CatmullRomCurve3, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { maxFaces, maxSides, maxVertices, triangles as trianglesOf } from './mesh-faces';
import { primitiveMesh, validateMesh } from './modeling';
import type { GameNode, PolygonMesh, Primitive, Vec3 } from './project';

/** Solid shapes to model with: turned on a lathe, pushed out of an outline, drawn
 * along a path, joined, and cut out of one another. All return plain polygons,
 * so modifiers, face editing, physics and OBJ export work on the result. */

const count=(n:number,lo:number,hi:number,what:string)=>{
  if(!Number.isInteger(n) || n<lo || n>hi)throw new Error('Use '+lo+' to '+hi+' '+what+'.');
  return n;
};
const cross=(a:number[],b:number[])=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

/** Six times the volume that the faces close in. Negative when they look inwards. */
function volume({vertices,faces}:PolygonMesh) {
  let sum=0;
  for(const face of faces)for(let i=2;i<face.length;i++) {
    const a=vertices[face[0]],n=cross(vertices[face[i-1]],vertices[face[i]]);
    sum+=a[0]*n[0]+a[1]*n[1]+a[2]*n[2];
  }
  return sum;
}
const outward=(mesh:PolygonMesh)=>validateMesh(volume(mesh)<0 ? {...mesh,faces:mesh.faces.map(f=>f.slice().reverse())} : mesh);

/** A primitive with as many sides as it needs. The usual twelve look angular up close. */
export function roundMesh(kind:Primitive,sides=32):PolygonMesh {
  if(kind==='box')return primitiveMesh('box');
  count(sides,3,64,'sides');
  if(kind==='cylinder')return revolveShape([[0,-.5],[.5,-.5],[.5,.5],[0,.5]],sides);
  if(kind==='cone')return revolveShape([[0,-.5],[.5,-.5],[0,.5]],sides);
  const rings=Math.max(4,Math.round(sides/2));
  return revolveShape(Array.from({length:rings+1},(_,i)=>{
    const a=Math.PI*(i/rings-.5);
    return [i%rings ? Math.cos(a)*.5 : 0,Math.sin(a)*.5] as [number,number];
  }),sides);
}

/** Turn a profile of [distance from the axis, height] around Y, as for a vase, a
 * wheel or a column. Open ends get a lid. */
export function revolveShape(profile:[number,number][],sides=24):PolygonMesh {
  count(sides,3,64,'sides');
  if(!Array.isArray(profile) || profile.length<2 || profile.length>128 || profile.some(p=>!Array.isArray(p) || p.length!==2 || !(p[0]>=0) || !Number.isFinite(p[1])))
    throw new Error('A profile needs 2 to 128 points of [radius, height], with no negative radius.');
  const points=profile.filter((p,i)=>!i || p[0]!==profile[i-1][0] || p[1]!==profile[i-1][1]);
  const [first,last]=[points[0],points[points.length-1]],closed=points.length>3 && first[0]===last[0] && first[1]===last[1] && first[0]>0;
  if(closed)points.pop();
  const vertices:Vec3[]=[],faces:number[][]=[];
  const rings=points.map(([r,y])=>r===0 ? [vertices.push([0,y,0])-1] : Array.from({length:sides},(_,i)=>{
    const a=i*Math.PI*2/sides;
    return vertices.push([r*Math.sin(a),y,r*Math.cos(a)])-1;
  }));
  const join=(low:number[],high:number[])=>{
    if(low.length===1 && high.length===1)return;
    for(let i=0;i<sides;i++) {
      const j=(i+1)%sides;
      faces.push([...low.length===1 ? low : [low[i],low[j]],...high.length===1 ? high : [high[j],high[i]]]);
    }
  };
  for(let i=1;i<rings.length;i++)join(rings[i-1],rings[i]);
  if(closed)join(rings[rings.length-1],rings[0]);
  else {
    if(rings[0].length>1)faces.push(rings[0].slice().reverse());
    if(rings[rings.length-1].length>1)faces.push(rings[rings.length-1].slice());
  }
  return outward({vertices,faces});
}

/** Push a flat outline of [x, y] points out along Z, centred on z = 0. */
export function extrudeShape(outline:[number,number][],depth=1):PolygonMesh {
  if(!Array.isArray(outline) || outline.length<3 || outline.length>maxSides || outline.some(p=>!Array.isArray(p) || p.length!==2 || !p.every(Number.isFinite)))
    throw new Error('An outline needs 3 to '+maxSides+' points of [x, y].');
  if(!(depth>0 && depth<=1000))throw new Error('Choose a depth above zero.');
  const n=outline.length,vertices:Vec3[]=[-depth/2,depth/2].flatMap(z=>outline.map(([x,y]):Vec3=>[x,y,z]));
  const back=outline.map((_,i)=>n-1-i),front=outline.map((_,i)=>n+i);
  return outward({vertices,faces:[back,front,...outline.map((_,i)=>{const j=(i+1)%n;return [i,j,n+j,n+i];})]});
}

/** A round bar along a path, for pipes, branches, cables, rails and horns. One
 * radius, or one for each point. */
export function tubeShape(path:Vec3[],radius:number|number[]=.1,{sides=10,curved=true,closed=false}:{sides?:number;curved?:boolean;closed?:boolean}={}):PolygonMesh {
  count(sides,3,64,'sides');
  if(!Array.isArray(path) || path.length<2 || path.length>128 || path.some(p=>!Array.isArray(p) || p.length!==3 || !p.every(Number.isFinite)))
    throw new Error('A tube needs a path of 2 to 128 points.');
  const radii=Array.isArray(radius) ? radius : path.map(()=>radius);
  if(radii.length!==path.length || radii.some(r=>!(r>=0 && r<=1000)) || radii.every(r=>r===0))throw new Error('Give a tube one radius, or one for each point of its path.');
  let points=path.map(p=>new Vector3(...p)),wide=radii;
  if(curved && path.length>2) {
    const curve=new CatmullRomCurve3(points,closed),steps=Math.min(256,(path.length-(closed ? 0 : 1))*6);
    points=[];wide=[];
    for(let i=0;i<(closed ? steps : steps+1);i++) {
      const t=i/steps,at=t*(path.length-(closed ? 0 : 1)),k=Math.floor(at),mix=at-k;
      points.push(curve.getPoint(t));
      wide.push(radii[k%path.length]*(1-mix)+(radii[(k+1)%path.length] ?? radii[k%path.length])*mix);
    }
  }
  const n=points.length,ahead=points.map((_,i)=>{
    const a=points[closed ? (i+n-1)%n : Math.max(0,i-1)],b=points[closed ? (i+1)%n : Math.min(n-1,i+1)];
    const d=b.clone().sub(a);
    if(d.lengthSq()<1e-12)throw new Error('Two points of the tube are in the same place.');
    return d.normalize();
  });
  // Carry one direction along the path, so the tube does not twist.
  const side=new Vector3(Math.abs(ahead[0].x)<.9 ? 1 : 0,Math.abs(ahead[0].x)<.9 ? 0 : 1,0).cross(ahead[0]).normalize();
  const vertices:Vec3[]=[],turn=new Quaternion(),up=new Vector3();
  const rings=points.map((p,i)=>{
    if(i)side.applyQuaternion(turn.setFromUnitVectors(ahead[i-1],ahead[i])).normalize();
    up.crossVectors(ahead[i],side);
    if(wide[i]===0)return [vertices.push(p.toArray())-1];
    return Array.from({length:sides},(_,k)=>{
      const a=k*Math.PI*2/sides;
      return vertices.push(p.clone().addScaledVector(side,Math.cos(a)*wide[i]).addScaledVector(up,Math.sin(a)*wide[i]).toArray())-1;
    });
  });
  const faces:number[][]=[];
  for(let i=closed ? 0 : 1;i<n;i++) {
    const low=rings[(i+n-1)%n],high=rings[i];
    if(low.length===1 && high.length===1)continue;
    for(let k=0;k<sides;k++) {
      const j=(k+1)%sides;
      faces.push([...low.length===1 ? low : [low[k],low[j]],...high.length===1 ? high : [high[j],high[k]]]);
    }
  }
  if(!closed)for(const [ring,flip] of [[rings[0],true],[rings[n-1],false]] as const)if(ring.length>1)faces.push(flip ? ring.slice().reverse() : ring.slice());
  return outward({vertices,faces});
}

export interface ShapePlace { position?:Vec3; rotation?:Vec3; scale?:Vec3 }
const placed=({position=[0,0,0],rotation=[0,0,0],scale=[1,1,1]}:ShapePlace)=>new Matrix4().compose(new Vector3(...position),
  new Quaternion().setFromEuler(new Euler(...rotation.map(v=>v*Math.PI/180) as Vec3)),new Vector3(...scale));

export function transformMesh(mesh:PolygonMesh,matrix:Matrix4):PolygonMesh {
  const v=new Vector3(),vertices=mesh.vertices.map(p=>v.fromArray(p).applyMatrix4(matrix).toArray());
  return {...mesh,vertices,faces:matrix.determinant()<0 ? mesh.faces.map(f=>f.slice().reverse()) : mesh.faces};
}
export const placeMesh=(mesh:PolygonMesh,place:ShapePlace)=>transformMesh(mesh,placed(place));

/** Several shapes as one object, each kept whole. */
export function joinMeshes(meshes:PolygonMesh[]):PolygonMesh {
  const vertices:Vec3[]=[],faces:number[][]=[];
  for(const mesh of meshes) {
    const base=vertices.length;
    for(const v of mesh.vertices)vertices.push(v);
    for(const f of mesh.faces)faces.push(f.map(i=>i+base));
  }
  if(vertices.length>maxVertices || faces.length>maxFaces)throw new Error('The joined shape has '+vertices.length+' vertices. One object can have '+maxVertices+'.');
  return validateMesh({vertices,faces});
}

export const booleanOperations=['union','subtract','intersect'] as const;
export type BooleanOperation=typeof booleanOperations[number];

// Boolean solids by binary space partition. Each face of one solid is cut by the
// planes of the other. A face that turns out to be whole in the end is put back
// as it was, so only faces along the seam are in pieces.
interface Piece { points:number[][]; n:number[]; w:number; from:number }
interface Split { n:number[]; w:number; pieces:Piece[]; front?:Split; back?:Split }
const near=1e-5;
const area=(points:number[][])=>{
  const sum=[0,0,0];
  for(let i=2;i<points.length;i++) {
    const a=points[0],b=points[i-1],c=points[i],n=cross([b[0]-a[0],b[1]-a[1],b[2]-a[2]],[c[0]-a[0],c[1]-a[1],c[2]-a[2]]);
    for(let k=0;k<3;k++)sum[k]+=n[k];
  }
  return sum;
};
function piece(points:number[][],from:number):Piece|undefined {
  const n=area(points),size=Math.hypot(...n);
  if(size<1e-12)return;
  const unit=n.map(v=>v/size);
  return {points,n:unit,w:points.reduce((sum,p)=>sum+unit[0]*p[0]+unit[1]*p[1]+unit[2]*p[2],0)/points.length,from};
}
function split({n,w}:{n:number[];w:number},p:Piece,level:Piece[],levelBack:Piece[],front:Piece[],back:Piece[]) {
  const {points}=p,away=points.map(v=>n[0]*v[0]+n[1]*v[1]+n[2]*v[2]-w);
  const ahead=away.some(d=>d>near),behind=away.some(d=>d<-near);
  if(!ahead && !behind)return void (n[0]*p.n[0]+n[1]*p.n[1]+n[2]*p.n[2]>0 ? level : levelBack).push(p);
  if(!behind)return void front.push(p);
  if(!ahead)return void back.push(p);
  const f:number[][]=[],b:number[][]=[];
  for(let i=0;i<points.length;i++) {
    const j=(i+1)%points.length,a=away[i],c=away[j];
    if(a>=-near)f.push(points[i]);
    if(a<=near)b.push(points[i]);
    if(a>near && c<-near || a<-near && c>near) {
      const t=a/(a-c),middle=points[i].map((v,k)=>v+(points[j][k]-v)*t);
      f.push(middle);b.push(middle);
    }
  }
  if(f.length>2)front.push({...p,points:f});
  if(b.length>2)back.push({...p,points:b});
}
function plant(pieces:Piece[]):Split|undefined {
  if(!pieces.length)return;
  const root:Split={n:[],w:0,pieces:[]},work:[Split,Piece[]][]=[[root,pieces]];
  while(work.length) {
    const [node,list]=work.pop()!;
    // The middle one keeps the tree of a round shape shallow.
    const {n,w}=list[list.length>>1],front:Piece[]=[],back:Piece[]=[];
    node.n=n;node.w=w;
    for(const p of list)split(node,p,node.pieces,node.pieces,front,back);
    if(front.length)work.push([node.front={n:[],w:0,pieces:[]},front]);
    if(back.length)work.push([node.back={n:[],w:0,pieces:[]},back]);
  }
  return root;
}
type Work=[Split,Piece[]][];
/** Which pieces are inside the part of a solid that a tree describes. */
function sort(tree:Split,pieces:Piece[]) {
  const inside:Piece[]=[],outside:Piece[]=[],work:Work=[[tree,pieces]];
  while(work.length) {
    const [node,list]=work.pop()!,front:Piece[]=[],back:Piece[]=[];
    for(const p of list)split(node,p,front,front,front,back);
    if(front.length) {
      if(node.front)work.push([node.front,front]);
      else outside.push(...front);
    }
    if(back.length) {
      if(node.back)work.push([node.back,back]);
      else inside.push(...back);
    }
  }
  return [inside,outside];
}
/** The pieces outside a solid, or inside it. Those that lie in one of its faces
 * stay when they look the same way, the opposite way, or never. */
function clip(tree:Split,pieces:Piece[],inside:boolean,level?:'same'|'opposite') {
  const found:Piece[]=[],work:Work=[[tree,pieces]];
  while(work.length) {
    const [node,list]=work.pop()!,front:Piece[]=[],back:Piece[]=[],same:Piece[]=[],opposite:Piece[]=[];
    for(const p of list)split(node,p,same,opposite,front,back);
    // A piece in the plane of a face can still have the solid on both sides of it, or on none.
    for(const [flat,looks] of [[same,'same'],[opposite,'opposite']] as const)if(flat.length) {
      const above=node.front ? sort(node.front,flat) : [[],flat];
      above.forEach((part,open)=>{
        const below=node.back ? sort(node.back,part) : [part,[]];
        found.push(...below[open] && !open===inside ? below[open] : []);
        // The solid ends here, and its face looks up when it is below.
        if(level && (looks===level)===!!open)found.push(...below[1-open]);
      });
    }
    if(node.front && front.length)work.push([node.front,front]);
    else if(!inside)found.push(...front);
    if(node.back && back.length)work.push([node.back,back]);
    else if(inside)found.push(...back);
  }
  return found;
}
function piecesOf({vertices,faces}:PolygonMesh,base:number) {
  const pieces:Piece[]=[];
  faces.forEach((face,i)=>{
    const points=face.map(v=>vertices[v] as number[]),whole=piece(points,base+i);
    if(!whole)return;
    const {n,w}=whole,flat=points.every(p=>Math.abs(n[0]*p[0]+n[1]*p[1]+n[2]*p[2]-w)<near);
    const convex=flat && points.every((b,k)=>{
      const a=points[(k+points.length-1)%points.length],c=points[(k+1)%points.length];
      const t=cross([b[0]-a[0],b[1]-a[1],b[2]-a[2]],[c[0]-b[0],c[1]-b[1],c[2]-b[2]]);
      return t[0]*n[0]+t[1]*n[1]+t[2]*n[2]>-1e-9;
    });
    if(convex)pieces.push(whole);
    else for(const t of trianglesOf(vertices,face)){const p=piece(t.map(v=>vertices[v]),base+i);if(p)pieces.push(p);}
  });
  return pieces;
}

/** A cut can end in the middle of a neighbour's edge. Give the neighbour a corner
 * there as well, or light shines through the seam. */
function stitch(vertices:Vec3[],faces:number[][]) {
  const size=vertices.length,edges=new Map<number,number>();
  for(const face of faces)face.forEach((a,i)=>{const key=a*size+face[(i+1)%face.length];edges.set(key,(edges.get(key) ?? 0)+1);});
  const open=(a:number,b:number)=>(edges.get(b*size+a) ?? 0)<(edges.get(a*size+b) ?? 0) || !edges.has(b*size+a);
  const ends=new Set<number>();
  for(const face of faces)face.forEach((a,i)=>{const b=face[(i+1)%face.length];if(open(a,b)){ends.add(a);ends.add(b);}});
  if(!ends.size)return faces;
  const loose=[...ends];
  return faces.flatMap(face=>{
    const next:number[]=[];
    face.forEach((a,i)=>{
      const b=face[(i+1)%face.length];
      next.push(a);
      if(!open(a,b))return;
      const p=vertices[a],d=vertices[b].map((v,k)=>v-p[k]),length=Math.hypot(...d);
      const on:[number,number][]=[];
      for(const v of loose) {
        if(v===a || v===b)continue;
        const q=vertices[v].map((x,k)=>x-p[k]),t=(q[0]*d[0]+q[1]*d[1]+q[2]*d[2])/(length*length);
        if(t<=0 || t>=1 || Math.hypot(q[0]-d[0]*t,q[1]-d[1]*t,q[2]-d[2]*t)>1e-4)continue;
        on.push([t,v]);
      }
      for(const [,v] of on.sort((x,y)=>x[0]-y[0]))if(!face.includes(v) && !next.includes(v))next.push(v);
    });
    if(next.length<=maxSides)return [next];
    // Too many corners for one face. The original corners make the triangles.
    return trianglesOf(vertices,face);
  });
}

/** Add, cut or intersect two closed solids in the same space. */
export function booleanMesh(a:PolygonMesh,b:PolygonMesh,operation:BooleanOperation):PolygonMesh {
  if(!booleanOperations.includes(operation))throw new Error('Choose '+booleanOperations.join(', ')+'.');
  const from=piecesOf(a,0),other=piecesOf(b,a.faces.length),ta=plant(from),tb=plant(other);
  if(!ta || !tb)throw new Error('Both objects need faces.');
  // Where two faces lie on each other, only the first solid gives its own. A cut
  // that ends flush with a face goes through it, and one that only touches does not.
  const keptA=clip(tb,from,operation==='intersect',operation==='subtract' ? 'opposite' : 'same');
  const keptB=clip(ta,other,operation!=='union');
  if(operation==='subtract')for(const p of keptB){p.points=p.points.slice().reverse();p.n=p.n.map(v=>-v);}
  const whole=[...a.faces.map(f=>f.map(i=>a.vertices[i])),...b.faces.map(f=>f.map(i=>b.vertices[i]))];
  const left=new Map<number,{pieces:Piece[];area:number}>();
  for(const p of [...keptA,...keptB]) {
    const entry=left.get(p.from) ?? {pieces:[],area:0};
    entry.pieces.push(p);
    entry.area+=Math.hypot(...area(p.points));
    left.set(p.from,entry);
  }
  if(!left.size)throw new Error(operation==='subtract' ? 'Nothing is left of the shape.' : 'The two shapes do not meet.');
  const vertices:Vec3[]=[],faces:number[][]=[],known=new Map<string,number>();
  const vertex=(p:number[])=>{
    const key=p.map(v=>Math.round(v*2e4)).join();
    let i=known.get(key);
    if(i===undefined)known.set(key,i=vertices.push([p[0],p[1],p[2]])-1);
    return i;
  };
  const add=(points:number[][])=>{
    const face=points.map(vertex).filter((v,i,all)=>v!==all[(i+1)%all.length]);
    if(face.length<3 || new Set(face).size!==face.length || Math.hypot(...area(face.map(i=>vertices[i])))<1e-10)return;
    if(face.length<=maxSides)faces.push(face);
    else for(let i=2;i<face.length;i++)faces.push([face[0],face[i-1],face[i]]);
  };
  for(const [i,entry] of left) {
    const source=whole[i],size=Math.hypot(...area(source));
    if(Math.abs(entry.area-size)<size*1e-6)add(operation==='subtract' && i>=a.faces.length ? source.slice().reverse() : source);
    else for(const p of entry.pieces)add(p.points);
  }
  if(vertices.length>maxVertices || faces.length>maxFaces)throw new Error('The result is too detailed for one object. Use shapes with fewer faces.');
  // Stitching gives a face points in one line. Take the faces as they were if it cannot be drawn.
  try{return validateMesh({vertices,faces:stitch(vertices,faces)});}
  catch{return validateMesh({vertices,faces});}
}

const solidKinds=['box','sphere','cone','cylinder','mesh'];
export const canCombine=(node:GameNode)=>solidKinds.includes(node.kind) && !node.softBody && !node.rig;
/** The polygons of a shape. A round one gets enough sides to look round. */
export const solidOf=(node:GameNode)=>node.mesh ?? roundMesh(node.kind as Primitive);

/** Join or cut the first object with the others. They keep their place in the
 * world, and the first one keeps its material, role and name. */
export function combineNodes([first,...others]:GameNode[],operation:BooleanOperation|'join'):Partial<GameNode> {
  if(!first || !others.length || ![first,...others].every(canCombine))
    throw new Error('Choose two or more shapes or meshes. Imported models and soft bodies cannot be combined.');
  const back=placed(first).invert();
  let mesh=solidOf(first);
  const local=others.map(node=>transformMesh(solidOf(node),back.clone().multiply(placed(node))));
  if(operation==='join')mesh=joinMeshes([mesh,...local]);
  else for(const next of local)mesh=booleanMesh(mesh,next,operation);
  const round=[first,...others].some(n=>['sphere','cone','cylinder'].includes(n.kind) || n.smooth);
  return {kind:'mesh',mesh:validateMesh(mesh),modifiers:undefined,...(round && {smooth:first.smooth ?? 35})};
}
