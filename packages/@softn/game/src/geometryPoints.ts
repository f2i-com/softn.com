import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { triangulate } from './modeling';
import type { GeometryData } from './geometryCurves';
import type { GeometryGraph, GeometryNode, GeometryValue } from './geometryNodes';
import type { Vec3 } from './project';

export const pointOperations={
  distribute:'Distribute points on faces',meshToPoints:'Mesh to points',points:'Points',
  normal:'Normal',surfaceRotation:'Surface rotation',faceArea:'Face area',id:'ID',setID:'Set ID',
  randomFloat:'Random float',randomVector:'Random vector',randomInt:'Random integer',randomBool:'Random boolean',
  compare:'Compare',boolean:'Boolean math',switchValue:'Switch value',switchVector:'Switch vector',
  align:'Align rotation to vector',rotateVector:'Rotate vector',axisAngle:'Axis angle to rotation',
  rotate:'Rotate rotation',invertRotation:'Invert rotation',dot:'Dot product',distance:'Distance',length:'Vector length',
  filter:'Separate geometry',
} as const;
type Operation=keyof typeof pointOperations;
type SocketDefaults=Record<string,GeometryValue|null>;
const zero:Vec3=[0,0,0],unit:Vec3=[1,1,1];
export const pointDefaults:Record<Operation,SocketDefaults>={
  distribute:{geometry:null,selection:1,method:0,density:10,seed:0,distance:.2,factor:1},
  meshToPoints:{geometry:null,selection:1,domain:0,position:zero,radius:.05},
  points:{count:10,position:zero,radius:.05},
  normal:{},surfaceRotation:{},faceArea:{},id:{},setID:{geometry:null,selection:1,id:0},
  randomFloat:{min:0,max:1,id:0,seed:0},randomVector:{min:zero,max:unit,id:0,seed:0},
  randomInt:{min:0,max:10,id:0,seed:0},randomBool:{probability:.5,id:0,seed:0},
  compare:{a:0,b:0,test:2,epsilon:.001},boolean:{a:0,b:0,logic:0},
  switchValue:{condition:0,off:0,on:1},switchVector:{condition:0,off:zero,on:unit},
  align:{rotation:zero,factor:1,vector:[0,0,1],pivot:0},rotateVector:{vector:zero,rotation:zero},
  axisAngle:{axis:[0,0,1],angle:0},rotate:{rotation:zero,by:zero,local:0},invertRotation:{rotation:zero},
  dot:{a:zero,b:unit},distance:{a:zero,b:unit},length:{a:zero},
  filter:{geometry:null,selection:1,domain:0,invert:0},
};

export function pointOutput(op:Operation) {
  switch(op) {
    case 'distribute':case 'points':case 'meshToPoints':case 'setID':case 'filter':return 'geometry';
    case 'normal':case 'surfaceRotation':case 'align':case 'rotateVector':case 'axisAngle':case 'rotate':
    case 'invertRotation':case 'switchVector':case 'randomVector':return 'vector';
    default:return 'value';
  }
}

const point=(p:Vec3)=>new Vector3(...p);
const integer=(n:number)=>Math.trunc(n);
const limit=(count:number)=>{
  if (!Number.isFinite(count) || count>8192) throw Error('Geometry Nodes: use at most 8,192 candidate points.');
};
const f=Math.fround;
const buffer=new DataView(new ArrayBuffer(4));
function floatBits(x:number) {
  buffer.setFloat32(0,x,true);
  return buffer.getUint32(0,true);
}

// Jenkins lookup3 finalizer on 32-bit words. Float/vector random values use
// seed then ID. Integer and boolean sockets use the opposite order.
function hash(x:number,y:number,z?:number) {
  const rotate=(x:number,n:number)=>x<<n | x>>>(32-n);
  const initial=0xdeadbeef+(z===undefined?8:12)+13;
  let a=initial+x|0,b=initial+y|0,c=initial+(z??0)|0;
  c=(c^b)-rotate(b,14)|0;a=(a^c)-rotate(c,11)|0;b=(b^a)-rotate(a,25)|0;
  c=(c^b)-rotate(b,16)|0;a=(a^c)-rotate(c,4)|0;b=(b^a)-rotate(a,14)|0;
  return ((c^b)-rotate(b,24))>>>0;
}
const random=(seed:number,id:number,k?:number)=>f(hash(seed,id,k)/4294967295);
function samples(triangle:number,seed:number) {
  // Blender's 48-bit sequence is local to each triangle. Single-precision
  // barycentric coordinates also determine the persistent point ID.
  let state=BigInt(hash(triangle,Math.imul(seed,5383843)))*65536n+0x330en;
  return ()=>{
    state=(0x5deece66dn*state+11n)&0xffffffffffffn;
    return f(Number(state>>17n)/2147483648);
  };
}

interface MeshInfo {
  areas:number[];
  faceNormals:Vec3[];
  vertexNormals:Vec3[];
}
const cache=new WeakMap<GeometryData,MeshInfo>();
function meshInfo(data:GeometryData) {
  const prev=cache.get(data);
  if(prev) return prev;
  const sums=data.vertices.map(()=>new Vector3());
  const areas:number[]=[],faceNormals:Vec3[]=[];
  for (const face of data.faces) {
    const normal=new Vector3();
    face.forEach((i,k)=>normal.add(point(data.vertices[i]).cross(point(data.vertices[face[(k+1)%face.length]]))));
    areas.push(normal.length()/2);
    normal.normalize();faceNormals.push(normal.toArray());
    face.forEach((v,k)=>{
      const p=point(data.vertices[v]);
      const a=point(data.vertices[face[(k+face.length-1)%face.length]]).sub(p);
      const b=point(data.vertices[face[(k+1)%face.length]]).sub(p);
      sums[v].addScaledVector(normal,a.angleTo(b));
    });
  }
  const result={areas,faceNormals,vertexNormals:sums.map(v=>v.normalize().toArray())};
  cache.set(data,result);
  return result;
}

function normalAt(data:GeometryData|undefined,i:number,zUp:boolean):Vec3 {
  return data?.normals?.[i] ?? (data?.faces.length ? meshInfo(data).vertexNormals[i] : undefined) ??
    (zUp?[0,0,1]:[0,1,0]);
}
function orientation(normal:Vec3,zUp:boolean):Quaternion {
  const n=point(normal).normalize();
  if(!n.lengthSq()) return new Quaternion();
  const x=new Vector3(0,zUp?0:1,zUp?1:0).cross(n);
  if(x.lengthSq()<1e-14) x.set(-1,0,0);
  x.normalize();
  const y=n.clone().cross(x);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x,zUp?y:n,zUp?n:y.negate()));
}
const idAt=(data:GeometryData|undefined,i:number)=>Number(data?.attributes?.get('id')?.[i] ?? i);

export function pointField(node:GeometryNode,data:GeometryData|undefined,i:number,zUp:boolean,
  num:(k:string)=>number,vector:(k:string)=>Vec3):GeometryValue {
  const order=zUp ? 'ZYX':'XYZ';
  const rotation=(k:string)=>new Quaternion().setFromEuler(new Euler(...vector(k),order));
  const angles=(q:Quaternion):Vec3=>{
    const e=new Euler().setFromQuaternion(q,order);
    return [e.x,e.y,e.z];
  };
  const op=node.op;
  switch(op) {
    case 'normal':return normalAt(data,i,zUp);
    case 'surfaceRotation':return angles(orientation(normalAt(data,i,zUp),zUp));
    case 'faceArea':return data?.areas?.[i] ?? 0;
    case 'id':return idAt(data,i);
    case 'randomInt':case 'randomBool':case 'randomFloat':case 'randomVector':{
      const seed=integer(num('seed'));
      const id=integer(node.inputs.id===undefined ? idAt(data,i) : num('id'));
      if(op==='randomBool') return Number(random(id,seed)<num('probability'));
      if(op==='randomInt') {
        const a=integer(num('min')),b=integer(num('max'));
        return Math.min(a,b)+hash(id,seed)%(Math.abs(b-a)+1);
      }
      if(op==='randomFloat') return num('min')+(num('max')-num('min'))*random(seed,id);
      const a=vector('min'),b=vector('max');
      return a.map((v,j)=>v+(b[j]-v)*random(seed,id,j)) as Vec3;
    }
    case 'switchValue':return num(num('condition')?'on':'off');
    case 'switchVector':return vector(num('condition')?'on':'off');
    case 'compare':{
      const a=num('a'),b=num('b'),eps=num('epsilon');
      return Number([a<b,a<=b,a>b,a>=b,Math.abs(a-b)<=eps,Math.abs(a-b)>eps][num('test')] ?? false);
    }
    case 'boolean':{
      const a=!!num('a'),b=!!num('b');
      return Number([a&&b,a||b,!a,!(a&&b),!(a||b),a===b,a!==b,!a||b,a&&!b][num('logic')] ?? false);
    }
    case 'dot':return point(vector('a')).dot(point(vector('b')));
    case 'distance':return point(vector('a')).distanceTo(point(vector('b')));
    case 'length':return point(vector('a')).length();
    case 'axisAngle':{
      const axis=point(vector('axis')).normalize();
      return axis.lengthSq() ? angles(new Quaternion().setFromAxisAngle(axis,num('angle'))) : zero;
    }
    case 'invertRotation':return angles(rotation('rotation').invert());
    case 'rotateVector':return point(vector('vector')).applyQuaternion(rotation('rotation')).toArray();
    case 'rotate':{
      const a=rotation('rotation'),b=rotation('by');
      return angles(num('local') ? a.multiply(b) : b.multiply(a));
    }
    case 'align':{
      const q=rotation('rotation'),goal=point(vector('vector')).normalize(),pivot=integer(num('pivot'));
      const axis=node.axis ?? (zUp?2:1);
      const basis=(k:number)=>new Vector3().setComponent(k,1).applyQuaternion(q);
      if(!goal.lengthSq() || pivot===axis+1) return angles(q);
      const direction=basis(axis),delta=new Quaternion();
      if(pivot>=1 && pivot<=3) {
        const fixed=basis(pivot-1);
        const angle=Math.atan2(fixed.dot(direction.clone().cross(goal)),direction.dot(goal));
        delta.setFromAxisAngle(fixed,angle);
      } else delta.setFromUnitVectors(direction,goal);
      return angles(new Quaternion().slerp(delta,Math.min(1,Math.max(0,num('factor')))).multiply(q));
    }
    default:throw Error('Geometry Nodes: unknown point field.');
  }
}

function average(values:GeometryValue[],indices:number[],weights?:number[]):GeometryValue {
  const vector=Array.isArray(values[indices[0]]);
  const result=new Vector3();
  let sum=0;
  indices.forEach((v,j)=>{
    const value=values[v] ?? 0,w=weights?.[j] ?? 1/indices.length;
    if(Array.isArray(value)) result.addScaledVector(point(value),w);else sum+=value*w;
  });
  return vector ? result.toArray() : sum;
}

function subset(data:GeometryData,ids:number[]):GeometryData {
  limit(ids.length);
  return {vertices:ids.map(i=>data.vertices[i]),faces:[],
    normals:ids.map(i=>data.normals?.[i] ?? meshInfo(data).vertexNormals[i]),
    areas:data.areas && ids.map(i=>data.areas![i]),
    attributes:data.attributes && new Map([...data.attributes].map(([k,values])=>[k,ids.map(i=>values[i] ?? 0)]))};
}

/** Adapt a mesh to the topology on which connected fields are evaluated. */
export function pointDomain(data:GeometryData,mode:number):GeometryData {
  if(!mode) return data;
  const {areas,faceNormals,vertexNormals}=meshInfo(data);
  const out:GeometryData={vertices:[],faces:[],normals:[],areas:[],attributes:new Map()};
  const edges=new Set<number>();
  const emit=(indices:number[],face?:number)=>{
    out.vertices.push(average(data.vertices,indices) as Vec3);
    out.normals!.push(face===undefined ? point(average(vertexNormals,indices) as Vec3).normalize().toArray() : faceNormals[face]);
    out.areas!.push(face===undefined ? 0 : areas[face]);
    for(const [key,list] of data.attributes ?? []) {
      if(!out.attributes!.has(key)) out.attributes!.set(key,[]);
      out.attributes!.get(key)!.push(average(list,indices));
    }
  };
  data.faces.forEach((face,i)=>{
    if(mode===2) emit(face,i);
    else face.forEach((v,j)=>{
      if(mode===3) emit([v],i);
      else {
        const b=face[(j+1)%face.length],key=Math.min(v,b)*100001+Math.max(v,b);
        if(!edges.has(key)) {edges.add(key);emit([v,b]);}
      }
    });
  });
  return out;
}

type NumberField=(key:string,i?:number,p?:Vec3)=>number;
type VectorField=(key:string,i?:number,p?:Vec3)=>Vec3;
function distribute(mesh:GeometryData,corners:GeometryData,num:NumberField) {
  const poisson=!!num('method'),minimum=poisson ? Math.max(0,num('distance')) : 0;
  const density=poisson ? num('density') : 0;
  const seed=integer(num('seed'));
  const vertices:Vec3[]=[],ids:number[]=[],normals:Vec3[]=[],areas:number[]=[];
  const output:GeometryData={vertices,faces:[],normals,areas,attributes:new Map()};
  const spatial=new Map<string,Vector3[]>();
  // Test only adjacent cells. Each accepted point excludes its own sphere.
  function accept(p:Vector3) {
    if(!minimum) return true;
    const x=Math.floor(p.x/minimum),y=Math.floor(p.y/minimum),z=Math.floor(p.z/minimum);
    for(let a=-1;a<=1;a++) for(let b=-1;b<=1;b++) for(let c=-1;c<=1;c++) {
      const neighbours=spatial.get([x+a,y+b,z+c].join());
      if(neighbours?.some(q=>p.distanceToSquared(q)<minimum*minimum)) return false;
    }
    const key=[x,y,z].join();
    const cell=spatial.get(key) ?? [];cell.push(p);spatial.set(key,cell);
    return true;
  }
  let index=0,corner=0,candidates=0;
  for(const face of mesh.faces) {
    // Keep the diagonal and index order used by Blender's loop triangles.
    const tris=face.length===4 ? [[face[0],face[1],face[2]],[face[0],face[2],face[3]]] :
      triangulate(mesh.vertices,face);
    const weights=face.map((v,j)=>num('selection',corner+j,mesh.vertices[v]) ?
      Math.max(0,num(poisson?'factor':'density',corner+j,mesh.vertices[v])) : 0);
    for(const tri of tris) {
      const rng=samples(index,seed);
      const [a,b,c]=tri.map(v=>point(mesh.vertices[v]));
      const cross=b.clone().sub(a).cross(c.clone().sub(a));
      const [fa,fb,fc]=tri.map(v=>weights[face.indexOf(v)]);
      const expected=f(cross.length()*.5*Math.max(0,poisson ? density : (fa+fb+fc)/3));
      const count=Math.floor(expected)+Number(rng()<expected-Math.floor(expected));
      limit(candidates+=count);
      const normal=cross.normalize().toArray();
      for(let j=0;j<count;j++) {
        let x=rng(),y=rng();
        if(f(x+y)>1) {x=f(1-x);y=f(1-y);}
        const z=f(f(1-x)-y);
        const id=hash(hash(floatBits(x),floatBits(y),floatBits(z)),index)|0;
        if(poisson && random(seed,id)>=fa*x+fb*y+fc*z) continue;
        const p=a.clone().multiplyScalar(x).addScaledVector(b,y).addScaledVector(c,z);
        if(!accept(p)) continue;
        vertices.push(p.toArray());ids.push(id);normals.push(normal);areas.push(corners.areas![corner]);
        for(const [key,list] of mesh.attributes ?? []) {
          if(!output.attributes!.has(key)) output.attributes!.set(key,[]);
          output.attributes!.get(key)!.push(average(list,tri,[x,y,z]));
        }
      }
      index++;
    }
    corner+=face.length;
  }
  output.attributes!.set('id',ids);
  output.attributes!.set('radius',vertices.map(()=>.05));
  return output;
}

export function pointGeometry(n:GeometryNode,mesh:GeometryData|undefined,num:NumberField,vector:VectorField,
  setDomain:(data:GeometryData)=>void):GeometryData {
  if(n.op==='points') {
    const count=Math.max(1,integer(num('count')));limit(count);
    const vertices=Array.from({length:count},(_,i)=>vector('position',i,zero));
    return {vertices,faces:[],attributes:new Map([['radius',vertices.map((p,i)=>num('radius',i,p))]])};
  }
  if(!mesh) throw Error('Geometry Nodes: connect a mesh.');
  if(n.op==='setID') {
    const attributes=new Map(mesh.attributes);
    attributes.set('id',mesh.vertices.map((p,i)=>num('selection',i,p) ? integer(num('id',i,p)) : idAt(mesh,i)));
    return {...mesh,attributes};
  }
  if(n.op==='distribute') {
    const corners=pointDomain(mesh,3);setDomain(corners);
    return distribute(mesh,corners,num);
  }
  const mode=integer(num('domain'));
  const data=pointDomain(mesh,mode);
  setDomain(data);
  const inverted=n.op==='filter' && !!num('invert');
  const selected=data.vertices.flatMap((p,i)=>!!num('selection',i,p)!==inverted ? [i] : []);
  if(n.op==='meshToPoints') {
    const out=subset(data,selected);
    if(n.inputs.position!==undefined) out.vertices=selected.map(i=>vector('position',i,data.vertices[i]));
    out.attributes ??= new Map();
    out.attributes.set('radius',selected.map(i=>num('radius',i,data.vertices[i])));
    return out;
  }
  if(mode!==0 && mode!==2) throw Error('Geometry Nodes: filtering requires a point or face domain.');
  const keep=new Set(selected);
  const faces=mesh.faces.filter((face,i)=>mode===2 ? keep.has(i) : face.every(v=>keep.has(v)));
  const points=mode===2 ? Array.from(new Set(faces.flat())).sort((a,b)=>a-b) : selected;
  const remap=new Map(points.map((v,i)=>[v,i]));
  const out=subset(mesh,points);
  out.faces=faces.map(f=>f.map(v=>remap.get(v)!));
  return out;
}

/** Default surface scatter for authoring on a box or an edited control mesh. */
export function createScatterGraph():GeometryGraph {
  return {up:'Y',groups:[{id:'main',name:'Surface scatter',parameters:[
    {id:'density',name:'Density',type:'value',value:5},
    {id:'seed',name:'Seed',type:'integer',value:7},
    {id:'spacing',name:'Spacing',type:'value',value:.16},
  ],nodes:[
    {id:'source',op:'source',inputs:{}},
    {id:'points',op:'distribute',inputs:{geometry:{node:'source'},density:{parameter:'density'},seed:{parameter:'seed'},
      method:1,distance:{parameter:'spacing'}}},
    {id:'normal',op:'normal',inputs:{}},
    {id:'turn',op:'align',axis:1,inputs:{vector:{node:'normal'}}},
    {id:'size',op:'randomFloat',inputs:{min:.5,max:1.25,seed:{parameter:'seed'}}},
    {id:'crystal',op:'cone',inputs:{vertices:6,radius:.095,top:.025,depth:.24}},
    {id:'scatter',op:'instance',inputs:{points:{node:'points'},instance:{node:'crystal'},
      rotation:{node:'turn'},scale:{node:'size'}}},
    {id:'join',op:'join',inputs:{a:{node:'source'},b:{node:'scatter'}}},
  ],output:'join'}]};
}
