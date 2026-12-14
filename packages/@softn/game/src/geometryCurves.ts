import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import type { PolygonMesh, Vec3 } from './project';
import type { GeometryNode, GeometryValue } from './geometryNodes';

export const curveOperations = {
  curveLine:'Curve line',curveCircle:'Curve circle',curveStar:'Star',curveSpiral:'Spiral',curveArc:'Arc',
  curveRectangle:'Rectangle',curveQuadratic:'Quadratic Bézier',curveBezier:'Bézier segment',curvePath:'Spline path',
  resample:'Resample curve',trimCurve:'Trim curve',reverseCurve:'Reverse curve',setCyclic:'Set spline cyclic',
  setRadius:'Set curve radius',setTilt:'Set curve tilt',curveToMesh:'Curve to mesh',curveToPoints:'Curve to points',
  splineFactor:'Spline factor',splineDistance:'Distance along spline',splineIndex:'Spline point index',
  splineLength:'Spline length',splineCount:'Spline point count',curveLength:'Curve length',
  tangent:'Curve tangent',curveNormal:'Curve normal',curveRotation:'Point rotation',radius:'Radius',tilt:'Tilt',
  storeNamed:'Store named attribute',named:'Named attribute',exists:'Attribute exists',
} as const;
type Operation=keyof typeof curveOperations;
type SocketDefaults=Record<string,GeometryValue|null>;
const sample={geometry:null,count:24,length:.1,mode:0};
export const curveDefaults:Record<Operation,SocketDefaults>={
  curveLine:{start:[0,0,0],end:[1,0,0]},
  curveCircle:{resolution:12,radius:.1},
  curveStar:{points:5,inner:.5,outer:1,twist:0},
  curveSpiral:{resolution:32,rotations:2,startRadius:1,endRadius:1,height:2,reverse:0},
  curveArc:{resolution:24,radius:1,start:0,sweep:Math.PI,center:0,invert:0},
  curveRectangle:{width:1,height:.25},
  curveQuadratic:{resolution:16,start:[-1,0,0],middle:[0,1,0],end:[1,0,0]},
  curveBezier:{resolution:16,start:[-1,0,0],left:[-.5,1,0],right:[.5,1,0],end:[1,0,0]},
  curvePath:{resolution:12,cyclic:0},
  resample:{...sample,selection:1},curveToPoints:sample,
  trimCurve:{geometry:null,selection:1,start:0,end:1,mode:0},
  setCyclic:{geometry:null,selection:1,cyclic:1},reverseCurve:{geometry:null,selection:1},
  setRadius:{geometry:null,selection:1,radius:1},setTilt:{geometry:null,selection:1,tilt:0},
  curveToMesh:{geometry:null,profile:null,scale:1,caps:1,useRadius:1},
  splineFactor:{},splineDistance:{},splineIndex:{},splineLength:{},splineCount:{},curveLength:{geometry:null},
  tangent:{},curveNormal:{},curveRotation:{},radius:{},tilt:{},
  storeNamed:{geometry:null,selection:1,value:1},named:{},exists:{},
};

export interface CurveKnot {
  position:Vec3;
  left?:Vec3;
  right?:Vec3;
  radius?:number;
  tilt?:number;
}
interface Spline { start:number;count:number;cyclic:boolean;first?:Vec3;last?:Vec3 }
/** Temporary components live only while evaluating a graph. */
export interface GeometryData extends PolygonMesh {
  normals?:Vec3[];
  areas?:number[];
  splines?:Spline[];
  attributes?:Map<string,GeometryValue[]>;
}
const xyz=(p:Vec3)=>new Vector3(...p);
const tau=Math.PI*2;
const invalid=(s:string):never=>{throw new Error('Geometry Nodes: '+s);};
const index=(n:number,min=2)=>{
  if (!Number.isFinite(n) || n>8192) invalid('curve exceeds 8,192 points.');
  return Math.max(min,Math.trunc(n));
};
const paths=(data:GeometryData)=>data.splines?.length ? data.splines : invalid('connect a curve to this input.');
const initial=(name:string)=>name==='radius' ? 1 : 0;
const blank=():GeometryData=>({vertices:[],faces:[]});
const scalar=(data:GeometryData,name:string,i:number)=>{
  const value=data.attributes?.get(name)?.[i];
  return typeof value==='number' ? value : initial(name);
};
const attribute=(data:GeometryData,key:string)=>{
  const attributes=data.attributes ??= new Map();
  if (!attributes.has(key)) {
    if(attributes.size>=16) invalid('use at most 16 point attributes.');
    attributes.set(key,[]);
  }
  return attributes.get(key)!;
};
const mix=(a:GeometryValue,b:GeometryValue,t:number):GeometryValue=>{
  if(typeof a==='number' && typeof b==='number') return a+(b-a)*t;
  const vector=(v:GeometryValue)=>typeof v==='number' ? new Vector3(v,v,v) : xyz(v);
  return vector(a).lerp(vector(b),t).toArray();
};

export function appendData(out:GeometryData,input:GeometryData,start:number,transform?:Matrix4) {
  if(input.normals) {
    const normals=out.normals ??= [];
    const basis=transform && new Matrix3().getNormalMatrix(transform);
    input.normals.forEach((n,i)=>{normals[start+i]=basis ? xyz(n).applyNormalMatrix(basis).toArray() : n;});
  }
  if(input.areas) {
    const areas=out.areas ??= [];
    input.areas.forEach((a,i)=>{areas[start+i]=a;});
  }
  if(input.splines) {
    const splines=out.splines ??= [];
    const transformAxis=(v?:Vec3)=>v && transform ? xyz(v).transformDirection(transform).toArray() : v;
    for(const s of input.splines) splines.push({...s,start:start+s.start,
      first:transformAxis(s.first),last:transformAxis(s.last)});
  }
  for(const [name,values] of input.attributes ?? []) {
    const result=attribute(out,name);
    while(result.length<start) result.push(initial(name));
    for(let i=0;i<input.vertices.length;i++) result.push(values[i] ?? initial(name));
  }
}

interface Frame {
  distance:number;length:number;index:number;count:number;
  tangent:Vector3;normal:Vector3;side:Vector3;
}
const frames=new WeakMap<GeometryData,Frame[]>();
/** Parallel transport avoids the sudden normal flip of a Frenet frame at
 * inflection points. Distribute the residual rotation around closed splines. */
function frameData(data:GeometryData,zUp:boolean) {
  const previous=frames.get(data);
  if(previous) return previous;
  const result:Frame[]=[];
  for(const s of paths(data)) {
    const {start,count,cyclic}=s;
    const pts=data.vertices.slice(start,start+count).map(xyz);
    const tangents:Vector3[]=[],normals:Vector3[]=[],distances:number[]=[0];
    const up=zUp ? new Vector3(0,0,1) : new Vector3(0,1,0);
    const transport=(v:Vector3,a:Vector3,b:Vector3)=>v.clone().applyQuaternion(new Quaternion().setFromUnitVectors(a,b)).normalize();
    for(let j=0;j<count;j++) {
      const a=pts[j].clone().sub(pts[(j+count-1)%count]);
      const b=pts[(j+1)%count].clone().sub(pts[j]);
      if(j) distances.push(distances[j-1]+a.length());
      const tangent=!cyclic && j===0 ? s.first ? xyz(s.first) : b :
        !cyclic && j===count-1 ? s.last ? xyz(s.last) : a : a.normalize().add(b.normalize());
      if(tangent.lengthSq()<1e-20) tangent.copy(tangents[j-1] ?? up);
      tangents.push(tangent.normalize());
      const normal=j ? transport(normals[j-1],tangents[j-1],tangent) : tangent.clone().cross(up);
      if(normal.lengthSq()<1e-12) normal.set(1,0,0);
      normals.push(normal.normalize());
    }
    let correction=0;
    if(cyclic) {
      const last=transport(normals[count-1],tangents[count-1],tangents[0]);
      correction=Math.atan2(tangents[0].dot(last.clone().cross(normals[0])),last.dot(normals[0]))/count;
    }
    const length=distances[count-1]+(cyclic ? pts[count-1].distanceTo(pts[0]) : 0);
    for(let j=0;j<count;j++) {
      const tangent=tangents[j],normal=normals[j].applyAxisAngle(tangent,j*correction+scalar(data,'tilt',start+j));
      result[start+j]={distance:distances[j],index:j,count,length,tangent,normal,side:tangent.clone().cross(normal)};
    }
  }
  frames.set(data,result);
  return result;
}

export function curveField(op:Operation,data:GeometryData|undefined,i:number,zUp:boolean,name:string):GeometryValue {
  if(!data) return 0;
  switch(op) {
    case 'radius':case 'tilt':return scalar(data,op,i);
    case 'exists':return Number(data.attributes?.has(name) ?? false);
    case 'named':return data.attributes?.get(name)?.[i] ?? 0;
  }
  const f=data.splines?.length && frameData(data,zUp)[i];
  if (!f) return 0;
  switch(op) {
    case 'tangent':return f.tangent.toArray();
    case 'curveNormal':return f.normal.toArray();
    case 'curveRotation':{
      // Curve to Points maps local Z onto the path and local X onto its normal.
      const e=new Euler().setFromRotationMatrix(new Matrix4().makeBasis(f.normal,f.side,f.tangent),zUp?'ZYX':'XYZ');
      return [e.x,e.y,e.z];
    }
    case 'splineFactor':return f.length ? f.distance/f.length : 0;
    case 'splineDistance':return f.distance;
    case 'splineLength':return f.length;
    case 'splineIndex':return f.index;
    case 'splineCount':return f.count;
    default:return 0;
  }
}

type PointField=(key:string,index?:number,position?:Vec3)=>number;
type VectorField=(key:string,index?:number,position?:Vec3)=>Vec3;

function bezierPath(knots:CurveKnot[],resolution:number,cyclic:boolean):GeometryData {
  const data=blank();
  const segments=knots.length-(cyclic?0:1);
  const radius=attribute(data,'radius'),tilt=attribute(data,'tilt');
  for(let j=0;j<segments;j++) {
    const a=knots[j],b=knots[(j+1)%knots.length];
    const steps=(a.right || b.left) ? resolution : 1;
    index(data.vertices.length+steps);
    for(let k=0;k<steps;k++) {
      const t=k/steps,u=1-t;
      data.vertices.push(xyz(a.position).multiplyScalar(u**3)
        .addScaledVector(xyz(a.right ?? a.position),3*t*u*u)
        .addScaledVector(xyz(b.left ?? b.position),3*u*t*t)
        .addScaledVector(xyz(b.position),t**3).toArray());
      radius.push((a.radius ?? 1)*u+(b.radius ?? 1)*t);
      tilt.push((a.tilt ?? 0)*u+(b.tilt ?? 0)*t);
    }
  }
  const a=knots[0],b=knots[knots.length-1];
  if (!cyclic) {
    data.vertices.push(b.position);radius.push(b.radius ?? 1);tilt.push(b.tilt ?? 0);
  }
  const first=a.right && xyz(a.right).sub(xyz(a.position)).toArray();
  const last=b.left && xyz(b.position).sub(xyz(b.left)).toArray();
  data.splines=[{start:0,count:data.vertices.length,cyclic,first,last}];
  return data;
}

function primitive(node:GeometryNode,zUp:boolean,num:PointField,vector:VectorField):GeometryData {
  const op=node.op,vertices:Vec3[]=[];
  const up=(x:number,y:number,z=0):Vec3=>zUp ? [x,y,z] : [x,z,-y];
  const polar=(r:number,a:number,h=0)=>up(r*Math.cos(a),r*Math.sin(a),h);
  let cyclic=false;
  switch(op) {
    case 'curveLine':vertices.push(vector('start'),vector('end'));break;
    case 'curvePath':return bezierPath(node.knots!,index(num('resolution'),1),!!num('cyclic'));
    case 'curveBezier':return bezierPath([{position:vector('start'),right:vector('left')},
      {position:vector('end'),left:vector('right')}],index(num('resolution'),1),false);
    case 'curveQuadratic':{
      const n=index(num('resolution'),1);
      const a=xyz(vector('start')),b=xyz(vector('end'));
      const c=xyz(vector('middle'));
      for(let i=0;i<=n;i++) {
        const t=i/n,u=1-t;
        vertices.push(a.clone().multiplyScalar(u*u).addScaledVector(c,2*t*u).addScaledVector(b,t*t).toArray());
      }
      break;
    }
    case 'curveRectangle':{
      const x=num('width')/2,y=num('height')/2;
      vertices.push(up(x,y),up(-x,y),up(-x,-y),up(x,-y));cyclic=true;break;
    }
    case 'curveCircle':case 'curveStar':{
      const star=op==='curveStar',n=index(num(star?'points':'resolution'),3);
      index(star ? n*2 : n);
      const r=num(star?'outer':'radius');
      for(let i=0;i<n;i++) {
        vertices.push(polar(r,i*tau/n));
        if(star) vertices.push(polar(num('inner'),(i+.5)*tau/n+num('twist')));
      }
      cyclic=true;break;
    }
    case 'curveArc':{
      const n=index(num('resolution')),a=num('start'),angle=num('sweep');
      const arc=num('invert') ? angle-(angle<0?-tau:tau) : angle;
      for(let i=0;i<n;i++) vertices.push(polar(num('radius'),a+arc*i/(n-1)));
      if(num('center')) {vertices.push([0,0,0]);cyclic=true;}
      break;
    }
    case 'curveSpiral':{
      const turns=num('rotations'),n=index(Math.round(turns*index(num('resolution'),1)),1);
      const angle=turns*tau*(num('reverse') ? 1 : -1),a=num('startRadius'),b=num('endRadius');
      for(let i=0;i<=n;i++) {
        const t=i/n;vertices.push(polar(a+(b-a)*t,angle*t,num('height')*t));
      }
      break;
    }
    default:invalid('unknown curve primitive.');
  }
  return {vertices,faces:[],splines:[{start:0,count:vertices.length,cyclic}]};
}

function samplePaths(data:GeometryData,op:Operation,zUp:boolean,num:PointField) {
  const output=blank(),frames=frameData(data,zUp);
  output.splines=[];
  for(const [i,s] of paths(data).entries()) {
    const start=output.vertices.length;
    const selected=op==='curveToPoints' || num('selection',i,data.vertices[s.start]);
    const distance=frames[s.start].length;
    const cyclic=op==='setCyclic' && selected ? !!num('cyclic') : s.cyclic;
    const value=(n:number)=>Math.min(distance,Math.max(0,n*(num('mode')===1 ? 1 : distance)));
    const pick=(a:number,t=0)=>{
      const b=(a+1)%s.count+s.start;
      a+=s.start;
      index(output.vertices.length+1);
      output.vertices.push(xyz(data.vertices[a]).lerp(xyz(data.vertices[b]),t).toArray());
      for(const [key,values] of data.attributes ?? []) attribute(output,key)
        .push(mix(values[a] ?? initial(key),values[b] ?? initial(key),t));
    };
    let cursor=0;
    const at=(d:number)=>{
      while(cursor<s.count-1 && frames[s.start+cursor+1].distance<=d) cursor++;
      const end=cursor===s.count-1 ? distance : frames[s.start+cursor+1].distance;
      const begin=frames[s.start+cursor].distance;
      pick(cursor,end===begin ? 0 : (d-begin)/(end-begin));
    };
    const mode=op==='resample' || op==='curveToPoints' ? num('mode') : 2;
    if(selected && op==='trimCurve') {
      const a=value(num('start')),b=value(num('end'));
      at(a);
      const wrapped=cyclic && a>b;
      // A trim endpoint landing on an existing knot can be a few ulps
      // away in accumulated arc length. Keep just the interpolated point.
      const epsilon=distance*1e-10;
      for(let j=0;j<s.count;j++) {
        const d=frames[s.start+j].distance;
        if(d>a+epsilon && (wrapped || d<b-epsilon)) pick(j);
      }
      if(wrapped) {
        cursor=0;
        for(let j=a>=distance-epsilon?1:0;j<s.count && frames[s.start+j].distance<b-epsilon;j++) pick(j);
      }
      if(a<b || wrapped) at(b);
      if(output.vertices.length-start<2) invalid('trimmed spline needs two distinct points.');
    } else if(!selected || mode===2) {
      for(let j=0;j<s.count;j++) pick(selected && op==='reverseCurve' ? s.count-j-1 : j);
    } else {
      const n=index(mode===1 ? Math.floor(distance/Math.max(1e-8,num('length')))+1 : num('count'),cyclic?3:2);
      index(n+start);
      for(let j=0;j<n;j++) at(distance*j/(cyclic ? n : n-1));
    }
    output.splines.push({start,count:output.vertices.length-start,cyclic:cyclic && !(selected && op==='trimCurve')});
  }
  return output;
}

function sweep(data:GeometryData,profile:GeometryData,zUp:boolean,num:PointField) {
  const frames=frameData(data,zUp),out=blank();
  for(const path of paths(data)) for(const section of paths(profile)) {
    const rows=path.count,cols=section.count,start=out.vertices.length;
    index(start+rows*cols);
    for(let j=0;j<rows;j++) {
      const i=path.start+j;
      const p=data.vertices[i],frame=frames[i];
      const r=(num('useRadius') ? scalar(data,'radius',i) : 1)*num('scale',i,p);
      for(let k=0;k<cols;k++) {
        const [x,y,z]=profile.vertices[section.start+k];
        out.vertices.push(xyz(p).addScaledVector(frame.normal,r*x)
          .addScaledVector(frame.side,r*(zUp?y:-z)).addScaledVector(frame.tangent,r*(zUp?z:y)).toArray());
        for(const [name,values] of data.attributes ?? []) attribute(out,name).push(values[i] ?? initial(name));
        if((k+1<cols || section.cyclic) && (j+1<rows || path.cyclic)) {
          const a=start+j*cols,b=start+((j+1)%rows)*cols,q=(k+1)%cols;
          out.faces.push([a+k,a+q,b+q,b+k]);
        }
      }
    }
    if(!path.cyclic && section.cyclic && num('caps')) {
      if(cols>64) invalid('caps require at most 64 profile points.');
      const ring=Array.from({length:cols},(_,j)=>start+j);
      out.faces.push([...ring].reverse(),ring.map(i=>i+(rows-1)*cols));
    }
  }
  return out;
}

export function curveGeometry(node:GeometryNode,zUp:boolean,geo:(key?:string)=>GeometryData,
  num:PointField,vector:VectorField,field:(key:string,i:number,p:Vec3)=>GeometryValue) {
  const op=node.op as Operation;
  switch(op) {
    case 'curveToMesh':return sweep(geo(),geo('profile'),zUp,num);
    case 'resample':case 'curveToPoints':case 'trimCurve':case 'setCyclic':case 'reverseCurve':
      return samplePaths(geo(),op,zUp,num);
    case 'setRadius':case 'setTilt':case 'storeNamed':{
      const data=geo(),out={...data,attributes:new Map(data.attributes)};
      const key=op==='setRadius' ? 'radius' : op==='setTilt' ? 'tilt' : node.attribute ?? 'value';
      const port=op==='storeNamed' ? 'value' : key;
      const prev=data.attributes?.get(key);
      attribute(out,key);
      out.attributes.set(key,data.vertices.map((p,i)=>!num('selection',i,p) ? prev?.[i] ?? initial(key) :
        op==='storeNamed' ? field(port,i,p) : num(port,i,p)));
      return out;
    }
    default:return primitive(node,zUp,num,vector);
  }
}

export function totalLength(data:GeometryData,zUp:boolean) {
  const frames=frameData(data,zUp);
  return paths(data).reduce((total,s)=>total+frames[s.start].length,0);
}
