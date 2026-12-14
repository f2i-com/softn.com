/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe,expect,it } from 'vitest';
import { GameScene,archiveScene,sampleMotionTrack,validateProject,type GameProject } from '@softn/game';
import { importBlender } from '../src/blender';

function read(path:string) {
  const bytes=Uint8Array.from(readFileSync(new URL(path,import.meta.url)));
  return importBlender(path.split('/').at(-1)!,bytes);
}
function at(project:GameProject,name:string,frame:number) {
  const id=project.nodes.find(n=>n.name===name)!.id;
  const track=project.motion!.clips[0].tracks.find(t=>t.node===id)!;
  return sampleMotionTrack(track,(frame-1)/24).position!;
}

// Blender 5.0 matrix_world.translation captured using scene.frame_set at
// 24 fps. The fixture includes two nested metas, one enclosing a transition.
describe('advanced Blender NLA and curve sampling',()=>{
  const input=read('./fixtures/Advanced-NLA.blend');
  it('crossfades independent endpoint snapshots, including absent axes and weighted strips',async()=>{
    const {project,warnings}=await input;
    expect(warnings.join(' ')).toMatch(/NLA transitions/);
    expect(warnings.join(' ')).toMatch(/meta strips/);
    expect(project.motion!.clips[0].duration).toBe(4);
    const cases: [string,number[]][]=[
      ['Transition',[0,2,4,6,8,12,10,8,4,0]],
      ['ReverseMeta',[8,10,12,10,8,4,2,0,0,0]],
      ['Blend',[0,1,2,3.75,5.5,9,7.5,6,6,6]],
      ['Influence',[2,2.25,2.5,2.625,2.75,3,3.25,3.5,3.75,4]],
      ['Clock',[0,0,0,5,0,0,0,0,0,0]]
    ];
    for(const [name,expected] of cases) [1,13,25,31,37,49,61,73,85,97].forEach((f,i)=>
      expect(at(project,name,f)[0],name+' at '+f).toBeCloseTo(expected[i],4));
    // A missing channel interpolates against the rest value. Scene Y maps to -Z.
    expect(at(project,'Axes',31)).toEqual([3,0,-3]);
    expect(at(project,'Axes',37)).toEqual([2,0,-6]);
  });

  it('samples generators, range influence, envelopes, cycles, limits, stepping and strip modifiers',async()=>{
    const {project,warnings}=await input;
    expect(warnings.join(' ')).toMatch(/Noise F-curve modifiers are omitted/);
    const samples:Record<string,number[]>={
      Polynomial:[1,4.81525,7.0625,9.1505,8.40725,5,5],
      Factors:[3.045,26.985,37.125,88.48499,157.125,197.925,243.045],
      Wave:[1.75,3.16421,1.75,1.75,1.75,-.25,1.75],
      Sinc:[.98363,-.05177,.12732,.02007,-.03528,.03745,-.02655],
      SquareRoot:[0,3,4.58258,8.30662,10.81665,11.87434,12.84523],
      WithoutKeys:[-.75,3.75,5.25,11.25,17.25,20.25,23.25],
      Env:[-1.5,.13125,.55,1.6,1.05,1.15,1.5],
      Steps:[1,2.5,2.5,4.5,6.5,8,9],
      Stacked:[3.8,8.6,8.6,18.2,27,27,27],
      Clamp:[2,2.5,3,5,7,7,7],
      Cycle:[3,2,3,3,3,5,3],
      Mirror:[1,4,5,1,5,3,1],
      Offset:[1,.5,1,3,5,6,2],
      Drift:[1,4,5,9,13,15,17],
      Muted:[1,4,5,5,5,5,5],
      ObjectBlend:[1.1,3.84776,4.3,1.1,4.3,4.31421,3.5],
    };
    for(const [name,values] of Object.entries(samples)) [1,19,25,49,73,85,97].forEach((frame,i)=>
      expect(at(project,name,frame)[0],name+' at '+frame).toBeCloseTo(values[i],4));
    // Do not smear discontinuous jumps across an entire animation frame.
    expect(at(project,'Steps',18.99)[0]).toBeCloseTo(1.5,4);
    expect(at(project,'Cycle',37.01)[0]).toBeCloseTo(1.001667,4);
  });

  it('preserves interpolation direction and nonlinear easing, including overshoot',async()=>{
    const {project}=await input;
    const samples:Record<string,number[]>={
      EaseBACK:[3.26964,4.35079,4.25655],EaseBOUNCE:[1.89063,3.0625,3.89063],
      EaseSINE:[.30448,1.17157,2.46927],EaseEXPO:[.01821,.12121,.70389],EaseCIRC:[.12702,.5359,1.35425],
      EaseQUAD:[.25,1,2.25],EaseCUBIC:[.0625,.5,1.6875],EaseQUART:[.01563,.25,1.26563],
      EaseQUINT:[.00391,.125,.94922],Twice:[.5,2,3.5],TwiceBack:[-.39873,2,4.39873],TimePower:[2.3125,3.5,3.9375]
    };
    for(const [name,values] of Object.entries(samples)) [7,13,19].forEach((frame,i)=>
      expect(at(project,name,frame)[0],name+' at '+frame).toBeCloseTo(values[i],4));
    const elastic:Record<string,number[]> = {
      Spring:[3.974805,4.447668,4.137702,3.977596,4.003409,4.000804],
      SpringStrong:[-.005214,-.01392,.022097,.125,.707107,5.993227],
      SpringTwice:[-.002315,.004468,.05601,2,3.94399,4.002316],
      SpringAuto:[3.143917,4,4,4,4,4],
    };
    for(const [name,values] of Object.entries(elastic)) [2,3,7,13,19,24].forEach((frame,i)=>
      expect(at(project,name,frame)[0],name+' at '+frame).toBeCloseTo(values[i],4));
  });

  it('round-trips the Carnival into a playable loop with stabilized gondolas and a rising airship',async()=>{
    const {project,warnings}=await read('../../../examples/game-studio/Clockwork-Carnival.blend');
    expect(warnings.join(' ')).not.toMatch(/skipped|invalid|omitted/i);
    const clip=project.motion!.clips[0];
    expect(clip.duration).toBe(8);
    expect(clip.tracks.length).toBeGreaterThan(40);
    const doc=validateProject(JSON.parse(JSON.stringify(archiveScene(project).scene)));
    const scene=new GameScene(doc);
    try {
      const get=(name:string)=>scene.objects.get(doc.nodes.find(n=>n.name===name)!.id)!;
      const ride=get('Gondola 1'),balloon=get('Airship');
      const origin=ride.position.clone();
      scene.updateEffects(2);
      expect(ride.position.x).toBeCloseTo(-1.46,4);
      expect(ride.position.y).toBeCloseTo(1.21,4);
      expect(Math.abs(ride.rotation.z)).toBeLessThan(.08);
      scene.updateEffects(2.5);
      expect(balloon.position.y).toBeCloseTo(5.13,4);
      scene.updateEffects(5.5);
      expect(balloon.position.y).toBeCloseTo(4.4,4);
      scene.updateEffects(8);
      expect(ride.position.distanceTo(origin)).toBeLessThan(1e-5);
    } finally {scene.dispose();}
  });
});
