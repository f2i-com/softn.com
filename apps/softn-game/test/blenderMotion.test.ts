/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe,expect,it } from 'vitest';
import { GameScene,archiveScene,sampleMotionTrack,samplePose,solvePose } from '@softn/game';
import { importBlender } from '../src/blender';

describe('Blender object actions',() => {
  const load = () => importBlender('Object-motion.blend',Uint8Array.from(readFileSync(new URL('./fixtures/Object-motion.blend',import.meta.url))));
  const strips = () => importBlender('Object-strips.blend',Uint8Array.from(readFileSync(new URL('./fixtures/Object-strips.blend',import.meta.url))));

  it('matches Blender NLA world transforms for fades, repeats, time curves and mixed layers',async()=>{
    const {project,warnings}=await strips();
    expect(warnings.join(' ')).toMatch(/NLA action strips/);
    const scene=project.motion!.clips[0];
    expect(scene.duration).toBe(4);
    // Matrix translations sampled in Blender 5.0 at 24 fps. Convert Z-up to Y-up.
    const samples:[string,number,number,number,number][]=[
      ['Retime',13,.625,0,0],['Retime',37,3.375,0,0],['Retime',49,0,0,0],['Retime',97,4,0,0],
      ['Reverse',1,0,0,0],['Reverse',25,0,-4,0],['Reverse',37,0,-2,0],['Reverse',73,0,0,0],
      ['Stack',31,1.08887,.625,0],['Stack',37,2.6328125,2,0],['Stack',97,6,4,0],
      ['Mixer',31,3,0,1.31787],['Mixer',49,5,0,4],['Mixer',67,3,0,3.68213],['Mixer',73,1,0,1.6875],
      ['Muted',49,.5,0,0],['Active',49,1.875,0,.75],['Active',97,3.75,0,1.5],
      ['Controlled',25,.09765625,0,0],['Controlled',49,1,0,0],['Controlled',73,2.84765625,0,0],
      ['Solo',49,.5,0,1.5],['Time',25,4,0,0],['Time',49,8,0,0],['Time',73,4,0,0],['Time',97,0,0,0]
    ];
    for(const [name,frame,x,y,z] of samples) {
      const id=project.nodes.find(n=>n.name===name)!.id;
      const track=scene.tracks.find(t=>t.node===id)!;
      const position=sampleMotionTrack(track,(frame-1)/24).position!;
      [x,z,-y].forEach((v,i)=>expect(position[i],name+' at frame '+frame).toBeCloseTo(v,3));
    }
  });

  it('preserves a slowed, repeating armature strip through the editable bone solver',async()=>{
    const {project}=await strips();
    const arm=project.nodes.find(n=>n.name==='Arm')!;
    const animation=arm.animation!;
    expect(animation.duration).toBe(4);
    // Blender PoseBone.tail values in mesh coordinates.
    for (const [frame,y,z] of [[1,0,1],[13,-.24298,.97003],[25,-.70711,.70711],[37,-.97003,.24298],
      [49,0,1],[73,-.70711,.70711],[97,-1,0]]) {
      const time=(frame-1)/24;
      expect(samplePose(animation.keys,time)).toHaveLength(1);
      const tip=solvePose(arm.model!,animation,time)!.tails[0];
      expect(tip.y).toBeCloseTo(z,4);
      expect(tip.z).toBeCloseTo(-y,4);
    }
  });

  it('matches Blender 5 frame samples for parent Bézier movement, Euler rotation and local scale',async () => {
    const {project} = await load();
    expect(project.motion?.clips).toHaveLength(1);
    expect(project.motion!.clips[0]).toMatchObject({name:'Scene action',duration:1});
    expect(archiveScene(project).scene.motion).toEqual(project.motion);
    const obj = project.nodes.find(n=>n.name==='Satellite')!;
    const scene = new GameScene(project);
    const satellite = scene.objects.get(obj.id)!;
    // Measured from Blender matrix_world at frames 7, 13, 19 and 25 (24 fps, first frame 1).
    for (const [frame,x,y,z,sy] of [[7,1.94006252,.3125,-.48596039,1.15625],[13,1.41421356,1,-1.41421356,1.5],
      [19,.48596048,1.6875,-1.94006252,1.84375],[25,0,2,-2,2]]) {
      scene.seekMotion((frame-1)/24);
      expect(satellite.position.x).toBeCloseTo(x,4);
      expect(satellite.position.y).toBeCloseTo(y,4);
      expect(satellite.position.z).toBeCloseTo(z,4);
      expect(satellite.scale.y).toBeCloseTo(sy,4);
    }
    scene.dispose();
  });

  it('samples quaternion rotation and stepped viewport visibility',async () => {
    const {project} = await load();
    const scene = new GameScene(project);
    const star = scene.objects.get(project.nodes.find(n=>n.name==='Star')!.id)!;
    scene.updateEffects(.5);
    expect(star.rotation.x).toBeCloseTo(Math.PI/4,4);
    expect(star.visible).toBe(true);
    scene.seekMotion(1);
    expect(star.visible).toBe(false);
    scene.seekMotion(0);
    expect(star.visible).toBe(true);
    scene.dispose();
  });
});
