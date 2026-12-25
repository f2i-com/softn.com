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

it('recognizes alternating missed refreshes without penalizing a stable 30 FPS cap or isolated stalls',()=>{
  const r=new AdaptiveResolution();
  for(let i=0;i<120;i++)r.update(i%30 ? 1000/30 : 130);
  expect(r.scale).toBe(1);
  for(let i=0;i<8;i++){
    r.update(1000/30);
    r.update(50);
  }
  expect(r.scale).toBe(.75);
  for(let i=0;i<120;i++)r.update(1000/30);
  expect(r.scale).toBe(.75);
});

it('gets its resolution back on a display that shows 30 pictures a second',()=>{
  const r=new AdaptiveResolution();
  const seconds=(count:number,ms:number)=>{for(let i=0;i<count*1000/ms;i++)r.update(ms);};
  // The game loads: some long frames.
  seconds(1,130);
  expect(r.scale).toBe(.5);
  seconds(8,1000/32);
  expect(r.scale).toBe(.5);
  seconds(2.3,1000/32);
  expect(r.scale).toBe(.75);
  // Too much for this computer: it waits twice as long before it tries again.
  for(let i=0;i<8;i++)r.update(45);
  expect(r.scale).toBe(.5);
  seconds(15,1000/32);
  expect(r.scale).toBe(.5);
  seconds(7,1000/32);
  expect(r.scale).toBe(.75);
  // One slow frame now and then keeps it where it is.
  for(let i=0;i<20;i++){seconds(5,1000/32);r.update(60);}
  expect(r.scale).toBe(.75);
});

it('requires sustained severe pressure to fall straight to half resolution',()=>{
  const moderate=new AdaptiveResolution(),severe=new AdaptiveResolution();
  for(const ms of [16,16,42,42,42,120])moderate.update(ms);
  for(const ms of [16,16,120,120,120,120])severe.update(ms);
  expect(moderate.scale).toBe(.75);
  expect(severe.scale).toBe(.5);
});

it('recovers from the software adapter starting scale despite jitter, without rushing on fast displays',()=>{
  const r=new AdaptiveResolution();
  r.scale=.75;
  for(let i=0;i<180;i++)r.update(8);
  expect(r.scale).toBe(.75);
  for(let i=0;i<10;i++)r.update(8);
  expect(r.scale).toBe(1);
  const jitter=new AdaptiveResolution();
  jitter.scale=.75;
  for(let i=0;i<120;i++)jitter.update(i%30 ? 17 : 26);
  expect(jitter.scale).toBe(1);
});

it('backs off a failed upgrade before trying full quality again',()=>{
  const r=new AdaptiveResolution();
  const frames=(count:number,ms:number)=>{for(let i=0;i<count;i++)r.update(ms);};
  frames(6,45);
  frames(92,16);
  expect(r.scale).toBe(1);
  frames(6,45);
  frames(92,16);
  expect(r.scale).toBe(.75);
  frames(90,16);
  expect(r.scale).toBe(1);
});

it('reduces sustained multi-second frames without treating a pause as rendering work',()=>{
  const r=new AdaptiveResolution();
  for(const ms of [2660,16,2650,2670,15000,2700,2600])expect(r.update(ms)).toBe(false);
  expect(r.scale).toBe(1);
  expect(r.update(2650)).toBe(true);
  expect(r.scale).toBe(.5);
  for(let i=0;i<92;i++)r.update(16);
  expect(r.scale).toBe(.75);
  for(const ms of [1700,1350,1900])r.update(ms);
  expect(r.scale).toBe(.5);
  // The slowest computers need it most.
  const slowest=new AdaptiveResolution();
  expect([9000,6500,7000].map(ms=>slowest.update(ms))).toEqual([false,false,true]);
  expect(slowest.scale).toBe(.5);
  const fixed=new AdaptiveResolution(1);
  for(let i=0;i<6;i++)expect(fixed.update(2600)).toBe(false);
  expect(fixed.scale).toBe(1);
});

it('discards old timing evidence across clock gaps',()=>{
  for(const gap of [0,-1,NaN,Infinity,5000]){
    const r=new AdaptiveResolution();
    for(let i=0;i<5;i++)r.update(45);
    expect(r.update(gap)).toBe(false);
    r.update(45);
    expect(r.scale).toBe(1);
  }
});

it.each([.5,.65,.75,1])('preserves an explicit scale of %s under all timing conditions',scale=>{
  const r=new AdaptiveResolution(scale);
  let changes=0;
  for(const ms of [120,16,50,0,8])for(let i=0;i<200;i++)if(r.update(ms))changes++;
  expect(changes).toBe(0);
  expect(r.scale).toBe(scale);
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
