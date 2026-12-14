import {expect,it} from 'vitest';
import {clothPacket} from '../src/webgpu-physics-data';

it('bounds guest cloth topology, slot fan-out, solver passes and collider controls',()=>{
  const topology={points:[0,0,0,1,0,0,0,1,0],links:[0,1,1,.8],triangles:[0,1,2],slots:[0,1,2]};
  const frame={tick:0,passes:2,params:Array(24).fill(0),solids:[],pins:[1,1,0,0],kicks:[]};
  const accepted=clothPacket({...topology,stray:'ignore'},frame);
  expect(accepted).toEqual({topology,frame});
  expect(clothPacket(null,{...frame,tick:1},accepted)?.topology).toBe(accepted?.topology);
  expect(clothPacket(null,frame)).toBeUndefined();
  for(const bad of [{triangles:[-1,0,1]},{slots:[3]},{links:[0,3,0,1]},{links:[0,1,0,1.5]},
    {points:[0,NaN,0,0,0,0]},{triangles:Array(300).fill(0),slots:Array(1000).fill(0)}]) {
    expect(clothPacket({...topology,...bad},frame)).toBeUndefined();
  }
  for(const bad of [{tick:-1},{passes:13},{pins:[3,0,0,0]},{kicks:[-2,0,0,0]},
    {params:Array(24).fill(Infinity)},{solids:Array(180).fill(0)}]) {
    expect(clothPacket(null,{...frame,...bad},accepted)).toBeUndefined();
  }
});
