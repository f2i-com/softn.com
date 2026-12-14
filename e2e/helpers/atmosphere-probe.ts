import * as T from 'three';
import { SceneColorPass } from '../../packages/@softn/container/src/scene-color';
import type { GameLens } from '../../packages/@softn/container/src/lens';

export function atmospherePixels() {
  const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas')!,antialias:false});
  renderer.outputColorSpace=T.LinearSRGBColorSpace;
  renderer.setSize(256,192,false);
  const pass=new SceneColorPass(T);
  const gl=renderer.getContext(),scene=new T.Scene();
  scene.background=new T.Color(0);
  const floor=new T.Mesh(new T.BoxGeometry(12,.1,14),new T.MeshBasicMaterial({color:0x202020}));
  floor.position.y=-.05;
  const tower=new T.Mesh(new T.BoxGeometry(1.6,2.5,1.3),new T.MeshBasicMaterial({color:0xff0000}));
  tower.position.y=1.25;
  const lamp=new T.PointLight(0x00ff00,22,8);
  lamp.position.set(0,1.3,2);
  scene.add(floor,tower,lamp);
  const run=(camera:T.Camera)=>{
    camera.position.set(0,3,7);
    camera.lookAt(0,.5,0);
    const read=(lens:GameLens,ao=0)=>{
      scene.userData.softnLens=lens;
      scene.userData.softnOcclusion=ao;
      pass.render(renderer,scene,camera);
      const rgb=new Uint8Array(256*192*4);
      gl.readPixels(0,0,256,192,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
      return rgb;
    };
    function differential(a:Uint8Array,b:Uint8Array,channel:number,threshold:number){
      let count=0;
      for(let i=channel;i<a.length;i+=4)if(a[i]-b[i]>threshold)count++;
      return count;
    }
    const base=read({});
    const reflection=read({reflections:1,reflectionHeight:0});
    const masked=read({reflections:1,reflectionHeight:3});
    const settings={mist:.14,mistColor:'#0000ff',mistFalloff:0};
    const mist=read({...settings,scattering:0}),light=read(settings);
    const high=read({...settings,mistHeight:-100,mistFalloff:5});
    const contact=read({occlusionRadius:1},2);
    return {reflection:differential(reflection,base,0,20),masked:differential(masked,base,0,20),
      mist:differential(mist,base,2,25),light:differential(light,mist,1,25),high:differential(high,base,2,25),
      contact:differential(base,contact,0,1),error:gl.getError()};
  };
  const results=[run(new T.PerspectiveCamera(45,4/3,.1,80)),run(new T.OrthographicCamera(-4,4,3,-3,.1,80))];
  for(const mesh of [floor,tower]){mesh.geometry.dispose();mesh.material.dispose();}
  pass.dispose();renderer.dispose();
  return results;
}
