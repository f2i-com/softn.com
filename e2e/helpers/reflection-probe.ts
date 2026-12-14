import * as T from 'three';
import { createShader, shaderMaterial } from '../../packages/@softn/game/src/shader';
import { SceneColorPass } from '../../packages/@softn/container/src/scene-color';

// The red and green markers are 0.8 above their respective waterlines.
// A camera mirrored about the wrong height misses the green marker.
export function reflectionPixels() {
  const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas')!,antialias:false});
  renderer.outputColorSpace=T.LinearSRGBColorSpace;
  renderer.setSize(512,384,false);
  const pass=new SceneColorPass(T);
  const gl=renderer.getContext();
  const results=measureReflections((scene,camera)=>pass.render(renderer,scene,camera),(x,y)=>{
    const pixel=new Uint8Array(4);
    gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    return Array.from(pixel);
  },()=>gl.getError());
  pass.dispose();
  renderer.dispose();
  return results;
}

export function measureReflections(draw:(scene:T.Scene,camera:T.Camera)=>void,
  pixelAt:(x:number,y:number)=>number[],error:()=>number) {
  const scene=new T.Scene();
  scene.background=new T.Color(0);
  const shader=createShader('Water');
  shader.strength=0;
  shader.water={reflectivity:1,clarity:0};
  const base=new T.MeshStandardMaterial({color:0});
  const water=shaderMaterial(shader,base);
  const geometry=new T.BoxGeometry(3,.12,4.4);
  const lower=new T.Mesh(geometry,water);
  lower.position.set(-1.55,-.06,0);
  const upper=new T.Mesh(geometry,water);
  upper.position.set(1.55,1.14,0);
  const red=new T.Mesh(new T.BoxGeometry(.64,.64,.64),new T.MeshBasicMaterial({color:0xff0000}));
  const green=new T.Mesh(red.geometry,new T.MeshBasicMaterial({color:0x00ff00}));
  red.position.set(-1.55,.8,-1.4);
  green.position.set(1.55,2,-1.4);
  scene.add(lower,upper,red,green);
  const run=(camera:T.Camera)=>{
    camera.position.set(0,5,7);
    camera.lookAt(0,0,0);
    const sample=(x:number,y:number)=>{
      const p=new T.Vector3(x,y,-1.4).project(camera);
      return pixelAt(Math.floor(256*(p.x+1)),Math.floor(192*(p.y+1)));
    };
    scene.userData.softnReflectionPlanes=2;
    draw(scene,camera);
    const left=sample(-1.55,-.8),right=sample(1.55,.4);
    scene.userData.softnReflectionPlanes=0;
    draw(scene,camera);
    return {left,right,disabled:sample(1.55,.4),error:error()};
  };
  const results=[run(new T.OrthographicCamera(-4,4,3,-3,.1,50)),run(new T.PerspectiveCamera(44,4/3,.1,50))];
  // A marker behind the eye cannot be reconstructed from screen pixels.
  // A closer green decoy behind the mirror must be clipped by the plane.
  scene.remove(lower,upper);
  const finish=createShader('Mirror');
  finish.strength=1;
  const mirror=shaderMaterial(finish,base);
  const wall=new T.Mesh(new T.BoxGeometry(6,5,.1),mirror);
  wall.position.z=-.05;
  scene.add(wall);
  red.position.set(0,0,7);
  green.position.set(0,0,-1);
  for(const [index,camera] of [new T.OrthographicCamera(-4,4,3,-3,.1,50),
      new T.PerspectiveCamera(44,4/3,.1,50)].entries()){
    camera.position.z=5;
    const read=(budget:number)=>{
      scene.userData.softnReflectionPlanes=budget;
      draw(scene,camera);
      return pixelAt(256,192);
    };
    Object.assign(results[index],{mirror:read(1),fallback:read(0),error:error()});
  }
  mirror.dispose();wall.geometry.dispose();
  for (const resource of [base,water,geometry,red.geometry,red.material,green.material]) resource.dispose();
  return results as (typeof results[number] & {mirror:number[];fallback:number[]})[];
}
