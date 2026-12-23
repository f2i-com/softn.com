import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { createModifier, evaluateModifier, modifierPatch, type MeshModifier, type ModifierKind } from './modifiers';
import { validateMesh } from './modeling';
import type { GameNode, PolygonMesh, Vec3 } from './project';
import { booleanMesh, extrudeShape, joinMeshes, placeMesh, revolveShape, roundMesh, transformMesh, tubeShape, type BooleanOperation } from './shapes';

/** One object made of simple shapes, written down as data. */
export const partShapes=['box','sphere','cylinder','cone','lathe','extrude','tube','mesh'] as const;
export const partOperations=['join','union','subtract','intersect'] as const;
export interface ModelPart {
  shape:typeof partShapes[number];
  /** Width, height and depth. A plain shape is one unit each way. */
  size?:Vec3;
  position?:Vec3;
  rotation?:Vec3;
  /** Around a round shape, 3 to 64. */
  sides?:number;
  /** [radius, height] points for a lathe. */
  profile?:[number,number][];
  /** [x, y] points to push out along Z. */
  outline?:[number,number][];
  depth?:number;
  /** Points of a tube. One radius, or one for each point. */
  path?:Vec3[];
  radius?:number|number[];
  straight?:boolean;
  closed?:boolean;
  vertices?:Vec3[];
  faces?:number[][];
  /** Width of the edge that is taken off, in units. */
  bevel?:number;
  /** What it does to the parts before it. They stand beside each other by default. */
  operation?:'join'|BooleanOperation;
  /** Add its mirror image across the middle of the model. */
  mirror?:'x'|'y'|'z';
  /** More of the same, each one moved and turned on from the last around the model's origin. */
  repeat?:{count:number;offset?:Vec3;turn?:Vec3};
}
export const maxParts=128;
const names=['shape','size','position','rotation','sides','profile','outline','depth','path','radius','straight','closed',
  'vertices','faces','bevel','operation','mirror','repeat'];
const triple=(v:unknown,lo=-1000,hi=1000)=>v===undefined || Array.isArray(v) && v.length===3 && v.every(n=>typeof n==='number' && n>=lo && n<=hi);

function solid(part:ModelPart) {
  switch(part.shape) {
    case 'box': case 'sphere': case 'cylinder': case 'cone': return roundMesh(part.shape,part.sides ?? (part.shape==='sphere' ? 24 : 32));
    case 'lathe': return revolveShape(part.profile!,part.sides);
    case 'extrude': return extrudeShape(part.outline!,part.depth);
    case 'tube': return tubeShape(part.path!,part.radius,{sides:part.sides,curved:!part.straight,closed:part.closed});
    case 'mesh': return validateMesh({vertices:part.vertices!,faces:part.faces!});
    default: throw new Error('Choose a shape: '+partShapes.join(', ')+'.');
  }
}

function build(part:ModelPart):PolygonMesh[] {
  if(!part || typeof part!=='object' || Array.isArray(part))throw new Error('Write it as an object with a shape.');
  const odd=Object.keys(part).filter(key=>!names.includes(key));
  if(odd.length)throw new Error('There is no '+odd.join(', ')+'. Use '+names.join(', ')+'.');
  if(!triple(part.size,.0001) || !triple(part.position) || !triple(part.rotation,-36000,36000))throw new Error('Give size, position and rotation as three numbers, with a size above zero.');
  if(part.operation!==undefined && !partOperations.includes(part.operation))throw new Error('Choose '+partOperations.join(', ')+' as the operation.');
  let mesh=placeMesh(solid(part),{scale:part.size});
  if(part.bevel!==undefined) {
    if(!(part.bevel>0 && part.bevel<=100))throw new Error('Choose a bevel above zero.');
    const {vertices,faces}=evaluateModifier({...mesh,slots:mesh.faces.map(()=>0)},{...createModifier('bevel'),width:part.bevel});
    mesh={vertices,faces};
  }
  mesh=placeMesh(mesh,part);
  const made=[mesh];
  if(part.repeat!==undefined) {
    const {count,offset=[0,0,0],turn=[0,0,0]}=part.repeat ?? {};
    if(!Number.isInteger(count) || count<1 || count>maxParts || !triple(offset) || !triple(turn,-36000,36000))
      throw new Error('Repeat with a count of 1 to '+maxParts+', and an offset or a turn of three numbers.');
    const step=new Matrix4().compose(new Vector3(...offset),new Quaternion().setFromEuler(new Euler(...turn.map(v=>v*Math.PI/180) as Vec3)),new Vector3(1,1,1));
    const at=new Matrix4();
    for(let i=1;i<count;i++)made.push(transformMesh(mesh,at.multiply(step)));
  }
  if(part.mirror!==undefined) {
    const axis=['x','y','z'].indexOf(part.mirror);
    if(axis<0)throw new Error('Mirror across x, y or z.');
    const flip=new Matrix4().makeScale(...[0,1,2].map(i=>i===axis ? -1 : 1) as Vec3);
    made.push(...made.map(each=>transformMesh(each,flip)));
  }
  return made;
}

const reach=({vertices}:PolygonMesh)=>[0,1,2].map(i=>[Math.min(...vertices.map(v=>v[i])),Math.max(...vertices.map(v=>v[i]))]);
const apart=(a:PolygonMesh,b:PolygonMesh)=>{const x=reach(a),y=reach(b);return x.some(([lo,hi],i)=>lo>=y[i][1] || hi<=y[i][0]);};
/** Is anything of the solid left? A cut can take all of it. */
function cut(mesh:PolygonMesh,tool:PolygonMesh,how:'subtract'|'intersect') {
  if(apart(mesh,tool))return how==='subtract' ? [mesh] : [];
  try{return [booleanMesh(mesh,tool,how)];}
  catch(error) {
    if(error instanceof Error && /Nothing is left|do not meet/.test(error.message))return [];
    throw error;
  }
}

const round=(part:ModelPart)=>!['box','extrude','mesh'].includes(part.shape);

/** Build the mesh of an object from its parts, in the order they are written. */
export function modelFromParts(parts:ModelPart[],modifiers:({kind:ModifierKind} & Record<string,unknown>)[]=[]):Pick<GameNode,'mesh'|'modifiers'|'smooth'> & {kind:'mesh'} {
  if(!Array.isArray(parts) || !parts.length || parts.length>maxParts)throw new Error('Build an object from 1 to '+maxParts+' parts.');
  if(!Array.isArray(modifiers) || modifiers.length>16)throw new Error('Use up to 16 modifiers.');
  // Parts that stand through each other are cut one by one, for a cut needs closed solids.
  let done:PolygonMesh[]=[];
  parts.forEach((part,i)=>{
    try {
      const made=build(part),how=part.operation ?? 'join';
      if(how==='join')return void done.push(...made);
      if(!done.length)throw new Error('There is nothing before it to '+how+'.');
      if(how==='union')done=[[...done,...made].reduce((a,b)=>booleanMesh(a,b,how))];
      else if(how==='subtract')for(const tool of made)done=done.flatMap(mesh=>cut(mesh,tool,how));
      else done=done.flatMap(mesh=>made.flatMap(tool=>cut(mesh,tool,how)));
      if(!done.length)throw new Error(how==='subtract' ? 'It takes away all there is.' : 'It does not meet the parts before it.');
    } catch(error) {
      throw new Error('Part '+(i+1)+(part?.shape ? ' ('+part.shape+')' : '')+': '+(error instanceof Error ? error.message : error));
    }
  });
  const control=joinMeshes(done);
  const items=modifiers.map(({kind,...fields},i)=>{
    const base=createModifier(kind);
    if(!base)throw new Error('Modifier '+(i+1)+': there is no '+kind+'.');
    return {...base,...fields,kind} as MeshModifier;
  });
  const smooth=parts.some(round) || items.some(item=>item.kind==='subdivision' || item.kind==='screw') ? 35 : undefined;
  return {...(items.length ? modifierPatch(control,items) : {kind:'mesh' as const,mesh:control,modifiers:undefined}),smooth};
}
