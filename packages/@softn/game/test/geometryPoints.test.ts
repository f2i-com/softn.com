import {describe,expect,it} from 'vitest';
import {createScatterGraph,evaluateGeometryGraph,type GeometryNode} from '../src/geometryNodes';
import {primitiveMesh} from '../src/modeling';

const control=primitiveMesh('box');
const evaluate=(nodes:GeometryNode[])=>evaluateGeometryGraph({
  up:'Z',groups:[{id:'main',name:'Scatter',parameters:[],nodes,output:nodes.at(-1)!.id}],
},control,2);

describe('procedural point fields',()=>{
  it('keeps the control cage stable while editing the surface scatter preset',()=>{
    const graph=createScatterGraph(),original=structuredClone(control);
    const mesh=evaluateGeometryGraph(graph,control);
    expect(mesh.vertices.length).toBeGreaterThan(control.vertices.length);
    expect(evaluateGeometryGraph(graph,control)).toEqual(mesh);
    graph.groups[0].parameters[0].value=0;
    expect(evaluateGeometryGraph(graph,control)).toEqual(original);
    expect(control).toEqual(original);
  });

  it('enforces minimum spacing across triangle boundaries in three dimensions',()=>{
    const mesh=evaluate([
      {id:'dots',op:'distribute',inputs:{method:1,density:24,distance:.265,seed:14}},
      {id:'instances',op:'instance',inputs:{points:{node:'dots'},scale:.01}},
    ]);
    const points=mesh.vertices.filter((_,i)=>i%8===0);
    expect(points.length).toBeGreaterThan(10);
    for(let i=0;i<points.length;i++) for(let j=0;j<i;j++)
      expect(Math.hypot(...points[i].map((p,k)=>p-points[j][k]))).toBeGreaterThanOrEqual(.265-1e-7);
  });

  it('uses face area and normals to select upward faces, then preserves their winding',()=>{
    const mesh=evaluate([
      {id:'area',op:'faceArea',inputs:{}},
      {id:'size',op:'compare',inputs:{a:{node:'area'},b:.5}},
      {id:'normal',op:'normal',inputs:{}},
      {id:'dot',op:'dot',inputs:{a:{node:'normal'},b:[0,1,0]}},
      {id:'up',op:'compare',inputs:{a:{node:'dot'},b:.9}},
      {id:'both',op:'boolean',inputs:{a:{node:'size'},b:{node:'up'}}},
      {id:'top',op:'filter',inputs:{selection:{node:'both'},domain:2}},
    ]);
    expect(mesh.faces).toHaveLength(1);
    expect(mesh.vertices.every(p=>p[1]===.5)).toBe(true);
  });

  it('adapts vertex, edge, face and corner positions before instancing',()=>{
    for(const [domain,n] of [8,12,6,24].entries()) {
      const mesh=evaluate([
        {id:'dots',op:'meshToPoints',inputs:{domain}},
        {id:'copies',op:'instance',inputs:{points:{node:'dots'},scale:.2}},
      ]);
      expect(mesh.vertices).toHaveLength(8*n);
    }
  });

  it('honors explicit IDs on random fields and interpolates axis alignment with rotations in radians',()=>{
    const mesh=evaluate([
      {id:'points',op:'line',inputs:{count:4}},
      {id:'ids',op:'setID',inputs:{geometry:{node:'points'},id:12}},
      {id:'random',op:'randomFloat',inputs:{min:.25,max:.75}},
      {id:'tilt',op:'align',axis:0,inputs:{vector:[0,1,0],factor:.5}},
      {id:'copies',op:'instance',inputs:{points:{node:'ids'},rotation:{node:'tilt'},scale:{node:'random'}}},
    ]);
    for(let i=0;i<4;i++) {
      const v=mesh.vertices[8*i];
      expect(v[0]-i).toBeCloseTo(mesh.vertices[0][0]);
      expect(v[1]).toBeCloseTo(mesh.vertices[0][1]);
      expect(v[2]).toBeCloseTo(mesh.vertices[0][2]);
    }
    const edge=mesh.vertices[1].map((v,i)=>v-mesh.vertices[0][i]);
    expect(edge[0]).toBeCloseTo(edge[1]);
    expect(edge[0]).toBeGreaterThan(0);
  });

  it('bounds candidate generation even if a very large spacing would reject most samples',()=>{
    expect(()=>evaluate([{id:'p',op:'distribute',inputs:{density:1e6,method:1,distance:100}}])).toThrow(/8,192/);
  });
});
