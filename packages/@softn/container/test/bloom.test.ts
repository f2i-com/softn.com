import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { SceneColorPass } from '../src/scene-color';
import { edgeSamples,lensScale,validLens } from '../src/lens';

function setup(allow:boolean|number = true) {
  const reserve = vi.fn((bytes:number) => typeof allow==='number' ? bytes<=allow : allow || !bytes);
  const pass = new SceneColorPass(THREE,undefined,reserve);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const size = new THREE.Vector2(4096,2048);
  const prior = new THREE.WebGLRenderTarget();
  let current = prior;
  const renderer = {
    autoClear:false,
    extensions:{has:() => true},
    capabilities:{maxSamples:16},
    getDrawingBufferSize:(v:THREE.Vector2) => v.copy(size),
    getRenderTarget:() => current,
    setRenderTarget:vi.fn((target:THREE.WebGLRenderTarget) => {current=target;}),
    render:vi.fn(),
  };
  scene.userData.softnBloom = 0.4;
  const draw = () => pass.render(renderer as unknown as THREE.WebGLRenderer,scene,camera);
  return {pass,scene,prior,size,renderer,draw,reserve};
}

it('uses a bounded linear pyramid, keeps refraction coordinates aligned and releases on disable', () => {
  const {scene,renderer,prior,size,draw,reserve} = setup();
  const glass = new THREE.ShaderMaterial({defines:{SOFTN_SCENE_COLOR:1}});
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(),glass));
  draw();
  // One refraction capture, the main colour, four reductions and final presentation.
  expect(renderer.render).toHaveBeenCalledTimes(7);
  const levels = renderer.setRenderTarget.mock.calls.slice(2,-1).map(([level]) => level);
  expect(levels.map(l => l.width)).toEqual([2048,1024,512,256,128]);
  expect(levels.every(l => l.texture.type === THREE.HalfFloatType)).toBe(true);
  expect(reserve).toHaveBeenCalledWith(2097152*16);
  expect(glass.uniforms.softnViewport.value.toArray()).toEqual([2048,1024]);
  expect(renderer.getRenderTarget()).toBe(prior);
  expect(renderer.autoClear).toBe(false);
  size.set(320,240);
  draw();
  expect(levels[0].width).toBe(320);
  const release = vi.spyOn(levels[0],'dispose');
  scene.userData.softnBloom=0;
  draw();
  expect(release).toHaveBeenCalledTimes(1);
  expect(reserve).toHaveBeenLastCalledWith(0);
});

it('uses the existing depth pass and updates the first three visible scattering lights',()=>{
  const {scene,renderer,draw,reserve}=setup();
  scene.userData.softnBloom=0;
  scene.userData.softnLens={mist:.1,reflections:.7,reflectionHeight:-2,occlusionRadius:1.5};
  const spot=new THREE.SpotLight();
  spot.position.set(0,3,0);
  spot.updateMatrixWorld();
  scene.add(spot,new THREE.PointLight(),new THREE.PointLight(),new THREE.PointLight());
  draw();
  expect(renderer.render).toHaveBeenCalledTimes(2);
  const quad=renderer.render.mock.calls[1][0].children[0] as THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>;
  const u=quad.material.uniforms;
  expect(u.sheen.value.toArray()).toEqual([.7,14,-2,1]);
  expect(u.reach.value).toBe(1.5);
  expect(u.sourceCount.value).toBe(3);
  expect(u.fastEffects.value).toBe(false);
  scene.userData.softnFast=true;
  draw();
  expect(u.fastEffects.value).toBe(true);
  expect(u.cone.value[0].y).toBe(-1);
  expect(reserve).toHaveBeenCalledWith(2097152*16);
  scene.userData.softnLens={exposure:1};
  draw();
  expect(u.sourceCount.value).toBe(0);
  expect(u.haze.value.x).toBe(0);
  expect(u.sheen.value.x).toBe(0);
});

it('resolves supersampling only on request and keeps both post-processing caps', () => {
  const {scene,size,draw,reserve}=setup();
  const lens={supersample:true};
  expect(validLens(lens)).toBe(true);
  expect(validLens({supersample:1})).toBe(false);
  expect(lensScale(1280,720,{},false)).toBe(1);
  expect(lensScale(4096,384,lens,false)).toBe(.75);
  expect(lensScale(4096,2048,lens,false)).toBe(.5);
  size.set(1280,720);
  scene.userData.softnLens=lens;
  draw();
  expect(reserve).toHaveBeenCalledWith(1920*1080*16);
  scene.userData.softnFast=true;
  draw();
  expect(reserve).toHaveBeenCalledWith(1280*720*16);
});

it('draws four samples for fine edges and counts all their memory', () => {
  const {scene,size,renderer,draw,reserve}=setup();
  size.set(1280,720);
  scene.userData.softnLens={edges:'fine'};
  draw();
  const target=renderer.setRenderTarget.mock.calls[0][0];
  const quad=renderer.render.mock.calls.at(-1)![0].children[0] as THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>;
  const {smoothEdges}=quad.material.uniforms;
  expect(target.samples).toBe(4);
  // Resolved colour, depth and bloom levels, then RGBA16F and depth for each sample.
  expect(reserve).toHaveBeenLastCalledWith(1280*720*(16+4*12));
  expect(smoothEdges.value).toBe(0);
  const release=vi.spyOn(target,'dispose');
  draw();
  expect(release).not.toHaveBeenCalled();
  scene.userData.softnFast=true;
  draw();
  expect(target.samples).toBe(0);
  expect(release).toHaveBeenCalledOnce();
  expect(reserve).toHaveBeenLastCalledWith(1280*720*16);
  // The filter takes over, and follows the edge where the older one did not.
  expect(smoothEdges.value).toBe(-1);
  scene.userData.softnLens={antialias:true};
  draw();
  expect(smoothEdges.value).toBe(1);
  scene.userData.softnLens={filmic:true};
  draw();
  expect(smoothEdges.value).toBe(0);
});

it('filters edges instead when the memory for samples is refused or needed elsewhere', () => {
  const bytes=1280*720*(16+4*12);
  for(const limit of [bytes-1,bytes+1024]) {
    const {scene,size,renderer,draw,reserve}=setup(limit);
    size.set(1280,720);
    scene.userData.softnLens={edges:'fine'};
    draw();
    expect(renderer.setRenderTarget.mock.calls[0][0].samples).toBe(0);
    expect(reserve).toHaveBeenLastCalledWith(1280*720*16);
  }
});

it('accepts two kinds of edges and needs four samples from the device', () => {
  expect(validLens({edges:'fast'}) && validLens({edges:'fine'}) && validLens({})).toBe(true);
  for(const edges of ['off','FINE',4,true,null,{}])expect(validLens({edges}),String(edges)).toBe(false);
  expect(edgeSamples({edges:'fine'},false,4)).toBe(4);
  expect(edgeSamples({edges:'fine'},false,2)).toBe(0);
  expect(edgeSamples({edges:'fine'},true,4)).toBe(0);
  expect(edgeSamples({edges:'fast'},false,4)).toBe(0);
  expect(edgeSamples({antialias:true},false,4)).toBe(0);
});

it('draws directly if the worker cannot reserve memory', () => {
  const {draw,renderer,reserve} = setup(false);
  draw();
  expect(renderer.setRenderTarget).not.toHaveBeenCalled();
  expect(renderer.render).toHaveBeenCalledTimes(1);
  expect(reserve).toHaveBeenLastCalledWith(0);
});

it('restores the framebuffer after a failed reduction and can render the next frame', () => {
  const {prior,renderer,draw,pass} = setup();
  renderer.render.mockImplementationOnce(() => {}).mockImplementationOnce(() => {throw Error('draw failed');});
  expect(draw).toThrow(/draw failed/);
  expect(renderer.getRenderTarget()).toBe(prior);
  expect(renderer.autoClear).toBe(false);
  draw();
  expect(renderer.render).toHaveBeenCalledTimes(8);
  pass.dispose();
});
