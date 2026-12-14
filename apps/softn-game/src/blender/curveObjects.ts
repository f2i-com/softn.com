import { evaluateModifier, validateGeometryGraph, type CurveKnot, type GeometryGraph, type GeometryGroup,
  type GeometryNode, type MeshModifier, type Vec3 } from '@softn/game';
import { readGeometryGraph } from './geometryNodes';
import { enabledModifier, type ImportedStack } from './modifiers';
import type { BlendRecord } from './dna';
import type { ControlMesh } from './mesh';

function readSpline(s:BlendRecord) {
  const count=s.int('pntsu'),kind=s.int('type');
  if (s.int('pntsv')!==1 || (kind!==0 && kind!==1)) throw Error('Only poly and Bézier splines are supported.');
  const data=s.ref(kind===1 ? 'bezt' : 'bp');
  if (!data || count<2 || count>8192 || data.count<count) throw Error('Missing or excessive curve points.');
  const knots:CurveKnot[]=[];
  for(let i=0;i<count;i++) {
    const point=data.at(i);
    const radius=point.floats('radius',1)?.[0],tilt=point.floats('alfa',1)?.[0];
    const coords=point.floats('vec',kind===1 ? 9 : 3);
    if(!coords) throw Error('Missing spline coordinates.');
    if(kind===0) knots.push({position:coords as Vec3,radius,tilt});
    else {
      const vector=(start:number)=>coords.slice(start,start+3) as Vec3;
      knots.push({position:vector(3),left:vector(0),right:vector(6),radius,tilt});
    }
  }
  return knots;
}

/** Bring a legacy Curve datablock into the same graph as its first Geometry
 * Nodes modifier. A round bevel is an editable circular profile and sweep. */
export function curveObject(curve:BlendRecord,modifiers:BlendRecord[],stack:ImportedStack,warnings:Set<string>) {
  const empty:ControlMesh={vertices:[],faces:[],slots:[]};
  const root:GeometryGroup={id:'main',name:'Beveled curve',parameters:[],nodes:[],output:''};
  const depth=curve.floats('ext2',1)?.[0] ?? 0;
  const first=modifiers.findIndex(m=>enabledModifier(m));
  let graph:GeometryGraph={up:'Z',groups:[root]};
  if (first>=0 && modifiers[first].type==='NodesModifierData') {
    graph=readGeometryGraph(modifiers[first],warnings);
    if(first) warnings.add('Disabled modifiers before the curve generator were omitted.');
    modifiers.splice(0,first+1);
    if(depth>0) warnings.add('A curve with its own Geometry Nodes output omits the additional object bevel.');
  } else if (!depth || curve.int('bevel_mode')!==0 || curve.ref('bevobj')) {
    throw Error('Curve objects require a round bevel or Geometry Nodes polygon output.');
  }
  const target=graph.groups[0];
  let output='',count=0;
  for(const spline of curve.list('nurb')) {
    if ((count+=spline.int('pntsu'))>8192 || target.nodes.length>=191) throw Error('Too many spline points or paths.');
    const id='path'+target.nodes.length;
    const path:GeometryNode={id,op:'curvePath',knots:readSpline(spline),inputs:{
      resolution:spline.int('resolu') || curve.int('resolu',12),cyclic:spline.int('flagu')&1,
    }};
    target.nodes.push(path);
    if (!output) output=id;
    else {
      const join:GeometryNode={id:'join'+id,op:'join',inputs:{a:{node:output},b:{node:id}}};
      target.nodes.push(join);output=join.id;
    }
    if (spline.int('mat_nr')) warnings.add('Multi-material curves use their first material.');
  }
  if(!output) throw Error('No curve data.');
  if (target===root) {
    root.parameters.push({id:'depth',name:'Bevel depth',type:'value',value:depth},
      {id:'sides',name:'Profile sides',type:'integer',value:4+2*curve.int('bevresol',0)});
    root.nodes.push({id:'circle',op:'curveCircle',inputs:{resolution:{parameter:'sides'},radius:{parameter:'depth'}}},
      {id:'sweep',op:'curveToMesh',inputs:{geometry:{node:output},profile:{node:'circle'},caps:Number(!!(curve.int('flag')&16384))}});
    root.output='sweep';
  } else {
    const input=target.parameters.find(p=>p.type==='geometry');
    if(input) {
      for(const n of target.nodes) for(const [key,socket] of Object.entries(n.inputs))
        if(typeof socket==='object' && 'parameter' in socket && socket.parameter===input.id) n.inputs[key]={node:output};
      target.parameters=target.parameters.filter(p=>p!==input);
    }
  }
  if(curve.ref('taperobj') || curve.floats('ext1',1)?.[0]) warnings.add('Taper objects and curve extrusion are omitted.');
  warnings.add('Curve paths retain editable points and handles. Bevel orientation and radius interpolation may differ.');
  const item:MeshModifier={kind:'geometryNodes',enabled:true,graph:validateGeometryGraph(graph)};
  const source=evaluateModifier(empty,item,{upAxis:2});
  stack.items.push(item);
  return source;
}
