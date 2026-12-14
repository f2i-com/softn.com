import { describe,expect,it } from 'vitest';
import * as T from 'three';
import * as G from 'three/webgpu';
import { postSettings } from '../src/webgpu-lens';

describe('WebGPU composite uniforms',()=>{
  it('reconstructs camera depth for both projections and updates world-space matrices',()=>{
    const scene=new T.Scene();
    const {values,update}=postSettings(G);
    for(const camera of [new T.PerspectiveCamera(64,1.6,.05,100),new T.OrthographicCamera(-3,4,2,-1,.05,100)]){
      camera.coordinateSystem=T.WebGPUCoordinateSystem;
      camera.position.set(4,3,8);
      camera.lookAt(0,.8,1);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      update(scene,camera,800,500);
      const clip=new T.Matrix4().fromArray(values,48);
      const unproject=new T.Matrix4().fromArray(values,32);
      const world=new T.Matrix4().fromArray(values,64);
      const point=new T.Vector3(.7,-.8,-5);
      const projected=point.clone().applyMatrix4(clip);
      expect(projected.z).toBeGreaterThan(0);
      expect(projected.z).toBeLessThan(1);
      const [a,b,c,d]=values.subarray(8,12);
      expect(-(a*projected.z+b)/(c*projected.z+d)).toBeCloseTo(5,3);
      const reconstructed=projected.applyMatrix4(unproject).applyMatrix4(world);
      expect(reconstructed.distanceTo(point.applyMatrix4(camera.matrixWorld))).toBeLessThan(.0001);
    }
  });

  it('packs floor height zero, aperture, haze and grading, then resets neutral controls on the next frame',()=>{
    const scene=new T.Scene(),camera=new T.PerspectiveCamera();
    const {values,update}=postSettings(G);
    scene.userData.softnFast=true;
    scene.userData.softnLens={
      exposure:2,filmic:true,antialias:true,vignette:.5,occlusionRadius:1.25,
      aperture:16,focusDistance:4,focusRange:.25,reflections:.75,reflectionHeight:0,
      mist:.125,mistHeight:-1,mistColor:'#80ff00',mistFalloff:2,mistDistance:55,
    };
    scene.userData.softnBloom=1.5;
    scene.userData.softnOcclusion=.5;
    update(scene,camera,960,540);
    expect(values.byteLength).toBe(464);
    expect(Array.from(values.slice(0,8))).toEqual([4,1,1,0,1.5,.5,.5,3]);
    expect(Array.from(values.slice(12,28))).toEqual([
      960,540,1.25,camera.far,4,.25,8,1,.75,14,0,1,.125,-1,2,55,
    ]);
    expect(values[28]).toBeCloseTo(.21586,4); // sRGB to linear colour
    expect(Array.from(values.slice(29,32))).toEqual([1,0,0]);
    scene.userData={};
    update(scene,camera,1280,720);
    expect(Array.from(values.slice(0,8))).toEqual([1,1,1,0,0,0,0,0]);
    expect(Array.from(values.slice(16,25))).toEqual([10,.5,0,0,0,14,0,0,0]);
  });

  it('matches the WebGPU light constructors, visibility, falloff and three-emitter budget',()=>{
    const scene=new T.Scene(),camera=new T.PerspectiveCamera();
    const {values,update}=postSettings(G);
    const spot=new G.SpotLight(0xff0000,20,6,Math.PI/3,.5);
    spot.position.set(0,4,0);
    const hidden=new G.PointLight();
    hidden.visible=false;
    const last=new G.PointLight();
    last.position.set(10,10,10);
    scene.add(hidden,spot,new G.PointLight(),new G.PointLight(),last);
    scene.updateMatrixWorld();
    scene.userData.softnLens={mist:.15,scattering:2};
    update(scene,camera,640,360);
    expect(values[31]).toBe(3);
    expect(Array.from(values.slice(80,84))).toEqual([0,4,0,6]);
    expect(Array.from(values.slice(88,92))).toEqual([0,0,0,1000]);
    expect(values[92]).toBeCloseTo(20*2*.18);
    expect(values[95]).toBeCloseTo(Math.cos(Math.PI/6));
    expect(Array.from(values.slice(104,108))).toEqual([0,-1,0,.5]);
    expect(values[111]).toBe(-2); // point light, no cone
    scene.userData.softnLens.scattering=0;
    update(scene,camera,640,360);
    expect(values[31]).toBe(0);
  });
});
