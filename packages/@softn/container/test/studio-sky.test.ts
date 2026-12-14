import * as T from 'three';
import { it, expect, vi } from 'vitest';
import { SceneColorPass } from '../src/scene-color';
import { StudioSky } from '../src/studio-sky';

function setup(enabled=true) {
  const mirror=vi.fn((n:number)=>enabled || !n);
  const sky=vi.fn((n:number)=>enabled || !n);
  const pass=new SceneColorPass(T,undefined,undefined,mirror,sky);
  const scene=new T.Scene(), camera=new T.PerspectiveCamera();
  camera.position.set(1,4,6);
  camera.lookAt(0,0,0);
  scene.userData.softnEnvironment={preset:'night',rotation:30,intensity:.8,background:true};
  const draws:{eye:number;env:T.Texture|null;target?:T.WebGLRenderTarget}[]=[];
  let current:T.WebGLRenderTarget|undefined;
  const renderer={
    autoClear:false,extensions:{has:()=>true},
    getDrawingBufferSize:(v:T.Vector2)=>v.set(2000,1000),
    getRenderTarget:()=>current,
    setRenderTarget:(t?:T.WebGLRenderTarget)=>{current=t;},
    render:(s:T.Scene,c:T.Camera)=>draws.push({eye:c.position.y,env:s.environment,target:current}),
  };
  const draw=()=>pass.render(renderer as unknown as T.WebGLRenderer,scene,camera);
  return {pass,draw,draws,mirror,sky,scene,renderer};
}

it('shares a clipped mirror across water tiles, restores scene state and releases buffers',()=>{
  const {pass,draw,draws,scene,renderer,mirror,sky}=setup();
  const make=()=>{
    const mat=new T.ShaderMaterial({defines:{SOFTN_WATER:1,SOFTN_SCENE_COLOR:1}});
    scene.add(new T.Mesh(new T.BoxGeometry(),mat));
    return mat;
  };
  const a=make(),b=make();
  draw();
  expect(draws.map(d=>d.eye)).toEqual([-3,4,4]);
  expect(draws[0].target?.width).toBe(768);
  expect(draws[0].env?.type).toBe(T.HalfFloatType);
  expect(scene.environment).toBeNull();
  expect(scene.background).toBeNull();
  expect(renderer.autoClear).toBe(false);
  expect(a.uniforms.softnMirror.value).toBe(b.uniforms.softnMirror.value);
  expect(a.uniforms.softnMirrorReady.value).toBe(1);
  pass.dispose();
  expect(mirror).toHaveBeenLastCalledWith(0);
  expect(sky).toHaveBeenLastCalledWith(0);
});

it('keeps rendering under quota pressure and avoids glow reductions for occlusion only',()=>{
  const {draw,draws,scene}=setup(false);
  const mat=new T.ShaderMaterial({defines:{SOFTN_WATER:1}});
  scene.add(new T.Mesh(new T.BoxGeometry(),mat));
  scene.userData.softnOcclusion=1;
  draw();
  expect(draws).toHaveLength(2);
  expect(draws[0].target?.depthTexture).toBeInstanceOf(T.DepthTexture);
  expect(draws[0].env).toBeNull();
  expect(mat.uniforms.softnMirrorReady.value).toBe(0);
  expect(mat.visible).toBe(true);
});

it('reuses the HDR texture across rotation and intensity edits',()=>{
  const {scene}=setup();
  const sky=new StudioSky(T);
  const first=sky.prepare(scene)!;
  const dispose=vi.spyOn(first,'dispose');
  scene.userData.softnEnvironment={...scene.userData.softnEnvironment,rotation:15};
  expect(sky.prepare(scene)).toBe(first);
  scene.userData.softnEnvironment=undefined;
  expect(sky.prepare(scene)).toBeUndefined();
  expect(dispose).toHaveBeenCalledOnce();
});
