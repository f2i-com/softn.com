import * as THREE from 'three';
import {it,expect} from 'vitest';
import { AnimationLOD,validAnimationRates } from '../src/animation-lod';
import { createAnimation,validateModel,type ModelAsset } from '../src/model';
import { Game } from '../src/game';
import { createProject,makeNode,validateProject } from '../src/project';

const model:ModelAsset={source:JSON.stringify({asset:{version:'2.0'},scenes:[{nodes:[]}]}),
  size:[0,1,0],clips:[],bones:['body'],joints:[{parent:-1,offset:[0,0,0],tip:[0,1,0]}]};
const node=makeNode('gltf','runner',{model,position:[0,0,-40]});
const perspective=()=>new THREE.PerspectiveCamera(50,1,.01,1000);

it('throttles by projected size while refreshing immediately on band changes and returning onscreen',()=>{
  const scheduler=new AnimationLOD(),obj=new THREE.Object3D(),camera=perspective();
  scheduler.sync([node],true,{medium:24,far:10,offscreen:0});
  const step=(seconds:number)=>{
    scheduler.begin(camera,seconds);
    return scheduler.sample(node,obj);
  };
  obj.position.z=-10;
  expect(step(0)).toBe(true);
  expect(scheduler.stats.medium).toBe(1);
  expect(Array.from({length:60},(_,i)=>step((i+1)/60)).filter(Boolean)).toHaveLength(24);
  obj.position.z=-35;
  expect(step(1)).toBe(true);
  expect(scheduler.stats.far).toBe(1);
  expect(Array.from({length:60},(_,i)=>step(1+(i+1)/60)).filter(Boolean)).toHaveLength(10);
  camera.rotation.y=Math.PI;
  expect(step(2)).toBe(true);
  expect(scheduler.stats.offscreen).toBe(1);
  expect(step(500)).toBe(false);
  camera.rotation.y=0;
  expect(step(500)).toBe(true);
  expect(step(500)).toBe(false);
  expect(step(0)).toBe(true);
  obj.scale.setScalar(12);
  expect(step(0)).toBe(true);
  expect(scheduler.stats.full).toBe(1);
  expect(step(0)).toBe(true);
  scheduler.reset();
  expect(step(0)).toBe(true);
});

it('includes transformed bind centers, orthographic zoom, hysteresis, opt-outs and player safety',()=>{
  const scheduler=new AnimationLOD(),obj=new THREE.Object3D();
  const camera=new THREE.OrthographicCamera(-2,2,2,-2,.1,100);
  const shifted={...node,model:{...model,center:[7,0,0] as [number,number,number]}};
  obj.position.set(7,0,-30);
  obj.rotation.y=Math.PI;
  scheduler.sync([shifted],true);
  const step=()=>{
    scheduler.begin(camera,.25);
    scheduler.sample(shifted,obj);
    return scheduler.stats;
  };
  expect(step().full).toBe(1);
  camera.zoom=.82;
  camera.updateProjectionMatrix();
  expect(step().full).toBe(1);
  camera.zoom=.75;
  camera.updateProjectionMatrix();
  expect(step().medium).toBe(1);
  camera.zoom=.82;
  camera.updateProjectionMatrix();
  expect(step().medium).toBe(1);
  obj.rotation.y=0;
  expect(step().offscreen).toBe(1);
  scheduler.sync([{...shifted,fixedDetail:true}],true);
  expect(step().full).toBe(1);
  scheduler.sync([{...shifted,role:'player'}],true);
  expect(step().full).toBe(1);
  scheduler.sync([shifted],false);
  expect(step().full).toBe(1);
});

it('keeps authored bone queries and the animation clock current during an offscreen freeze',()=>{
  const actor={...node,position:[0,0,10] as [number,number,number],animation:{...createAnimation(model),playing:true,
    keys:[{bone:0,time:0,rotation:[0,0,0] as [number,number,number]},
      {bone:0,time:1,rotation:[0,0,90] as [number,number,number]}]}};
  const game=new Game({...createProject(),nodes:[actor],animationLOD:true,animationRates:{medium:24,far:10,offscreen:0}});
  try {
    game.camera.position.set(0,0,0);
    game.camera.rotation.set(0,0,0);
    game.updateEffects(.1);
    game.updateEffects(.5);
    expect(game.animationStats.skipped).toBe(1);
    expect(game.animationState(node.id)!.time).toBe(.5);
    expect(game.bonePosition(node.id,0,true)![0]).toBeCloseTo(-Math.SQRT1_2);
    game.camera.rotation.y=Math.PI;
    game.updateEffects(.51);
    expect(game.animationStats.sampled).toBe(1);
    game.restart();
    expect(game.animationState(node.id)!.time).toBe(0);
  } finally {game.dispose();}
});

it('checks update budgets and rejects malformed archive aliases',()=>{
  for(const value of [null,{}, {medium:0,far:1,offscreen:0},{medium:61,far:24,offscreen:0},
    {medium:5,far:10,offscreen:0},{medium:15,far:10,offscreen:15},{medium:25,far:10.5,offscreen:0}]) {
    expect(validAnimationRates(value)).toBe(false);
    expect(()=>validateProject({...createProject(),animationRates:value})).toThrow(/animation detail/);
  }
  expect(()=>validateModel({...model,archiveId:'../foreign'})).toThrow(/model/);
});
