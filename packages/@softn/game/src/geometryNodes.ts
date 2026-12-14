import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { validateMesh } from './modeling';
import type { PolygonMesh, Vec3 } from './project';
import { appendData, curveDefaults, curveField, curveGeometry, curveOperations, totalLength,
  type CurveKnot, type GeometryData } from './geometryCurves';
export type { CurveKnot } from './geometryCurves';
import { pointDefaults, pointDomain, pointField, pointGeometry, pointOperations, pointOutput } from './geometryPoints';
export { createScatterGraph } from './geometryPoints';

export type GeometryValue = number | Vec3;
export type GeometrySocket = GeometryValue | { node:string } | { parameter:string };
export interface GeometryParameter {
  id:string;
  name:string;
  type:'value'|'integer'|'vector'|'geometry';
  value?:GeometryValue;
}

export const geometryOperations = {
  source:'Original mesh', cube:'Cube', grid:'Grid', cylinder:'Cylinder', cone:'Cone', sphere:'UV sphere',
  line:'Mesh line', circle:'Mesh circle', transform:'Transform', setPosition:'Set position', extrude:'Extrude faces',
  instance:'Instance on points', realize:'Realize instances', join:'Join geometry', group:'Node group',
  value:'Value', position:'Position', index:'Index', combine:'Combine XYZ', separate:'Separate XYZ',
  math:'Math', vectorMath:'Vector math',
  ...curveOperations,
  ...pointOperations,
} as const;
export const geometryMath = ['add','subtract','multiply','divide','sin','cos','tan','power','min','max','absolute','round',
  'floor','ceil','modulo','sqrt','multiplyAdd'] as const;
export const geometryVectorMath = ['add','subtract','multiply','divide','scale','cross','normalize'] as const;

export type GeometryOperation = keyof typeof geometryOperations;
export interface GeometryNode {
  id:string;
  op:GeometryOperation;
  name?:string;
  inputs:Record<string,GeometrySocket>;
  /** Referenced definition for a group instance. */
  group?:string;
  operation?:typeof geometryMath[number]|typeof geometryVectorMath[number];
  /** Constant point-domain name for Store Named Attribute and Named Attribute. */
  attribute?:string;
  /** Poly/Bézier path controls are graph-local and use absolute handles. */
  knots?:CurveKnot[];
  axis?:0|1|2;
  location?:[number,number];
}
export interface GeometryGroup {
  id:string;
  name:string;
  parameters:GeometryParameter[];
  nodes:GeometryNode[];
  output:string;
}
export interface GeometryGraph {
  /** The first group is the root. Other definitions can be called multiple times. */
  groups:GeometryGroup[];
  /** Blender uses local Z up. Studio uses local Y up. Rotation sockets use radians. */
  up?:'Y'|'Z';
}

const zero:Vec3=[0,0,0],one:Vec3=[1,1,1];
type Defaults=Record<string,GeometryValue|null>;
const defaults:Record<GeometryOperation,Defaults>={
  source:{},cube:{size:one},grid:{width:2,height:2,columns:3,rows:3},
  cylinder:{vertices:16,radius:1,depth:2,sides:1,fill:1},cone:{vertices:16,radius:1,top:0,depth:2,sides:1,fill:1},
  sphere:{segments:16,rings:8,radius:1},
  line:{count:5,start:zero,offset:[1,0,0],endpoints:0},circle:{count:8,radius:2,fill:0},
  transform:{geometry:null,translation:zero,rotation:zero,scale:one},
  setPosition:{geometry:null,selection:1,position:zero,offset:zero},
  extrude:{geometry:null,selection:1,offset:zero,scale:1},
  instance:{points:null,instance:null,selection:1,rotation:zero,scale:one},
  realize:{geometry:null},join:{a:null,b:null},group:{},
  value:{value:1},position:{},index:{},combine:{x:0,y:0,z:0},separate:{vector:zero},
  math:{a:0,b:1,c:0},vectorMath:{a:zero,b:one,scale:1},
  ...curveDefaults,
  ...pointDefaults,
};

/** Null defaults are geometry sockets. Unwired geometry reads the control mesh. */
export function geometryInputs(graph:GeometryGraph,node:GeometryNode):Defaults {
  if (node.op==='group') {
    const group=graph.groups.find(g=>g.id===node.group);
    return Object.fromEntries((group?.parameters ?? []).map(p=>[p.id,p.type==='geometry' ? null : p.value!]));
  }
  return defaults[node.op];
}

export function geometryOutput(op:GeometryOperation) {
  if(Object.hasOwn(pointOperations,op)) return pointOutput(op as keyof typeof pointOperations);
  if (op==='position' || op==='combine' || op==='vectorMath' || op==='tangent' || op==='curveNormal' ||
    op==='curveRotation') return 'vector';
  if (op==='value' || op==='math' || op==='index' || op==='separate' || op==='exists' || op==='named' ||
    op==='splineFactor' || op==='splineDistance' || op==='splineIndex' || op==='splineLength' ||
    op==='splineCount' || op==='curveLength' || op==='radius' || op==='tilt') return 'value';
  return 'geometry';
}

export function createGeometryGraph():GeometryGraph {
  return {up:'Y',groups:[{id:'main',name:'Radial copies',output:'copies',parameters:[
    {id:'count',name:'Count',type:'integer',value:8},{id:'radius',name:'Radius',type:'value',value:2},
    {id:'size',name:'Scale',type:'vector',value:[.45,.45,.45]}
  ],nodes:[
    {id:'source',op:'source',inputs:{}},
    {id:'ring',op:'circle',inputs:{count:{parameter:'count'},radius:{parameter:'radius'}}},
    {id:'copies',op:'instance',inputs:{points:{node:'ring'},instance:{node:'source'},scale:{parameter:'size'}}},
  ]}]};
}

/** An editable swept profile with a point field taper and equal-distance rings. */
export function createCurveGraph():GeometryGraph {
  return {up:'Y',groups:[{id:'main',name:'Spiral sweep',output:'sweep',parameters:[
    {id:'turns',name:'Turns',type:'value',value:2.5},
    {id:'height',name:'Rise',type:'value',value:3},
    {id:'thickness',name:'Thickness',type:'value',value:.16},
    {id:'samples',name:'Samples',type:'integer',value:96},
  ],nodes:[
    {id:'coil',op:'curveSpiral',inputs:{rotations:{parameter:'turns'},height:{parameter:'height'},endRadius:.55}},
    {id:'resample',op:'resample',inputs:{geometry:{node:'coil'},count:{parameter:'samples'}}},
    {id:'factor',op:'splineFactor',inputs:{}},
    {id:'taper',op:'math',operation:'multiplyAdd',inputs:{a:{node:'factor'},b:-.7,c:1}},
    {id:'radius',op:'setRadius',inputs:{geometry:{node:'resample'},radius:{node:'taper'}}},
    {id:'profile',op:'curveCircle',inputs:{radius:{parameter:'thickness'},resolution:10}},
    {id:'sweep',op:'curveToMesh',inputs:{geometry:{node:'radius'},profile:{node:'profile'}}},
  ]}]};
}

const id = (s:string)=>typeof s==='string' && /^[\w-]{1,80}$/.test(s);
const number = (n:unknown)=>typeof n==='number' && Number.isFinite(n) && Math.abs(n)<=1e6;
const vector = (a:unknown)=>Array.isArray(a) && a.length===3 && a.every(number);
const label = (s:string)=>typeof s==='string' && !!s.trim() && s.length<=80;
function fail(text:string):never {throw new Error('Geometry Nodes: '+text);}

export function validateGeometryGraph(graph:GeometryGraph):GeometryGraph {
  if (!graph || !Array.isArray(graph.groups) || !graph.groups.length || graph.groups.length>16 ||
      (graph.up!==undefined && graph.up!=='Z' && graph.up!=='Y')) fail('use 1 to 16 groups.');
  const groups=new Map<string,GeometryGroup>();
  let limit=192,knots=8192;
  for (const g of graph.groups) {
    if (!g || !id(g.id) || !label(g.name) || groups.has(g.id) || !Array.isArray(g.nodes) ||
      !Array.isArray(g.parameters) || g.parameters.length>32 || (limit-=g.nodes.length)<0) fail('invalid group or too many nodes.');
    groups.set(g.id,g);
    const names=new Set<string>();
    for (const p of g.parameters) {
      if (!p || !id(p.id) || names.has(p.id) || !label(p.name) ||
        !(p.type==='geometry' || (p.type==='vector' ? vector(p.value) :
          (p.type==='value' || p.type==='integer' && Number.isInteger(p.value)) && number(p.value)))) fail('invalid group input.');
      names.add(p.id);
    }
  }
  const visiting=new Set<GeometryGroup>(),finished=new Set<GeometryGroup>();
  function check(g:GeometryGroup) {
    if (finished.has(g)) return;
    if (visiting.has(g)) fail('recursive group reference.');
    visiting.add(g);
    const nodes=new Map<string,GeometryNode>();
    for (const n of g.nodes) {
      if (!n || !id(n.id) || nodes.has(n.id) || !Object.hasOwn(geometryOperations,n.op) ||
        !n.inputs || typeof n.inputs!=='object' || Array.isArray(n.inputs) ||
        (n.name!==undefined && !label(n.name)) ||
        (n.attribute!==undefined && !label(n.attribute)) ||
        (n.location!==undefined && (!Array.isArray(n.location) || n.location.length!==2 || !n.location.every(number))) ||
        (n.axis!==undefined && ![0,1,2].includes(n.axis)) ||
        (n.operation!==undefined && !(n.op==='math' ? geometryMath : geometryVectorMath).some(op=>op===n.operation))) fail('invalid node.');
      if (n.op==='group') check(groups.get(n.group!) ?? fail('missing group.'));
      if (n.op==='curvePath' || n.knots!==undefined) {
        if (n.op!=='curvePath' || !Array.isArray(n.knots) || n.knots.length<2 || (knots-=n.knots.length)<0 ||
          n.knots.some(k=>!k || !vector(k.position) || (k.left!==undefined && !vector(k.left)) ||
            (k.right!==undefined && !vector(k.right)) || (k.radius!==undefined && !number(k.radius)) ||
            (k.tilt!==undefined && !number(k.tilt)))) fail('check spline control points and handles.');
      }
      nodes.set(n.id,n);
    }
    if (!nodes.has(g.output) || geometryOutput(nodes.get(g.output)!.op)!=='geometry') fail('choose a geometry output.');
    const seen=new Set<string>(),path=new Set<string>();
    function visit(n:GeometryNode) {
      if (seen.has(n.id)) return;
      if (path.has(n.id)) fail('cyclic connection.');
      path.add(n.id);
      const ports=geometryInputs(graph,n);
      for (const [key,v] of Object.entries(n.inputs)) {
        if (!Object.hasOwn(ports,key)) fail('unknown input '+key+'.');
        let geometry=false;
        if (typeof v==='object' && v && !Array.isArray(v)) {
          if ('node' in v) {
            const other=nodes.get(v.node) ?? fail('missing node.');
            visit(other);
            geometry=geometryOutput(other.op)==='geometry';
          } else {
            const p=g.parameters.find(p=>p.id===v.parameter) ?? fail('missing parameter.');
            geometry=p.type==='geometry';
          }
        } else if (!number(v) && !vector(v)) fail('invalid socket value.');
        if (geometry!==(ports[key]===null)) fail('geometry and numeric inputs cannot be mixed.');
      }
      path.delete(n.id);
      seen.add(n.id);
    }
    for (const node of g.nodes) visit(node);
    visiting.delete(g);
    finished.add(g);
  }
  graph.groups.forEach(check);
  return graph;
}

const scalar=(v:GeometryValue)=>typeof v==='number' ? v : (v[0]+v[1]+v[2])/3;
const vec=(v:GeometryValue):Vec3=>typeof v==='number' ? [v,v,v] : v;
const xyz=(v:GeometryValue)=>new Vector3(...vec(v));
const count=(v:number,min:number,max:number)=>{
  if (!Number.isFinite(v) || v>max) fail('reduce the element count to '+max+' or fewer.');
  return Math.max(min,Math.trunc(v));
};
const checkSize=(v:number,f:number)=>{
  if (v>8192 || f>8192) fail('result exceeds 8,192 vertices or faces.');
};
const empty=():GeometryData=>({vertices:[],faces:[]});
const matrix=(translation:Vec3,rotation:Vec3,scale:Vec3,blender:boolean)=>
  new Matrix4().compose(xyz(translation),new Quaternion().setFromEuler(new Euler(...rotation,blender?'ZYX':'XYZ')),xyz(scale));
function append(out:GeometryData,input:GeometryData,m?:Matrix4) {
  const start=out.vertices.length;
  checkSize(start+input.vertices.length,out.faces.length+input.faces.length);
  const flip=m && m.determinant()<0;
  appendData(out,input,start,m);
  for (const p of input.vertices) out.vertices.push(m ? xyz(p).applyMatrix4(m).toArray() : p);
  for (const f of input.faces) {
    const indices=f.map(i=>i+start);
    out.faces.push(flip ? indices.reverse() : indices);
  }
}
function arithmetic(operation:GeometryNode['operation'],a:number,b:number,c:number) {
  switch(operation) {
    case 'subtract':return a-b;
    case 'multiply':return a*b;
    case 'divide':return b ? a/b : 0;
    case 'sin':return Math.sin(a);
    case 'cos':return Math.cos(a);
    case 'tan':return Math.tan(a);
    case 'power':return a**b;
    case 'min':return Math.min(a,b);
    case 'max':return Math.max(a,b);
    case 'absolute':return Math.abs(a);
    case 'round':return Math.round(a);
    case 'floor':return Math.floor(a);
    case 'ceil':return Math.ceil(a);
    case 'modulo':return b ? a%b : 0;
    case 'sqrt':return Math.sqrt(Math.max(a,0));
    case 'multiplyAdd':return a*b+c;
    default:return a+b;
  }
}

function surface(op:GeometryOperation,num:(name:string)=>number,zUp:boolean) {
  const mesh=empty();
  const up=(x:number,y:number,z:number):Vec3=>zUp ? [x,y,z] : [x,z,-y];
  if (op==='grid') {
    const nx=count(num('columns'),2,4096),ny=count(num('rows'),2,4096);
    checkSize(nx*ny,(nx-1)*(ny-1));
    const w=num('width'),h=num('height');
    for(let i=0;i<nx;i++) for(let j=0;j<ny;j++) {
      mesh.vertices.push(up(w*(i/(nx-1)-.5),h*(j/(ny-1)-.5),0));
      const a=i*ny+j;
      if (i && j) mesh.faces.push([a-ny-1,a-1,a,a-ny]);
    }
    return mesh;
  }
  const sphere=op==='sphere';
  const n=count(num(sphere?'segments':'vertices'),3,sphere ? 512 : 64);
  const rings=sphere ? count(num('rings'),2,512) : count(num('sides'),1,512);
  const radius=num('radius'),top=op==='cone' ? num('top') : radius;
  const depth=sphere ? 2*radius : num('depth');
  const fill=sphere ? 0 : num('fill');
  checkSize(n*(rings-1)+2,n*rings);
  let prev:number[]=[];
  for(let j=0;j<=rings;j++) {
    const angle=Math.PI*j/rings;
    const z=sphere ? Math.cos(angle)*radius : ((op==='cone'?1:.5)-j/rings)*depth;
    const r=sphere ? Math.sin(angle)*radius : top+(radius-top)*j/rings;
    const pole=Math.abs(r)<1e-10;
    const row:number[]=[];
    for(let i=0;i<(pole?1:n);i++) {
      const a=(i+(sphere ? 1 : 0))*Math.PI*2/n;
      row.push(mesh.vertices.push(up(r*Math.cos(a),r*Math.sin(a),z))-1);
    }
    if (j) for(let i=0;i<n;i++) {
      const k=(i+1)%n;
      const bottom=pole ? row : [row[i],row[k]];
      const upper=prev.length===1 ? prev : [prev[k],prev[i]];
      mesh.faces.push([...bottom,...upper]);
    }
    if (!sphere && !pole && (j===0 || j===rings)) {
      cap(mesh,j ? [...row].reverse() : row,up(0,0,z),fill);
    }
    prev=row;
  }
  return mesh;
}

function cap(mesh:PolygonMesh,row:number[],center:Vec3,fill:number) {
  if (fill===1) mesh.faces.push(row);
  if (fill===2) {
    const hub=mesh.vertices.push(center)-1;
    for(let i=0;i<row.length;i++) mesh.faces.push([hub,row[i],row[(i+1)%row.length]]);
  }
}

type Field=(index:number,position:Vec3)=>GeometryValue;
type Product=GeometryData|Field;
const constant=(v:GeometryValue):Field=>()=>v;

/** Evaluate in graph-local coordinates. Instances become polygons, including
 * nested instances. The authoring graph remains separate from game geometry. */
export function evaluateGeometryGraph(graph:GeometryGraph,mesh:PolygonMesh,up:1|2=1):PolygonMesh {
  validateGeometryGraph(graph);
  const zUp=graph.up==='Z';
  function convert(input:PolygonMesh,intoZ:boolean):PolygonMesh {
    if ((up===2)===zUp) return input;
    return {vertices:input.vertices.map(([x,y,z])=>intoZ ? [x,-z,y] : [x,z,-y]),faces:input.faces};
  }
  const source=convert(mesh,zUp);
  // Fields are sampled synchronously by their consuming geometry node, even
  // through group sockets. Resolve all input products before setting the domain.
  let domain:GeometryData|undefined;
  let work=2000000, calls=512;
  function spend(n=1) { if ((work-=n)<0) fail('evaluation budget exceeded.'); }
  function evaluate(g:GeometryGroup,args:Map<string,Product>):GeometryData {
    if (--calls<0) fail('too many nested calls.');
    const cache=new Map<string,Product>();
    const nodes=new Map(g.nodes.map(n=>[n.id,n]));
    function result(id:string):Product {
      const cached=cache.get(id);
      if (cached) return cached;
      const n=nodes.get(id)!;
      const ports=geometryInputs(graph,n);
      const inputs=new Map<string,Product>();
      for(const [key,base] of Object.entries(ports)) {
        const value=n.inputs[key] ?? base;
        let input:Product;
        if (value===null) input=source;
        else if (typeof value==='number' || Array.isArray(value)) input=constant(value);
        else if ('node' in value) input=result(value.node);
        else input=args.get(value.parameter)!;
        inputs.set(key,input);
      }
      const make=():Product=>{
        const field=(k:string,i=0,p=zero)=>(inputs.get(k) as Field)(i,p);
        const geo=(k='geometry')=>inputs.get(k) as GeometryData;
        domain=geo(n.op==='instance' ? 'points' : 'geometry');
        const num=(k:string,i=0,p=zero)=>scalar(field(k,i,p));
        const vector=(k:string,i=0,p=zero)=>vec(field(k,i,p));
        const out=empty();
        if(Object.hasOwn(pointOperations,n.op)) {
          if(geometryOutput(n.op)==='geometry') return pointGeometry(n,geo(),num,vector,data=>{domain=data;});
          return (i,p)=>pointField(n,domain,i,zUp,k=>num(k,i,p),k=>vector(k,i,p));
        }
        switch(n.op) {
          case 'source':return source;
          case 'group':return evaluate(graph.groups.find(sub=>sub.id===n.group)!,inputs);
          case 'curveLength':return constant(totalLength(geo(),zUp));
          case 'splineFactor':case 'splineDistance':case 'splineLength':case 'splineIndex':case 'splineCount':
          case 'tangent':case 'curveNormal':case 'curveRotation':case 'radius':case 'tilt':case 'named':case 'exists':{
            const operation=n.op;
            return i=>curveField(operation,domain,i,zUp,n.attribute ?? 'value');
          }
          case 'index':return i=>i;
          case 'position':return (_,p)=>p;
          case 'value':return (i,p)=>num('value',i,p);
          case 'math':return (i,p)=>arithmetic(n.operation,num('a',i,p),num('b',i,p),num('c',i,p));
          case 'combine':return (i,p)=>[num('x',i,p),num('y',i,p),num('z',i,p)];
          case 'separate':return (i,p)=>vector('vector',i,p)[n.axis ?? 0];
          case 'vectorMath':return (i,p)=>{
            const a=xyz(field('a',i,p)),b=xyz(field('b',i,p));
            switch(n.operation) {
              case 'scale':return a.multiplyScalar(num('scale',i,p)).toArray();
              case 'cross':return a.cross(b).toArray();
              case 'normalize':return a.normalize().toArray();
              case 'subtract':return a.sub(b).toArray();
              case 'multiply':return a.multiply(b).toArray();
              case 'divide':return a.toArray().map((v,i)=>b.getComponent(i) ? v/b.getComponent(i) : 0) as Vec3;
              default:return a.add(b).toArray();
            }
          };
          case 'cube':{
            const [w,h,d]=vector('size');
            for (const z of [-.5,.5]) for (const y of [-.5,.5]) for (const x of [-.5,.5]) {
              out.vertices.push([x*w,y*h,z*d]);
            }
            out.faces=[[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[1,3,7,5],[0,4,6,2]];
            return out;
          }
          case 'grid':case 'cylinder':case 'cone':case 'sphere':return surface(n.op,num,zUp);
          case 'line':case 'circle':{
            const amount=count(num('count'),n.op==='line'?1:3,8192);
            for(let i=0;i<amount;i++) {
              if (n.op==='line') {
                const start=xyz(field('start')),offset=xyz(field('offset'));
                out.vertices.push((num('endpoints') ? start.lerp(offset,i/Math.max(1,amount-1)) :
                  start.addScaledVector(offset,i)).toArray());
              }
              else {
                const angle=i*Math.PI*2/amount,r=num('radius');
                const x=r*Math.cos(angle),y=r*Math.sin(angle);
                out.vertices.push(zUp ? [x,y,0] : [x,0,-y]);
              }
            }
            if (n.op==='circle') cap(out,out.vertices.map((_,i)=>i),zero,num('fill'));
            return out;
          }
          case 'extrude':{
            // Individual faces have independent rims. Selection and offset fields
            // use the face index and center instead of a corner's point index.
            const base=geo();
            domain=pointDomain(base,2);
            out.vertices=base.vertices.slice();
            base.faces.forEach((face,i)=>{
              const center=new Vector3(),normal=new Vector3();
              face.forEach((v,j)=>{
                const a=xyz(base.vertices[v]);
                center.add(a);normal.add(a.cross(xyz(base.vertices[face[(j+1)%face.length]])));
              });
              const p=center.divideScalar(face.length).toArray();
              if (!num('selection',i,p)) {out.faces.push(face);return;}
              checkSize(out.vertices.length+face.length,out.faces.length+face.length+1);
              const offset=(n.inputs.offset===undefined ? normal.normalize() : xyz(field('offset',i,p)))
                .multiplyScalar(num('scale',i,p));
              const rim=face.map(v=>out.vertices.push(xyz(base.vertices[v]).add(offset).toArray())-1);
              out.faces.push(rim);
              face.forEach((v,j)=>{
                const k=(j+1)%face.length;
                out.faces.push([v,face[k],rim[k],rim[j]]);
              });
            });
            return out;
          }
          case 'transform':append(out,geo(),matrix(vector('translation'),vector('rotation'),vector('scale'),zUp));return out;
          case 'setPosition':return {...geo(),vertices:geo().vertices.map((p,i)=>{
            if (!num('selection',i,p)) return p;
            const start=n.inputs.position!==undefined ? vector('position',i,p) : p;
            return xyz(start).add(xyz(field('offset',i,p))).toArray();
          })};
          case 'instance':
            geo('points').vertices.forEach((p,i)=>{
              if (num('selection',i,p)) append(out,geo('instance'),matrix(p,vector('rotation',i,p),vector('scale',i,p),zUp));
            });
            return out;
          case 'realize':return geo();
          case 'join':append(out,geo('a'));append(out,geo('b'));return out;
          default:return curveGeometry(n,zUp,geo,num,vector,field);
        }
      };
      let value=make();
      if (typeof value==='function') {
        const compute=value;
        value=(i,p)=>{spend();return compute(i,p);};
      } else {
        checkSize(value.vertices.length,value.faces.length);
        if((value.attributes?.size ?? 0)>16) fail('use at most 16 point attributes.');
        spend(value.vertices.length+value.faces.reduce((sum,f)=>sum+f.length,0));
        spend(value.vertices.length*(value.attributes?.size ?? 0));
      }
      cache.set(id,value);
      return value;
    }
    return result(g.output) as GeometryData;
  }
  const root=graph.groups[0];
  const args=new Map<string,Product>(root.parameters.map(p=>[p.id,p.type==='geometry' ? source : constant(p.value!)]));
  const geometry=evaluate(root,args);
  if (!geometry.faces.length) fail('choose a polygon output or instance a mesh on these points.');
  return validateMesh(convert(geometry,up===2));
}
