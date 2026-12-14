/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { archiveScene, modifierPatch } from '@softn/game';
import { importBlender } from '../src/blender';

const load=(path:string)=>importBlender(path.split('/').at(-1)!,Uint8Array.from(readFileSync(new URL(path,import.meta.url))));

describe('Blender curve conversion',()=>{
  it('matches evaluated Blender 5 meshes for node primitives, sweep frames, tilt, sampling and named fields',async()=>{
    const {project,warnings}=await load('./fixtures/Geometry-Curves.blend');
    expect(warnings.join(' ')).not.toMatch(/skipped|unsupported|baked/);
    // First, middle and final object-space vertices from Blender to_mesh().
    // Taper stores 0.4 + spline factor as a named field before resampling,
    // then uses it for radius, rotates the frame by 0.32 rad and sweeps.
    const references:[string,number,number,number[][]][]=[
      ['Taper',40,37,[[.077745,-.014314,-.012279],[.474524,.536666,1.113036],[.560336,.749708,2.110062]]],
      ['Spiral',48,46,[[.808775,.058591,0],[.155572,1.415196,.936204],[-1.522444,-1.001642,2.024729]]],
      ['Bezier',20,18,[[-.858579,-.141421,0],[-.160112,.385616,0],[1,0,.2]]],
      ['Quadratic',20,18,[[-.83359,-.11094,0],[0,1.2,0],[1,0,.2]]],
      ['Arc',28,26,[[1.103227,.45963,0],[.107645,.788212,0],[-.802924,.593237,.2]]],
      ['Circle',24,24,[[1.2,0,0],[-1.2,0,0],[.5,-.866025,.2]]],
      ['Star',40,40,[[2.199305,-.016659,0],[-1.172971,-.211318,0],[.921715,-.387869,.2]]],
      ['Rectangle',16,16,[[1.141421,1.141421,0],[-1.141421,-1.141421,0],[1,-1,.2]]],
      ['Tether',24,18,[[-.941862,-.116276,0],[1.038275,-.123824,.489873],[1.511543,.937521,1.113416]]],
    ];
    for(const [name,points,faces,samples] of references) {
      const node=project.nodes.find(n=>n.name===name)!;
      expect(node.modifiers!.items[0].kind).toBe('geometryNodes');
      const mesh=node.mesh!;
      expect(mesh.vertices,name).toHaveLength(points);
      expect(mesh.faces,name).toHaveLength(faces);
      samples.forEach(([x,y,z],k)=>{
        const index=[0,points/2,points-1][k];
        [x,z,-y].forEach((v,i)=>expect(mesh.vertices[index][i],name+' '+index).toBeCloseTo(v,5));
      });
    }
  });

  it('retains native Bézier knots, handles, bevel depth and profile resolution',async()=>{
    const {project}=await load('./fixtures/Geometry-Curves.blend');
    const obj=project.nodes.find(n=>n.name==='Native')!;
    const {control,items}=obj.modifiers!;
    const mod=items[0];
    if(mod.kind!=='geometryNodes') throw Error('Missing native spline');
    const group=mod.graph.groups[0],knots=group.nodes.find(n=>n.op==='curvePath')!.knots!;
    expect(knots).toHaveLength(3);
    expect(knots[1].position).toEqual([0,0,1]);
    expect(knots[1].left![0]).toBeLessThan(0);
    expect(group.parameters[0].value).toBeCloseTo(.15);
    expect(obj.mesh!.vertices).toHaveLength(17*8);
    knots[1].right![2]+=.7;
    expect(modifierPatch(control,items).mesh.vertices).not.toEqual(obj.mesh!.vertices);
    group.parameters[1].value=6;
    expect(modifierPatch(control,items).mesh.vertices).toHaveLength(17*6);
  });

  it('edits spiral samples and bead count independently of the orbit animation and exports evaluated meshes',async()=>{
    const {project,warnings}=await load('../../../examples/game-studio/Celestial-Loom.blend');
    expect(warnings.join(' ')).not.toMatch(/skipped|unsupported|baked/);
    const wire=project.nodes.find(n=>n.name==='Aster helix')!;
    const {items,control}=wire.modifiers!,mod=items[0];
    if(mod.kind!=='geometryNodes') throw Error('Missing graph');
    const g=mod.graph.groups[0];
    expect(g.nodes.some(n=>n.op==='storeNamed' && n.attribute==='thread')).toBe(true);
    expect(wire.mesh!.vertices).toHaveLength(104*8+31*34);
    g.parameters.find(p=>p.name==='Beads')!.value=11;
    g.parameters.find(p=>p.name==='Samples')!.value=64;
    Object.assign(wire,modifierPatch(control,items));
    const {scene}=archiveScene(project);
    expect(scene.motion!.clips[0].tracks.length).toBeGreaterThan(1);
    expect(scene.nodes.find(n=>n.id===wire.id)!.mesh!.vertices).toHaveLength(64*8+11*34);
    expect(scene.nodes.every(n=>!n.modifiers)).toBe(true);
  });
});
