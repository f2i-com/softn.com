import {describe,expect,it} from 'vitest';
import {createCurveGraph,evaluateGeometryGraph,type GeometryNode} from '../src/geometryNodes';
import {primitiveMesh} from '../src/modeling';

const control=primitiveMesh('box');
const evaluate=(nodes:GeometryNode[])=>evaluateGeometryGraph({
  up:'Z',groups:[{id:'main',name:'Curves',parameters:[],nodes,output:nodes.at(-1)!.id}],
},control,2);
const path:GeometryNode={id:'path',op:'curveLine',inputs:{start:[0,0,0],end:[0,0,4]}};
const profile:GeometryNode={id:'profile',op:'curveCircle',inputs:{resolution:4,radius:.25}};
const sweep=(geometry:string):GeometryNode=>({id:'mesh',op:'curveToMesh',inputs:{geometry:{node:geometry},profile:{node:'profile'}}});

describe('editable spline geometry',()=>{
  it('generates a Y-up tapered spiral with independent path and profile samples',()=>{
    const graph=createCurveGraph();
    const mesh=evaluateGeometryGraph(graph,control);
    expect(mesh.vertices).toHaveLength(960);
    expect(mesh.faces).toHaveLength(95*10+2);
    graph.groups[0].parameters[3].value=30;
    const rebuilt=evaluateGeometryGraph(graph,control);
    expect(rebuilt.vertices).toHaveLength(300);
    expect(rebuilt.vertices[0][1]).toBeCloseTo(0);
    expect(rebuilt.vertices[290][1]).toBeCloseTo(3,1);
  });

  it('samples two joined splines separately and fills the ends of open sweeps',()=>{
    const mesh=evaluate([path,profile,
      {id:'other',op:'transform',inputs:{geometry:{node:'path'},translation:[2,0,0]}},
      {id:'pair',op:'join',inputs:{a:{node:'path'},b:{node:'other'}}},
      {id:'samples',op:'resample',inputs:{geometry:{node:'pair'},mode:1,length:1}},
      sweep('samples'),
    ]);
    expect(mesh.vertices).toHaveLength(40);
    expect(mesh.faces).toHaveLength(36);
    expect(mesh.vertices[0]).toEqual([.25,0,0]);
    expect(mesh.vertices[20]).toEqual([2.25,0,0]);
    expect(mesh.vertices[36]).toEqual([2.25,0,4]);
  });

  it('resamples vector and scalar attributes and reads them at the destination points',()=>{
    const result=evaluate([path,
      {id:'factor',op:'splineFactor',inputs:{}},
      {id:'height',op:'combine',inputs:{x:{node:'factor'}}},
      {id:'write',op:'storeNamed',attribute:'offset',inputs:{geometry:{node:'path'},value:{node:'height'}}},
      {id:'points',op:'curveToPoints',inputs:{geometry:{node:'write'},count:5}},
      {id:'read',op:'named',attribute:'offset',inputs:{}},
      {id:'shift',op:'setPosition',inputs:{geometry:{node:'points'},offset:{node:'read'}}},
      {id:'instances',op:'instance',inputs:{points:{node:'shift'}}},
    ]);
    const x=result.vertices[0][0];
    for(let i=0;i<5;i++) expect(result.vertices[i*8][0]).toBeCloseTo(x+i/4);
  });

  it('trims across the seam of a closed path and reverses the resulting endpoints',()=>{
    const mesh=evaluate([profile,
      {id:'circle',op:'curveCircle',inputs:{resolution:8,radius:1}},
      {id:'arc',op:'trimCurve',inputs:{geometry:{node:'circle'},start:.75,end:.25}},
      {id:'flip',op:'reverseCurve',inputs:{geometry:{node:'arc'}}},
      sweep('flip'),
    ]);
    expect(mesh.vertices).toHaveLength(5*4);
    expect(mesh.faces).toHaveLength(4*4+2);
    const center=(i:number)=>mesh.vertices.slice(i,i+4).reduce((a,v)=>a+v[1]/4,0);
    expect(center(0)).toBeCloseTo(1);
    expect(center(16)).toBeCloseTo(-1);
  });

  it('bounds spline control data, invalid connections and the generated surface',()=>{
    expect(()=>evaluate([{id:'bad',op:'curvePath',inputs:{},knots:[{position:[1,2,NaN]}]}])).toThrow(/spline control/);
    expect(()=>evaluate([path,profile,{id:'big',op:'resample',inputs:{geometry:{node:'path'},count:4000}},
      sweep('big')])).toThrow(/8,192/);
    expect(()=>evaluate([path,profile,{id:'bad',op:'curveToMesh',inputs:{geometry:{node:'path'}}}])).toThrow(/connect a curve/);
    expect(()=>evaluate([{id:'n',op:'storeNamed',attribute:'',inputs:{}}])).toThrow(/invalid node/);
  });
});
