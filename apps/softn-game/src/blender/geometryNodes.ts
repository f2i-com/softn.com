import { validateGeometryGraph,type GeometryGraph,type GeometryGroup,type GeometryNode,type GeometryOperation,
  type GeometrySocket,type GeometryValue,type GeometryParameter,type Vec3 } from '@softn/game';
import type { BlendRecord } from './dna';

const operations:Record<string,[GeometryOperation,Record<string,string>]> = {
  GeometryNodeMeshCube:['cube',{size:'Size'}],
  GeometryNodeMeshGrid:['grid',{width:'Size X',height:'Size Y',columns:'Vertices X',rows:'Vertices Y'}],
  GeometryNodeMeshCylinder:['cylinder',{vertices:'Vertices',radius:'Radius',depth:'Depth',sides:'Side Segments'}],
  GeometryNodeMeshCone:['cone',{vertices:'Vertices',top:'Radius Top',radius:'Radius Bottom',depth:'Depth',sides:'Side Segments'}],
  GeometryNodeMeshUVSphere:['sphere',{segments:'Segments',rings:'Rings',radius:'Radius'}],
  GeometryNodeMeshCircle:['circle',{count:'Vertices',radius:'Radius'}],
  GeometryNodeMeshLine:['line',{count:'Count',start:'Start Location',offset:'Offset'}],
  GeometryNodeTransform:['transform',{geometry:'Geometry',translation:'Translation',rotation:'Rotation',scale:'Scale'}],
  GeometryNodeSetPosition:['setPosition',{geometry:'Geometry',selection:'Selection',position:'Position',offset:'Offset'}],
  GeometryNodeExtrudeMesh:['extrude',{geometry:'Mesh',selection:'Selection',offset:'Offset',scale:'Offset Scale'}],
  GeometryNodeInstanceOnPoints:['instance',{points:'Points',instance:'Instance',selection:'Selection',rotation:'Rotation',scale:'Scale'}],
  GeometryNodeRealizeInstances:['realize',{geometry:'Geometry'}],
  GeometryNodeJoinGeometry:['join',{}],GeometryNodeGroup:['group',{}],
  ShaderNodeValue:['value',{}],FunctionNodeInputInt:['value',{}],
  GeometryNodeInputPosition:['position',{}],GeometryNodeInputIndex:['index',{}],
  ShaderNodeCombineXYZ:['combine',{x:'X',y:'Y',z:'Z'}],ShaderNodeSeparateXYZ:['separate',{vector:'Vector'}],
  ShaderNodeMath:['math',{a:'Value',b:'Value_001',c:'Value_002'}],
  ShaderNodeVectorMath:['vectorMath',{a:'Vector',b:'Vector_001',scale:'Scale'}],
  GeometryNodeCurvePrimitiveLine:['curveLine',{start:'Start',end:'End'}],
  GeometryNodeCurvePrimitiveCircle:['curveCircle',{resolution:'Resolution',radius:'Radius'}],
  GeometryNodeCurveStar:['curveStar',{points:'Points',inner:'Inner Radius',outer:'Outer Radius',twist:'Twist'}],
  GeometryNodeCurveSpiral:['curveSpiral',{resolution:'Resolution',rotations:'Rotations',startRadius:'Start Radius',
    endRadius:'End Radius',height:'Height',reverse:'Reverse'}],
  GeometryNodeCurvePrimitiveQuadrilateral:['curveRectangle',{width:'Width',height:'Height'}],
  GeometryNodeCurveArc:['curveArc',{resolution:'Resolution',radius:'Radius',start:'Start Angle',
    sweep:'Sweep Angle',center:'Connect Center',invert:'Invert Arc'}],
  GeometryNodeCurveQuadraticBezier:['curveQuadratic',{resolution:'Resolution',start:'Start',middle:'Middle',end:'End'}],
  GeometryNodeCurvePrimitiveBezierSegment:['curveBezier',{resolution:'Resolution',start:'Start',left:'Start Handle',
    right:'End Handle',end:'End'}],
  GeometryNodeResampleCurve:['resample',{geometry:'Curve',selection:'Selection',count:'Count',length:'Length'}],
  GeometryNodeCurveToMesh:['curveToMesh',{geometry:'Curve',profile:'Profile Curve',scale:'Scale',caps:'Fill Caps'}],
  GeometryNodeCurveToPoints:['curveToPoints',{geometry:'Curve',count:'Count',length:'Length'}],
  GeometryNodeTrimCurve:['trimCurve',{geometry:'Curve',selection:'Selection',start:'Start',end:'End'}],
  GeometryNodeReverseCurve:['reverseCurve',{geometry:'Curve',selection:'Selection'}],
  GeometryNodeSetSplineCyclic:['setCyclic',{geometry:'Geometry',selection:'Selection',cyclic:'Cyclic'}],
  GeometryNodeSetCurveRadius:['setRadius',{geometry:'Curve',selection:'Selection',radius:'Radius'}],
  GeometryNodeSetCurveTilt:['setTilt',{geometry:'Curve',selection:'Selection',tilt:'Tilt'}],
  GeometryNodeSplineParameter:['splineFactor',{}],GeometryNodeSplineLength:['splineLength',{}],
  GeometryNodeCurveLength:['curveLength',{geometry:'Curve'}],
  GeometryNodeInputRadius:['radius',{}],GeometryNodeInputCurveTilt:['tilt',{}],GeometryNodeInputTangent:['tangent',{}],
  GeometryNodeStoreNamedAttribute:['storeNamed',{geometry:'Geometry',selection:'Selection',value:'Value'}],
  GeometryNodeInputNamedAttribute:['named',{}],
  GeometryNodeDistributePointsOnFaces:['distribute',{geometry:'Mesh',selection:'Selection',density:'Density',seed:'Seed'}],
  GeometryNodeInputNormal:['normal',{}],GeometryNodeInputID:['id',{}],GeometryNodeInputMeshFaceArea:['faceArea',{}],
  GeometryNodeSetID:['setID',{geometry:'Geometry',selection:'Selection',id:'ID'}],
  GeometryNodeMeshToPoints:['meshToPoints',{geometry:'Mesh',selection:'Selection',position:'Position',radius:'Radius'}],
  GeometryNodePoints:['points',{count:'Count',position:'Position',radius:'Radius'}],
  GeometryNodeSetPointRadius:['setRadius',{geometry:'Points',selection:'Selection',radius:'Radius'}],
  GeometryNodePointsToVertices:['filter',{geometry:'Points',selection:'Selection'}],
  GeometryNodeDeleteGeometry:['filter',{geometry:'Geometry',selection:'Selection'}],
  GeometryNodeSeparateGeometry:['filter',{geometry:'Geometry',selection:'Selection'}],
  GeometryNodeSwitch:['switchValue',{condition:'Switch',off:'False',on:'True'}],
  FunctionNodeRandomValue:['randomFloat',{min:'Min_001',max:'Max_001',seed:'Seed',id:'ID'}],
  FunctionNodeAlignEulerToVector:['align',{rotation:'Rotation',factor:'Factor',vector:'Vector'}],
  FunctionNodeAlignRotationToVector:['align',{rotation:'Rotation',factor:'Factor',vector:'Vector'}],
  FunctionNodeRotateRotation:['rotate',{rotation:'Rotation',by:'Rotate By'}],
  FunctionNodeRotateVector:['rotateVector',{rotation:'Rotation',vector:'Vector'}],
  FunctionNodeAxisAngleToRotation:['axisAngle',{axis:'Axis',angle:'Angle'}],
  FunctionNodeInvertRotation:['invertRotation',{rotation:'Rotation'}],
  FunctionNodeCompare:['compare',{a:'A',b:'B',epsilon:'Epsilon'}],
  FunctionNodeBooleanMath:['boolean',{a:'Boolean',b:'Boolean_001'}],
  FunctionNodeInputVector:['combine',{}],
};
const math:Record<number,GeometryNode['operation']> = {0:'add',1:'subtract',2:'multiply',3:'divide',4:'sin',5:'cos',6:'tan',
  10:'power',12:'min',13:'max',14:'round',17:'modulo',18:'absolute',20:'floor',21:'ceil',23:'sqrt',36:'multiplyAdd'};
const vectorMath:Record<number,GeometryNode['operation']> = {0:'add',1:'subtract',2:'multiply',3:'divide',
  4:'cross',10:'scale',11:'normalize'};
const key=(s:BlendRecord)=>s.string('identifier') || s.string('name');
const failure=(text:string):never=>{throw new Error('Geometry Nodes: '+text);};

function literal(socket:BlendRecord|undefined):GeometryValue|undefined {
  const d=socket?.ref('default_value');
  if (!d) return;
  switch(d.type) {
    case 'bNodeSocketValueInt':case 'bNodeSocketValueBoolean':return d.int('value');
    case 'bNodeSocketValueFloat':return d.floats('value',1)?.[0];
    case 'bNodeSocketValueVector':return d.floats('value',3) as Vec3;
    case 'bNodeSocketValueRotation':return d.floats('value_euler',3) as Vec3;
  }
}

// Socket identifiers, not display names, bind ID properties and group links.
function overrides(mod:BlendRecord) {
  const props=mod.embedded('settings')?.ref('properties')?.embedded('data');
  const result=new Map<string,GeometryValue>();
  for (const p of props?.list('group') ?? []) {
    const d=p.embedded('data'),name=p.string('name');
    if (!d) continue;
    const type=p.int('type');
    if (type===1 || type===10) result.set(name,d.int('val'));
    if (type===2) result.set(name,d.floats('val',1)?.[0] ?? 0);
    if (type===8) {
      const bytes=new DataView(new ArrayBuffer(8));
      bytes.setInt32(0,d.int('val'),d.little);
      bytes.setInt32(4,d.int('val2'),d.little);
      result.set(name,bytes.getFloat64(0,d.little));
    }
    if (type===5 && p.int('len')===3) {
      const data=d.ref('pointer')?.data;
      const width=p.int('subtype')===8 ? 8 : 4;
      if (data && data.byteLength>=3*width) result.set(name,[0,1,2].map(i=>
        width===8 ? data.getFloat64(i*width,d.little) : data.getFloat32(i*width,d.little)) as Vec3);
    }
  }
  return result;
}

export function readGeometryGraph(mod:BlendRecord,warnings:Set<string>):GeometryGraph {
  const values=overrides(mod);
  const graph:GeometryGraph={groups:[],up:'Z'};
  const known=new Map<DataView,GeometryGroup>();
  const identifiers=new Map<GeometryGroup,string[]>();
  let remaining=192;
  function group(tree:BlendRecord):GeometryGroup {
    const prior=known.get(tree.data);
    if (prior) return prior;
    if (graph.groups.length>=16) failure('too many groups.');
    const def:GeometryGroup={id:'g'+graph.groups.length,name:tree.embedded('id')?.string('name').slice(2,82) || 'Geometry',
      parameters:[],nodes:[],output:''};
    known.set(tree.data,def);
    graph.groups.push(def);
    const nodes=[...tree.list('nodes')];
    const outputs=nodes.filter(n=>n.string('idname')==='NodeGroupOutput');
    const target=outputs.find(n=>n.int('flag')&64) ?? outputs[0] ?? failure('missing group output.');
    const socket=[...target.list('inputs')].find(s=>s.string('idname')==='NodeSocketGeometry') ?? failure('group needs a geometry output.');
    const links=new Map<DataView,BlendRecord[]>();
    for (const link of tree.list('links')) {
      const s=link.ref('tosock');
      if (!s || link.int('flag')&16) continue;
      const incoming=links.get(s.data) ?? [];
      incoming.push(link);
      links.set(s.data,incoming);
    }
    const parameters=new Map<string,GeometryParameter>();
    for (const input of nodes.filter(n=>n.string('idname')==='NodeGroupInput')) for (const s of input.list('outputs')) {
      const id=key(s),kind=s.string('idname');
      if (parameters.has(id) || kind==='NodeSocketVirtual') continue;
      const value=(graph.groups[0]===def ? values.get(id) : undefined) ?? literal(s);
      if (value===undefined && kind!=='NodeSocketGeometry') continue;
      const param:GeometryParameter={id:'p'+parameters.size,name:(s.string('name')||id).slice(0,80),value,
        type:kind==='NodeSocketGeometry' ? 'geometry' : Array.isArray(value) ? 'vector' :
          kind.startsWith('NodeSocketInt') ? 'integer' : 'value'};
      parameters.set(id,param);
      def.parameters.push(param);
      if (graph.groups[0]===def && values.get(id+'_use_attribute')) warnings.add('Attribute-driven group sockets use constant values.');
    }
    identifiers.set(def,Array.from(parameters.keys()));
    const cache=new Map<DataView,Map<string,GeometrySocket>>();
    const path=new Set<DataView>();
    function push(op:GeometryOperation,name?:string):GeometryNode {
      if (--remaining<0) failure('too many nodes.');
      const item:GeometryNode={id:'n'+def.nodes.length,op,inputs:{},name:name?.slice(0,80) || undefined};
      def.nodes.push(item);
      return item;
    }
    function readLink(link:BlendRecord):GeometrySocket {
      const n=link.ref('fromnode') ?? failure('broken node link.');
      const out=link.ref('fromsock') ?? failure('missing output socket.');
      const type=n.string('idname'),output=key(out);
      if (type==='NodeGroupInput') {
        const p=parameters.get(output) ?? failure('unsupported input '+output+'.');
        return {parameter:p.id};
      }
      const saved=cache.get(n.data) ?? new Map<string,GeometrySocket>();
      cache.set(n.data,saved);
      const found=saved.get(output);
      if (found!==undefined) return found;
      if (path.has(n.data) || path.size>=128) failure('cyclic or overly deep network.');
      path.add(n.data);
      const ports=[...n.list('inputs')];
      const socketFor=(id:string)=>ports.find(s=>key(s)===id);
      const wire=(s?:BlendRecord)=>s && links.get(s.data)?.[0];
      const input=(id:string)=>{
        const s=socketFor(id),edge=wire(s);
        return edge ? readLink(edge) : literal(s);
      };
      let result:GeometrySocket;
      if (['NodeReroute','GeometryNodeSetMaterial','GeometryNodeSetShadeSmooth',
        'FunctionNodeEulerToRotation','FunctionNodeRotationToEuler'].includes(type)) {
        if (type==='GeometryNodeSetMaterial' || type==='GeometryNodeSetShadeSmooth')
          warnings.add('Geometry Nodes uses the source material and flat polygon shading.');
        const link=wire(ports[0]);
        result=link ? readLink(link) : literal(ports[0]) ?? failure('unconnected '+type+'.');
      } else {
        if (!Object.hasOwn(operations,type)) failure('unsupported '+type+'.');
        let [op,map]=operations[type];
        const storage=n.ref('storage'),mode=storage?.int('mode') ?? 0;
        const operation=n.int('custom1');
        if(op==='distribute') {
          if(output==='Normal' || output==='Rotation') {
            op=output==='Normal' ? 'normal':'surfaceRotation';map={};
          } else if(operation===1) {
            map={...map,density:'Density Max',distance:'Distance Min',factor:'Density Factor'};
            warnings.add('Poisson sampling uses a minimum-distance grid. Point order and count can differ.');
          }
        }
        if(op==='randomFloat') {
          if(output==='Value') {op='randomVector';map={...map,min:'Min',max:'Max'};}
          if(output==='Value_002') {op='randomInt';map={...map,min:'Min_002',max:'Max_002'};}
          if(output==='Value_003') {op='randomBool';map={probability:'Probability',seed:'Seed',id:'ID'};}
        }
        if(op==='switchValue') {
          if(storage?.int('input_type')===1) op='switchVector';
          else if(![0,4,6].includes(storage?.int('input_type') ?? -1)) failure('only numeric Switch sockets are supported.');
        }
        if(op==='compare') {
          if(storage?.int('data_type')===6) map={a:'A_INT',b:'B_INT'};
          else if(storage?.int('data_type')) failure('only float and integer comparison are supported.');
        }
        if(op==='vectorMath' && operation>=7 && operation<=9) {
          op=operation===7 ? 'dot' : operation===8 ? 'distance' : 'length';
          map=op==='length' ? {a:'Vector'} : {a:'Vector',b:'Vector_001'};
        }
        if (op==='splineFactor') op=output==='Length' ? 'splineDistance' : output==='Index' ? 'splineIndex' : op;
        if (op==='splineLength' && output==='Point Count') op='splineCount';
        if (op==='named' && output==='Exists') op='exists';
        if (op==='curveToPoints' && output!=='Points') {
          op=output==='Normal' ? 'curveNormal' : output==='Rotation' ? 'curveRotation' : 'tangent';
          map={};
        }
        if (op==='trimCurve' && mode===1) map={...map,start:'Start_001',end:'End_001'};
        if ((op==='curveCircle' || op==='curveArc') && (mode!==1 || output!=='Curve'))
          failure('only the radius-based '+op+' curve output is supported.');
        if (op==='curveStar' && output!=='Curve') failure('Star outer point selection is unsupported.');
        if (op==='curveRectangle' && mode!==0) failure('only rectangular quadrilaterals are supported.');
        const item=push(op,n.string('label'));
        if(op==='distribute') item.inputs.method=operation;
        if(op==='meshToPoints') item.inputs.domain=mode;
        if(op==='filter') {
          const domain=storage?.int('domain') ?? 0;
          if(domain!==0 && domain!==2) failure('deletion and separation support only point and face domains.');
          item.inputs.domain=domain;
          item.inputs.invert=Number(type==='GeometryNodeDeleteGeometry' || output==='Inverted');
          if(mode) warnings.add('Delete Geometry removes unused vertices.');
        }
        if(op==='align') {
          item.axis=operation as 0|1|2;
          item.inputs.pivot=n.int('custom2');
        }
        if(op==='rotate') item.inputs.local=operation;
        if(op==='boolean') item.inputs.logic=operation;
        if(op==='compare') item.inputs.test=storage?.int('operation') ?? 2;
        if(type==='FunctionNodeInputVector') {
          const [x,y,z]=storage?.floats('vector',3) ?? failure('missing vector constant.');
          item.inputs={x,y,z};
        }
        // Newer Blender versions moved the implicit per-point radius into
        // an explicit Scale field. Never apply a connected Radius twice.
        if (op==='curveToMesh') item.inputs.useRadius=socketFor('Scale') ? 0 : 1;
        if (op==='resample' || op==='trimCurve' || op==='curveToPoints') {
          if (wire(socketFor('Mode'))) failure('dynamic curve modes are unsupported.');
          item.inputs.mode=socketFor('Mode')?.ref('default_value')?.int('value') ?? mode;
        }
        if (op==='storeNamed' || op==='named' || op==='exists') {
          const name=socketFor('Name')?.ref('default_value');
          const attribute=name?.ref('value')?.string() || name?.string('value');
          if (!attribute || wire(socketFor('Name'))) failure('named attributes require a constant name.');
          if (storage?.int('domain') || ![0,3,10,11,48,50].includes(storage?.int('data_type') ?? -1))
            failure('use point-domain numeric or vector attributes.');
          item.attribute=attribute;
        }
        for (const [field,port] of Object.entries(map)) {
          if(field==='id' && op!=='setID' && !wire(socketFor(port))) continue;
          if ((field==='position' || op==='extrude' && field==='offset') && !wire(socketFor(port))) continue;
          const value=input(port);
          if (value!==undefined) item.inputs[field]=value;
          else if (['geometry','points','instance','profile'].includes(field)) failure('missing geometry on '+type+'.');
        }
        if (op==='curveLine' && mode===1) {
          const dir=push('vectorMath'),len=push('vectorMath'),point=push('vectorMath');
          dir.operation='normalize';dir.inputs.a=input('Direction') ?? [0,0,1];
          len.operation='scale';len.inputs={a:{node:dir.id},scale:input('Length') ?? 1};
          point.operation='add';point.inputs={a:item.inputs.start,b:{node:len.id}};
          item.inputs.end={node:point.id};
        }
        if (op==='curveBezier' && mode===1) {
          for (const [key,origin] of [['left','start'],['right','end']]) {
            const endpoint=push('vectorMath');
            endpoint.operation='add';endpoint.inputs={a:item.inputs[origin],b:item.inputs[key]};
            item.inputs[key]={node:endpoint.id};
          }
        }
        if (op==='group') {
          const groupTree=n.ref('id') ?? failure('missing group definition.');
          const child=group(groupTree);
          item.group=child.id;
          const ids=identifiers.get(child)!;
          child.parameters.forEach((param,i)=>{
            const v=input(ids[i]);
            if (v!==undefined) item.inputs[param.id]=v;
          });
        } else if (op==='join') {
          const incoming=[...(links.get(ports[0].data) ?? [])].sort((a,b)=>b.int('multi_input_socket_index')-a.int('multi_input_socket_index'));
          if (!incoming.length) failure('empty join.');
          if (incoming.length===1) {
            item.op='realize';item.inputs.geometry=readLink(incoming[0]);
          } else {
            let prev=readLink(incoming[0]);
            for(let i=1;i<incoming.length;i++) {
              const combine=i===incoming.length-1 ? item : push('join');
              combine.inputs={a:prev,b:readLink(incoming[i])};
              prev={node:combine.id};
            }
          }
        } else if (op==='math' || op==='vectorMath') {
          item.operation=(op==='math'?math:vectorMath)[n.int('custom1')] ?? failure('unsupported '+op+' operation.');
          if (n.int('custom2')&1) warnings.add('Math output clamps are omitted.');
        } else if (op==='separate') item.axis=output==='Z' ? 2 : output==='Y' ? 1 : 0;
        else if (op==='value') item.inputs.value=literal(out) ?? n.ref('storage')?.int('integer') ?? 0;
        else if (op==='line') {
          const settings=n.ref('storage');
          item.inputs.endpoints=settings?.int('mode',1)===0 ? 1 : 0;
          if (item.inputs.endpoints && settings?.int('count_mode')) failure('resolution-mode Mesh Line is unsupported.');
        } else if (op==='extrude' && (n.ref('storage')?.int('mode')!==2 || input('Individual')!==1))
          failure('only individual face extrusion is supported.');
        else if (op==='cube' && ['Vertices X','Vertices Y','Vertices Z'].some(id=>input(id)!==2))
          warnings.add('Mesh Cube uses a single face per side.');
        else if (op==='circle' || op==='cone' || op==='cylinder') {
          item.inputs.fill=n.ref('storage')?.int('fill_type') ?? (op==='circle'?0:1);
          if (op!=='circle' && input('Fill Segments')!==1) warnings.add('Cylinder and cone use one fill segment.');
        }
        else if (op==='instance' && input('Pick Instance')) failure('Pick Instance is unsupported.');
        result={node:item.id};
      }
      saved.set(output,result);
      path.delete(n.data);
      return result;
    }
    const out=readLink(links.get(socket.data)?.[0] ?? failure('unconnected group output.'));
    if (typeof out==='object' && 'node' in out) def.output=out.node;
    else {
      const passthrough=push('realize');
      passthrough.inputs.geometry=out;
      def.output=passthrough.id;
    }
    return def;
  }
  group(mod.ref('node_group') ?? failure('missing node tree.'));
  if(graph.groups.some(g=>g.nodes.some(n=>n.op==='distribute')))
    warnings.add('Surface scatter uses seeded triangle samples and polygon normals. Smooth normals and triangulation may differ.');
  if(graph.groups.some(g=>g.nodes.some(n=>n.op==='curveToMesh' || n.op==='curveToPoints')))
    warnings.add('Curve nodes use sampled splines. Tight bends, tilt and profile orientation may differ.');
  if(graph.groups.some(g=>g.nodes.some(n=>n.op==='named' || n.op==='storeNamed')))
    warnings.add('Named point attributes are local to each graph. Missing source attributes read as zero.');
  warnings.add('Geometry Nodes keeps supported groups and inputs. Instances are realized as editable polygons.');
  return validateGeometryGraph(graph);
}
