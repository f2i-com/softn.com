import { expect,it } from 'vitest';
import { AdaptiveResolution } from '../src/resolution';
import { DoubleSide, FrontSide, Mesh, WebGLRenderTarget } from 'three';
import { GameScene } from '../src/scene';
import { createProject,makeNode,validateProject } from '../src/project';
import { createShader,validateShader } from '../src/shader';

it('ignores isolated stalls, sheds pixels under sustained pressure and restores them gradually',()=>{
  const r=new AdaptiveResolution();
  const frames=(n:number,ms:number)=>{for(let i=0;i<n;i++)r.update(ms);};
  frames(4,16);frames(1,120);frames(2,16);
  expect(r.scale).toBe(1);
  frames(4,45);
  expect(r.scale).toBe(.75);
  frames(10,115);
  expect(r.scale).toBe(.5);
  frames(90,16);
  expect(r.scale).toBe(.75);
  frames(92,16);
  expect(r.scale).toBe(1);
  const fixed=new AdaptiveResolution(1);
  for(let i=0;i<40;i++)expect(fixed.update(120)).toBe(false);
  expect(fixed.scale).toBe(1);
  expect(()=>validateProject({...createProject(),renderScale:0})).toThrow();
});

it('rejects invalid mirror settings',()=>{
  const p=createShader('Mirror');
  expect(()=>validateShader(p)).not.toThrow();
  expect(()=>validateShader({...p,mirror:undefined})).toThrow(/mirror/);
  expect(()=>validateShader({...p,mirror:{face:'-Y',roughness:2}})).toThrow(/mirror/);
});

it('scales play effects reversibly while keeping authored and shader surfaces double-sided',()=>{
  const p=createProject();
  p.nodes=[
    makeNode('sphere','ball'),
    makeNode('box','glass',{shader:createShader('Program')}),
    makeNode('box','water',{shader:createShader('Water')}),
    makeNode('terrain','hill'),
  ];
  const scene=new GameScene(p);
  const side=(id:string)=>(scene.objects.get(id) as Mesh).material;
  scene.sun.shadow.map=new WebGLRenderTarget(8,8);
  scene.setPlayQuality('performance');
  expect(scene.sun.shadow.mapSize.x).toBe(512);
  expect(scene.sun.shadow.map).toBeNull();
  expect(side('ball')).toMatchObject({side:FrontSide});
  for(const id of ['water','glass','hill'])expect(side(id)).toMatchObject({side:DoubleSide});
  expect(scene.scene.userData.softnFast).toBe(true);
  scene.setPlayQuality('full');
  expect(scene.sun.shadow.mapSize.x).toBe(2048);
  expect(side('ball')).toMatchObject({side:DoubleSide});
  expect(scene.scene.userData.softnFast).toBe(false);
  scene.dispose();
  expect(()=>validateProject({...p,playQuality:'invalid'})).toThrow();
});
