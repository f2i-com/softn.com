/// <reference types="node" />
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {archiveScene,modifierPatch} from '@softn/game';
import {importBlender} from '../src/blender';

const load=(path:string)=>importBlender(path.split('/').at(-1)!,Uint8Array.from(readFileSync(new URL(path,import.meta.url))));

describe('Blender surface scattering',()=>{
  it('matches Blender 5.0 triangle seeds, persistent IDs, rotations, random sockets and normal selection',async()=>{
    const {project,warnings}=await load('./fixtures/Geometry-Scatter.blend');
    expect(warnings.join(' ')).not.toMatch(/unsupported|skipped|baked/);
    // Reference coordinates from the first, middle and final evaluated vertex
    // in Blender. Slope uses generated point IDs as the random scaling seed.
    const references:[string,number,number[][]][]=[
      ['Slope',6,[[.500827,.597996,.26143],[.319071,.645631,.277232],[.832817,.204577,.130131]]],
      ['Align',6,[[.46926,.289256,.004874],[1.364664,.065276,-.107116],[.920942,.956418,.617963]]],
      ['Square',12,[[1.272452,.738024,-.125],[1.4879,2.061448,-.125],[.285388,1.102477,.125]]],
      ['FLOAT',6,[[-.107539,-.107539,-.107539],[-.124455,-.124455,2.875545],[.072881,.072881,5.072881]]],
      ['FLOAT_VECTOR',6,[[-.076383,-.023228,-.005163],[-.054097,-.09309,2.923454],[.089308,.062247,5.104299]]],
      ['INT',6,[[-.125,-.125,-.125],[-1.5,-1.5,1.5],[1.5,1.5,6.5]]],
      ['BOOLEAN',2,[[-.125,-.125,.875],[-.125,-.125,1.875],[.125,.125,2.125]]],
      ['Top',1,[[-.125,-.125,.875],[-.125,-.125,1.125],[.125,.125,1.125]]],
    ];
    for(const [name,instances,vertices] of references) {
      const obj=project.nodes.find(n=>n.name===name)!;
      expect(obj.modifiers?.items[0].kind).toBe('geometryNodes');
      expect(obj.mesh!.vertices).toHaveLength(instances*8);
      expect(obj.mesh!.faces).toHaveLength(instances*6);
      vertices.forEach(([x,y,z],j)=>{
        const v=obj.mesh!.vertices[[0,instances*4,instances*8-1][j]];
        [x,z,-y].forEach((a,i)=>expect(v[i],name+' '+j).toBeCloseTo(a,5));
      });
    }
    expect(project.nodes.find(n=>n.name==='Poisson')!.mesh!.vertices).toHaveLength(11*8);
    expect(warnings.join(' ')).toMatch(/Poisson/);
  });

  it('changes Mosslight Hollow seed deterministically and hands only realized polygons to ZIPP',async()=>{
    const {project,warnings}=await load('../../../examples/game-studio/Mosslight-Hollow.blend');
    expect(warnings.join(' ')).not.toMatch(/unsupported|skipped|baked/);
    expect(project.nodes.filter(n=>n.modifiers)).toHaveLength(2);
    const obj=project.nodes.find(n=>n.name==='Amber freckles')!;
    const initial=obj.mesh!;
    const {items,control}=obj.modifiers!,item=items[0];
    if(item.kind!=='geometryNodes') throw Error('Missing point graph');
    const seed=item.graph.groups[0].parameters.find(p=>p.name==='Seed')!;
    expect(initial.vertices).toHaveLength(2508);
    seed.value=7;
    Object.assign(obj,modifierPatch(control,items));
    expect(obj.mesh!.vertices).toHaveLength(2660);
    const {scene}=archiveScene(project);
    expect(scene.nodes.find(n=>n.id===obj.id)?.mesh).toEqual(obj.mesh);
    expect(scene.nodes.every(n=>!n.modifiers)).toBe(true);
    expect(scene.motion!.clips[0].tracks).toHaveLength(1);
    seed.value=9;
    expect(modifierPatch(control,items).mesh).toEqual(initial);
  });
});
