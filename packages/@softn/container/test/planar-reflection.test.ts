import * as T from 'three';
import { expect, it, vi } from 'vitest';
import { SceneColorPass } from '../src/scene-color';

function setup(budget=Infinity, ortho=false) {
  const reserve=vi.fn((bytes:number)=>bytes<=budget);
  const pass=new SceneColorPass(T,undefined,undefined,reserve);
  const scene=new T.Scene();
  const camera=ortho ? new T.OrthographicCamera(-6,6,5,-5,.01,100) : new T.PerspectiveCamera(60,1.6,.01,100);
  camera.position.set(0,5,7);
  camera.lookAt(0,0,0);
  const size=new T.Vector2(1600,1000);
  const prior=new T.WebGLRenderTarget();
  let current=prior;
  const draws:{target:T.WebGLRenderTarget;camera:T.Camera}[]=[];
  const renderer={
    autoClear:false,getDrawingBufferSize:(out:T.Vector2)=>out.copy(size),
    setRenderTarget:(t:T.WebGLRenderTarget)=>{current=t;},getRenderTarget:()=>current,
    render:vi.fn((_s:T.Scene,c:T.Camera)=>{ draws.push({target:current,camera:c}); }),
  };
  const add=(height:number,mat=new T.ShaderMaterial({defines:{SOFTN_WATER:1}}))=>{
    const mesh=new T.Mesh(new T.BoxGeometry(3,.2,2),mat);
    mesh.position.y=height-.1;
    scene.add(mesh);
    return mesh;
  };
  const draw=()=>{
    draws.length=0;
    pass.render(renderer as unknown as T.WebGLRenderer,scene,camera);
    return draws.slice(0,-1);
  };
  return {scene,add,draw,reserve,size,renderer,camera,prior,pass};
}

it.each([false,true])('shares coplanar tiles and clips at every transformed height (ortho %s)',ortho=>{
  const {add,draw,camera,scene,pass,reserve}=setup(Infinity,ortho);
  const a=add(0), b=add(0), c=add(0);
  const holder=new T.Group();
  holder.position.y=1;
  holder.add(c);
  scene.add(holder);
  const mirrors=draw();
  expect(mirrors.map(m=>Math.round(m.camera.position.y)).sort()).toEqual([-3,-5]);
  const target=(m:typeof a)=>m.material.uniforms.softnMirror.value;
  expect(target(a)).toBe(target(b));
  expect(target(c)).not.toBe(target(a));
  expect(reserve).toHaveBeenLastCalledWith(2*768*480*12);
  for(const mirror of mirrors) {
    const y=(camera.position.y+mirror.camera.position.y)*.5;
    const sample=(h:number)=>new T.Vector3(0,h,0).project(mirror.camera).z;
    expect(sample(y-.15)).toBeLessThan(-1);
    expect(sample(y+.15)).toBeGreaterThan(-1);
  }
  const release=vi.spyOn(mirrors[1].target,'dispose');
  holder.position.y=0;
  expect(draw()).toHaveLength(1);
  expect(release).toHaveBeenCalledOnce();
  expect(target(c)).toBe(target(a));
  b.rotation.z=Math.PI/5;
  expect(draw()).toHaveLength(2);
  expect(target(b)).not.toBe(target(a));
  b.position.x=120;
  expect(draw()).toHaveLength(1);
  expect(target(b)).toBeNull();
  pass.dispose();
  expect(reserve).toHaveBeenLastCalledWith(0);
});

it('caps the combined pixel budget, releases removed targets and clears stale uniforms',()=>{
  const {scene,add,draw,reserve}=setup();
  const tiles=Array.from({length:10},(_,i)=>add(i*.2));
  expect(draw()).toHaveLength(4);
  scene.userData.softnReflectionPlanes=20;
  const draws=draw();
  expect(draws).toHaveLength(8);
  expect(reserve.mock.calls.at(-1)![0]).toBeLessThanOrEqual(2097152*12);
  const dispose=vi.spyOn(draws[0].target,'dispose');
  scene.userData.softnReflectionPlanes=0;
  expect(draw()).toHaveLength(0);
  expect(dispose).toHaveBeenCalledOnce();
  expect(reserve).toHaveBeenLastCalledWith(0);
  for(const tile of tiles) expect(tile.material.uniforms.softnMirrorReady.value).toBe(0);
});

it('tries lower resolution under pressure, then keeps the larger visible surface',()=>{
  const {add,draw,reserve}=setup(384*240*12);
  const large=add(.5), small=add(0);
  small.scale.setScalar(.1);
  const [mirror]=draw();
  expect(mirror.target.width).toBe(384);
  expect(reserve).toHaveBeenLastCalledWith(384*240*12);
  expect(large.material.uniforms.softnMirrorReady.value).toBe(1);
  expect(small.material.uniforms.softnMirrorReady.value).toBe(0);
});

it('binds shared materials per draw and restores object hooks even on an exception',()=>{
  const {add,draw,renderer,scene,camera,prior}=setup();
  const a=add(0),b=add(1,a.material);
  const hook=a.onBeforeRender=vi.fn();
  const values:T.Texture[]=[];
  renderer.render.mockImplementation((_s,c)=>{
    if(c!==camera) return;
    for (const mesh of [a,b]) {
      mesh.onBeforeRender(renderer as unknown as T.WebGLRenderer,scene,camera,mesh.geometry,mesh.material,new T.Group());
      values.push(mesh.material.uniforms.softnMirror.value);
    }
    throw new Error('presentation interrupted');
  });
  expect(draw).toThrow('presentation interrupted');
  expect(values).toHaveLength(2);
  expect(values[0]).not.toBe(values[1]);
  expect(a.onBeforeRender).toBe(hook);
  expect(hook).toHaveBeenCalledOnce();
  expect(a.material.visible).toBe(true);
  expect(renderer.getRenderTarget()).toBe(prior);
  expect(renderer.autoClear).toBe(false);
});
