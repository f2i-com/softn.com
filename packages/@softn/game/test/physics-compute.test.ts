import {describe,it,expect} from 'vitest';
import type {Mesh} from 'three';
import {Game,createProject,createCloth,makeNode,validateProject,type SoftBodySettings} from '../src';

function setup(settings:Partial<SoftBodySettings>={},count=1,tickRate:60|120=120) {
  const cloth=createCloth('sail',8,5);
  Object.assign(cloth.softBody!,{gpu:true},settings);
  const posts=Array.from({length:count},(_,i)=>makeNode('box','post'+i,{
    body:{type:'static'},position:[i,1,0],
  }));
  const game=new Game({...createProject(),nodes:[cloth,...posts],physics:{tickRate}});
  const mesh=game.objects.get(cloth.id) as Mesh;
  return {game,mesh,physics:game.physics,project:game.project};
}

describe('WebGPU decorative cloth selection',()=>{
  it.each([60,120] as const)('publishes one topology with a 120 Hz device clock at %i Hz gameplay',rate=>{
    const {game,physics,mesh}=setup({pins:[{index:2,target:'post0',offset:[0,1,0]}]},1,rate);
    expect(physics.gpuClothCount).toBe(0);
    expect(physics.softState('sail')?.particles).toBe(40);
    physics.setGPUCloth(true);
    const packet=mesh.userData.softnCloth;
    const position=mesh.geometry.getAttribute('position');
    expect(physics.gpuClothCount).toBe(1);
    expect(packet.topology.points.length).toBe(120);
    expect(packet.topology.slots.length).toBe(position.count);
    expect(physics.softPoint('sail',1)).toBeUndefined();
    expect(physics.softState('sail')).toBeUndefined();
    physics.setSoftPin('sail',4,[2,8,3]);
    game.objects.get('post0')!.position.x=5;
    physics.setSoftWind('sail',[2,3,-7]);
    physics.softImpulse('sail',[1,0,0],1);
    physics.softImpulse('sail',[2,0,0],1);
    physics.step(.1);
    expect(packet.frame.tick).toBe(12);
    expect(packet.frame.pins).toEqual([2,5,2,0,4,2,8,3]);
    expect(packet.frame.kicks).toEqual([1,3,0,0]);
    expect(packet.frame.solids.slice(0,3)).toEqual([5,1,0]);
    expect(packet.frame.params.slice(16,19)).toEqual([2,-9,-7]);
    physics.step(.05);
    expect(packet.frame.tick).toBe(18);
    expect(packet.frame.kicks).toEqual([]);
    expect(mesh.userData.softnCloth.topology).toBe(packet.topology);
    game.restart();
    expect(mesh.userData.softnCloth.topology).not.toBe(packet.topology);
    expect(mesh.userData.softnCloth.frame.tick).toBe(0);
    physics.setGPUCloth(false);
    expect(mesh.userData.softnCloth).toBeUndefined();
    const rest=physics.softPoint('sail',1);
    physics.step(.1);
    expect(physics.softPoint('sail',1)).not.toEqual(rest);
    game.dispose();
  });

  it('keeps interactive, coupled and oversized worlds on CPU and applies masks before capacity checks',()=>{
    for(const opts of [{gpu:false},{selfCollision:true},{softCollision:true},{twoWay:true}]) {
      const {game,physics}=setup(opts);
      physics.setGPUCloth(true);
      expect(physics.gpuClothCount).toBe(0);
      expect(physics.softState('sail')).toBeDefined();
      game.dispose();
    }
    for(const mask of [0,1]) {
      const {game,physics}=setup({mask},9);
      physics.setGPUCloth(true);
      expect(physics.gpuClothCount).toBe(mask?0:1);
      game.dispose();
    }
    const {game,project}=setup();
    expect(()=>validateProject({...project,nodes:project.nodes.map(n=>n.softBody?
      {...n,softBody:{...n.softBody,gpu:'yes'}}:n)})).toThrow(/soft body/i);
    game.dispose();
  });
});
