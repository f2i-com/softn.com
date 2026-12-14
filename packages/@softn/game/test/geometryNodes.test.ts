import { describe,expect,it } from 'vitest';
import { createGeometryGraph,evaluateGeometryGraph,validateGeometryGraph,type GeometryNode } from '../src/geometryNodes';
import { modifierPatch,createModifier } from '../src/modifiers';
import { primitiveMesh } from '../src/modeling';
import { archiveScene,createProject,makeNode } from '../src/project';

const mesh=primitiveMesh('box');
const evaluate=(nodes:GeometryNode[])=>evaluateGeometryGraph({
  groups:[{id:'g',name:'Grid',parameters:[],nodes,output:nodes.at(-1)!.id}],
},mesh);

describe('procedural mesh authoring',()=>{
  it('stacks radial copies with other modifiers and exports only realized geometry to ZIPP',()=>{
    const item=createModifier('geometryNodes');
    item.graph.groups[0].parameters[0].value=6;
    const patch=modifierPatch(mesh,[item,createModifier('triangulate')]);
    expect(patch.mesh.vertices).toHaveLength(48);
    expect(patch.mesh.faces).toHaveLength(72);
    expect(patch.modifiers!.control).toEqual(primitiveMesh('box'));
    const node=makeNode('mesh','radial',patch);
    const {scene}=archiveScene({...createProject(),nodes:[node]});
    expect(scene.nodes[0].modifiers).toBeUndefined();
    expect(scene.nodes[0].mesh).toEqual(node.mesh);
    expect(node.modifiers?.items).toHaveLength(2);
  });

  it('evaluates position, vector and scalar fields independently at each point',()=>{
    const result=evaluate([
      {id:'grid',op:'grid',inputs:{width:2,height:2,rows:3,columns:3}},
      {id:'pos',op:'position',inputs:{}},
      {id:'x',op:'separate',inputs:{vector:{node:'pos'}}},
      {id:'index',op:'index',inputs:{}},
      {id:'height',op:'math',operation:'multiply',inputs:{a:{node:'x'},b:{node:'index'}}},
      {id:'offset',op:'combine',inputs:{y:{node:'height'}}},
      {id:'deform',op:'setPosition',inputs:{offset:{node:'offset'},geometry:{node:'grid'}}},
    ]);
    expect(result.vertices.map(p=>p[1])).toEqual([0,-1,-2,0,0,0,6,7,8]);
    expect(result.faces).toHaveLength(4);
  });

  it('interpolates endpoints, scales instances and reverses winding for reflected meshes',()=>{
    const nodes:GeometryNode[]=[
      {id:'line',op:'line',inputs:{count:3,start:[0,-2,0],offset:[0,4,0],endpoints:1}},
      {id:'copy',op:'instance',inputs:{points:{node:'line'},scale:[-1,1,1]}},
    ];
    const result=evaluate(nodes);
    expect([0,8,16].map(i=>result.vertices[i][1])).toEqual([-2.5,.5,3.5]);
    expect(result.faces[0]).toEqual([...mesh.faces[0]].reverse());
  });

  it('supports individual normal extrusions and solid primitive caps',()=>{
    const result=evaluate([{id:'extrude',op:'extrude',inputs:{scale:.25}}]);
    expect(result.vertices).toHaveLength(32);
    expect(result.faces).toHaveLength(30);
    expect(Math.max(...result.vertices.flat())).toBeCloseTo(.75);
    for(const [op,v,f] of [['sphere',114,128],['cylinder',32,18],['cone',17,17]] as const){
      const shape=evaluate([{id:'shape',op,inputs:{}}]);
      expect(shape.vertices).toHaveLength(v);
      expect(shape.faces).toHaveLength(f);
    }
  });

  it('rejects cycles, dangling and mismatched sockets and excessive geometry before committing',()=>{
    const graph=createGeometryGraph();
    const group=graph.groups[0],copies=group.nodes[2];
    copies.inputs.instance={node:'copies'};
    expect(()=>validateGeometryGraph(graph)).toThrow(/cyclic/);
    copies.inputs.instance={node:'missing'};
    expect(()=>validateGeometryGraph(graph)).toThrow(/missing node/);
    copies.inputs.instance={parameter:'size'};
    expect(()=>validateGeometryGraph(graph)).toThrow(/cannot be mixed/);
    copies.inputs.instance={node:'source'};
    group.parameters[0].value=2000;
    expect(()=>evaluateGeometryGraph(graph,mesh)).toThrow(/8,192/);
    group.nodes.push({id:'loop',op:'group',inputs:{},group:'main'});
    expect(()=>validateGeometryGraph(graph)).toThrow(/recursive/);
    expect(()=>evaluate([{id:'huge',op:'grid',inputs:{rows:4096,columns:4096}}])).toThrow(/8,192/);
    expect(()=>evaluate([{id:'points',op:'circle',inputs:{}}])).toThrow(/polygon/);
  });
});
