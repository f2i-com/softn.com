import * as T from 'three';
import { expect, it, vi } from 'vitest';
import { drawnSky, skyAngle, SkyDome, validSky, validSkyLook } from '../src/sky-dome';
import { validEnvironment } from '../src/studio-sky';
import { SceneColorPass } from '../src/scene-color';

const sky={style:'clouds',zenith:'#2468c2',horizon:'#c9dff0',cover:.5,drift:1} as const;
const env={preset:'alpine',intensity:.8,rotation:0,background:true} as const;
const look:number[]=[.6,.48,-.64,1, 1,.9,.7,.5, .02,.14,.54,3, .58,.74,.87,1];
/** The same frame with one number changed. */
const changed=(index:number,value:number)=>look.map((n,i)=>i===index ? value : n);

it('accepts a complete sky and nothing beside it',()=>{
  expect(validSky(sky)).toBe(true);
  expect(validEnvironment({...env,sky})).toBe(true);
  expect(validEnvironment(env)).toBe(true);
  for(const bad of [null,[],'clouds',{...sky,style:'storm'},{...sky,zenith:'blue'},{...sky,horizon:'#fff'},{...sky,cover:1.1},
    {...sky,cover:NaN},{...sky,drift:-1},{...sky,drift:6},{...sky,cover:'0.5'},{...sky,shader:'x'},{style:'clear'}]) {
    expect(validSky(bad),JSON.stringify(bad)).toBe(false);
    expect(validEnvironment({...env,sky:bad}),JSON.stringify(bad)).toBe(false);
  }
});

it('takes only sixteen finite numbers for a frame',()=>{
  expect(validSkyLook(look)).toBe(true);
  expect(validSkyLook(Float64Array.from(look))).toBe(true);
  for(const bad of [undefined,'0123456789abcdef',{length:16},look.slice(1),[...look,0],changed(3,NaN),changed(3,Infinity),
    changed(3,'1' as unknown as number),changed(3,1e9)])expect(validSkyLook(bad)).toBe(false);
});

// The SDK asks for a plain background, which is what an older host shows.
function setup(background=false) {
  const scene=new T.Scene(),camera=new T.PerspectiveCamera();
  scene.background=new T.Color('#123456');
  scene.userData={softnEnvironment:{...env,sky,background},softnSky:look};
  const reserveSky=vi.fn((_bytes:number)=>true);
  const pass=new SceneColorPass(T,undefined,undefined,undefined,reserveSky);
  const drawn:{sky?:T.Mesh<T.BufferGeometry,T.ShaderMaterial>;background:unknown;angle:number}[]=[];
  const size=new T.Vector2(640,360);
  const renderer={autoClear:true,extensions:{has:()=>true},getDrawingBufferSize:(v:T.Vector2)=>v.copy(size),
    getRenderTarget:()=>null,setRenderTarget(){},
    render:vi.fn((s:T.Scene)=>{drawn.push({sky:s.getObjectByName('SoftN sky') as never,background:s.background,angle:s.environmentRotation.y});})};
  return {scene,camera,pass,drawn,size,renderer,reserveSky,draw:()=>pass.render(renderer as unknown as T.WebGLRenderer,scene,camera)};
}

it.each([false,true])('joins the scene for the draw alone, behind everything and in place of the picture (background %s)',picture=>{
  const {scene,drawn,draw,pass}=setup(picture);
  draw();
  const [{sky:mesh,background,angle}]=drawn;
  expect(mesh).toBeTruthy();
  expect(mesh!.frustumCulled).toBe(false);
  expect(mesh!.material.depthWrite).toBe(false);
  expect(mesh!.renderOrder).toBeGreaterThan(1e5);
  expect(mesh!.material.transparent).toBe(false);
  expect(background).toBe(scene.background);
  // The picture's sun, at (.6,-.8), turns to the light's bearing.
  expect(Math.cos(Math.atan2(-.8,.6)-angle)).toBeCloseTo(.6/Math.hypot(.6,.64),6);
  expect(scene.children).toHaveLength(0);
  expect(scene.environment).toBeNull();
  expect(scene.environmentRotation.y).toBe(0);
  const gone=vi.spyOn(mesh!.material,'dispose');
  pass.dispose();
  expect(gone).toHaveBeenCalledOnce();
});

it('shows the picture without a drawn sky, and neither when the sky is hidden',()=>{
  const {scene,drawn,draw}=setup();
  scene.userData.softnEnvironment=env;
  draw();
  expect(drawn[0].sky).toBeUndefined();
  expect(drawn[0].background).toBeInstanceOf(T.DataTexture);
  expect(drawn[0].angle).toBe(0);
  // Not shown, while its light stays.
  scene.userData.softnEnvironment={...env,sky,background:false};
  scene.userData.softnSky=Object.assign([...scene.userData.softnSky],{3:-1});
  draw();
  expect(drawn[1].sky).toBeUndefined();
  expect(drawn[1].background).toBe(scene.background);
  scene.userData={softnEnvironment:{...env,sky},softnSky:changed(0,NaN)};
  expect(drawnSky(scene)).toBeUndefined();
});

it('needs no more memory for a larger window or moving clouds',()=>{
  const {scene,drawn,draw,size,reserveSky}=setup();
  draw();
  const reserved=reserveSky.mock.calls.length;
  for(let i=0;i<5;i++) {
    size.set(640+i*300,360+i*200);
    scene.userData.softnSky=changed(11,i);
    draw();
  }
  expect(reserveSky).toHaveBeenCalledTimes(reserved);
  expect(new Set(drawn.map(d=>d.sky)).size).toBe(1);
  expect(drawn.at(-1)!.sky!.material.uniforms.lookZenith.value.w).toBe(4);
});

it('leaves out the clouds in performance quality without another shader',()=>{
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(),dome=new SkyDome(T);
  scene.userData={softnEnvironment:{...env,sky},softnSky:look};
  camera.layers.set(3);
  expect(dome.begin(scene,camera)).toBe(true);
  const mesh=scene.children[0] as T.Mesh<T.BufferGeometry,T.ShaderMaterial>, version=mesh.material.version;
  expect(mesh.material.uniforms.plain.value).toBe(0);
  expect(mesh.layers.test(camera.layers)).toBe(true);
  dome.end();
  scene.userData.softnFast=true;
  dome.begin(scene,camera);
  expect(mesh.material.uniforms.plain.value).toBe(1);
  expect(mesh.material.version).toBe(version);
  dome.dispose();
  expect(scene.children).toHaveLength(0);
});

it('turns a picture with a sun, and only the slider turns the others',()=>{
  const scene=new T.Scene();
  const angle=(preset:string,row=look)=>{
    scene.userData={softnEnvironment:{...env,preset,rotation:90,sky},softnSky:row};
    return skyAngle(scene);
  };
  expect(angle('studio')).toBeCloseTo(Math.PI/2);
  expect(angle('custom')).toBeCloseTo(Math.PI/2);
  expect(angle('alpine')-Math.PI/2).toBeCloseTo(Math.atan2(-.8,.6)-Math.atan2(-.64,.6));
  expect(angle('alpine',[0,1,0,...look.slice(3)])).toBeCloseTo(Math.PI/2);
});
