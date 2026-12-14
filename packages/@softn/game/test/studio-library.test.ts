import { expect, it, vi } from 'vitest';
import { Points, MeshStandardMaterial } from 'three';
import { Game, createProject, makeNode, validateProject, createShader, shaderMaterial,
  createParticles, maxParticlesPerEmitter, createRagdoll, createPrefab, instantiatePrefab, unpackPrefab, validatePrefab,
  syncPrefab, movePrefab, archiveScene, type GameProject } from '../src';

it('round trips a linked articulated model with fresh joint IDs and independent edits',()=>{
  const template=createPrefab('Stunt',createRagdoll('dummy',[4,2,-2]),'dummy');
  const scene:GameProject={...createProject(),prefabs:[template]};
  const one=instantiatePrefab(scene,template,[1,3,0]);
  scene.nodes.push(...one);
  const two=instantiatePrefab(scene,template,[7,4,1]);
  scene.nodes.push(...two);
  expect(one[1].body!.joint!.target).toBe(one[0].id);
  const moved=movePrefab(scene,one[0].id,[2,3,0]);
  expect(moved[1].position[0]).toBeCloseTo(one[1].position[0]+1);
  expect(moved[11].position).toEqual(two[0].position);
  expect(two[1].body!.joint!.target).toBe(two[0].id);
  one[1].color='#123456';
  one[1].position[1]+=.22;
  expect(two[1].color).not.toEqual(one[1].color);
  const reverted=syncPrefab(scene,one[0].id,'revert');
  expect(reverted.nodes[1].color).toEqual(two[1].color);
  const applied=syncPrefab(scene,one[0].id,'apply');
  expect(applied.nodes[12].color).toEqual(one[1].color);
  expect(applied.nodes[12].position[1]).toBeCloseTo(one[1].position[1]+1);
  expect(applied.nodes[12].body!.joint!.target).toBe(two[0].id);
  const exported=archiveScene(applied).scene;
  expect(exported.prefabs).toBeUndefined();
  expect(exported.nodes.some(n=>n.prefab)).toBe(false);
  expect(validateProject(exported)).toEqual(exported);
  expect(()=>validateProject({...scene,nodes:scene.nodes.slice(1)})).toThrow();
  expect(unpackPrefab(scene.nodes,one[0].id).filter(n=>n.prefab)).toHaveLength(two.length);
});

it('remaps world anchors and refuses dangling or nested prefab links',()=>{
  const anchor=makeNode('box','pivot',{position:[3,2,1],body:{type:'dynamic',joint:{type:'rope',targetAnchor:[3,4,1]}}});
  const p=createPrefab('Weight',[anchor]);
  const [copy]=instantiatePrefab(createProject(),p,[1,4,5]);
  expect(copy.body!.joint!.targetAnchor).toEqual([1,6,5]);
  expect(()=>validatePrefab({...p,nodes:[{...p.nodes[0],prefab:{}}]})).toThrow();
  expect(()=>createPrefab('Incomplete',[createRagdoll()[1]])).toThrow(/linked object/);
});

it('emits on demand, follows the source, resets and frees the point cloud',()=>{
  const p={...createParticles('Sparks'),disabled:true,burst:true,lifetime:.15};
  const emitter=makeNode('box','lamp',{particles:p});
  const game=new Game({...createProject(),nodes:[emitter]});
  const points=game.scene.children.find(n=>n instanceof Points) as Points;
  expect(points.visible).toBe(false);
  const release=vi.spyOn(points.geometry,'dispose');
  game.objects.get('lamp')!.position.x=2;
  expect(game.emit('lamp')).toBe(true);
  game.step(.09);
  expect(points.position.x).toBe(2);
  expect(points.visible).toBe(true);
  game.step(.09);
  expect(points.visible).toBe(false);
  game.emit('lamp');
  game.step(.02);
  expect(points.visible).toBe(true);
  game.restart();
  expect(points.visible).toBe(false);
  game.dispose();
  expect(release).toHaveBeenCalledTimes(1);
});

it('bounds emitter and sky inputs and preserves legacy water',()=>{
  const project=createProject(), particles={...createParticles(),count:maxParticlesPerEmitter};
  project.nodes=Array.from({length:5},(_,i)=>makeNode('box','p'+i,{particles}));
  expect(()=>validateProject(project)).toThrow(/particles/);
  project.nodes.pop();
  expect(()=>validateProject({...project,occlusion:3})).toThrow();
  expect(()=>validateProject({...project,environment:{preset:'custom',rgbe:''}})).toThrow();
  const water=createShader('Water');
  expect(shaderMaterial(water,new MeshStandardMaterial()).defines.SOFTN_WATER).toBe(1);
  expect(shaderMaterial({...water,water:undefined},new MeshStandardMaterial()).defines.SOFTN_WATER).toBeUndefined();
  project.nodes[0].shader={...water,water:{reflectivity:2,clarity:0}};
  expect(()=>validateProject(project)).toThrow(/water/);
});
