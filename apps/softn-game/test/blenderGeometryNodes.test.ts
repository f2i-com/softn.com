/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe,expect,it } from 'vitest';
import { archiveScene,modifierPatch } from '@softn/game';
import { importBlender } from '../src/blender';

const load=(path:string)=>importBlender(path.split('/').at(-1)!,Uint8Array.from(readFileSync(new URL(path,import.meta.url))));
describe('Blender Geometry Nodes',()=>{
  it('retains shared group calls, socket overrides and per-instance index rotation from Blender 5.0',async()=>{
    const {project,warnings}=await load('./fixtures/Geometry-Clusters.blend');
    expect(warnings.filter(w=>/skipped|unsupported|baked/.test(w))).toEqual([expect.stringContaining('GeometryNodeMeshIcoSphere')]);
    const unsupported=project.nodes.find(n=>n.name==='Unsupported')!;
    expect(unsupported.modifiers).toBeUndefined();
    expect(unsupported.mesh!.faces).toHaveLength(6);
    const ripples=project.nodes.find(n=>n.name==='Ripples')!;
    expect(ripples.modifiers!.items[0].kind).toBe('geometryNodes');
    expect(ripples.mesh!.vertices).toHaveLength(25);
    expect(ripples.mesh!.faces).toHaveLength(20);
    expect(ripples.mesh!.vertices[9][1]).toBeCloseTo(.35);
    const portal=project.nodes.find(n=>n.name==='Portal')!;
    const {control,items}=portal.modifiers!;
    const item=items[0];
    if(item.kind!=='geometryNodes') throw Error('Missing graph');
    const [root,window]=item.graph.groups;
    expect(root.parameters.map(p=>p.name)).toEqual(['Geometry','Count','Radius','Offset']);
    expect(root.parameters[1].value).toBe(8);
    expect(root.parameters[2].value).toBe(2.5);
    expect(root.nodes.filter(n=>n.group===window.id)).toHaveLength(2);
    const mesh=portal.mesh!;
    expect(mesh.vertices).toHaveLength(128);
    expect(mesh.faces).toHaveLength(96);
    // Actual local-space vertex samples from Blender's evaluated dependency graph.
    for(const [i,x,y,z] of [[0,2.225,-.275,.455],[7,2.775,.275,.585],[8,2.35,-.15,-.4],
      [16,1.576081,1.429379,.455],[37,.377257,2.405518,.585],[54,-2.156558,1.7582,.585],
      [77,-2.297007,.061594,.4],[91,-1.881274,-1.588558,-.4],[111,-.157196,-2.357559,.4],
      [124,1.957262,-1.863118,.4],[127,1.578273,-1.672415,.4]]) {
      [x,z,-y].forEach((value,j)=>expect(mesh.vertices[i][j]).toBeCloseTo(value,5));
    }
    root.parameters[1].value=4;
    expect(modifierPatch(control,items).mesh.vertices).toHaveLength(64);
    window.nodes.find(n=>n.op==='cube')!.inputs.size=[1,1,1];
    const edited=modifierPatch(control,items).mesh.vertices;
    expect(edited[0][0]).toBeCloseTo(2);
    expect(edited[8][0]).toBeCloseTo(2);
  });
  it('imports Coral Foundry and lets each object edit two crowns without affecting the others',async()=>{
    const {project,warnings}=await load('../../../examples/game-studio/Coral-Foundry.blend');
    expect(warnings.join(' ')).not.toMatch(/skipped|unsupported|baked/);
    const flowers=project.nodes.filter(n=>n.modifiers);
    expect(flowers).toHaveLength(4);
    expect(archiveScene(project).scene.nodes.every(n=>!n.modifiers)).toBe(true);
    const {control,items}=flowers.find(n=>n.name==='Anemone')!.modifiers!;
    const item=items[0];
    if(item.kind!=='geometryNodes') throw Error('Missing graph');
    const [root,crown]=item.graph.groups;
    expect(crown.name).toBe('Crown');
    expect(root.parameters[1].name).toBe('Petals');
    expect(root.parameters[1].value).toBe(14);
    root.parameters[1].value=7;
    expect(modifierPatch(control,items).mesh.vertices).toHaveLength(7*2*56);
    expect(flowers.find(n=>n.name==='Orange crown')!.mesh!.vertices).toHaveLength(12*2*56);
  });
});
