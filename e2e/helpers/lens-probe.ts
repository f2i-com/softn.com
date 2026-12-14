import * as T from 'three';
import { SceneColorPass } from '../../packages/@softn/container/src/scene-color';
import type { GameLens } from '../../packages/@softn/container/src/lens';

// Black/white bars at two different view depths. Their projected widths
// are identical, so their measured contrast should swap when we pull focus.
export function lensPixels() {
  const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas')!,antialias:false});
  renderer.outputColorSpace=T.LinearSRGBColorSpace;
  renderer.setSize(512,256,false);
  const pass=new SceneColorPass(T);
  const gl=renderer.getContext();
  const geometry=new T.PlaneGeometry(1,1);
  const bars=new T.ShaderMaterial({
    vertexShader:'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'void main(){gl_FragColor=vec4(vec3(step(2.,mod(gl_FragCoord.x,4.))),1.);}',
  });
  const run=(camera:T.Camera)=>{
    const scene=new T.Scene();
    for(const [sign,depth] of [[-1,3],[1,12]]) {
      const plane=new T.Mesh(geometry,bars);
      const width=(camera instanceof T.OrthographicCamera ? 1 : depth)/camera.projectionMatrix.elements[0];
      plane.scale.set(width,2*width,1);
      plane.position.set(sign*width/2,0,-depth);
      scene.add(plane);
    }
    const row=new Uint8Array(4*512);
    function read(lens:GameLens) {
      scene.userData.softnLens=lens;
      pass.render(renderer,scene,camera);
      gl.readPixels(0,128,512,1,gl.RGBA,gl.UNSIGNED_BYTE,row);
      return [128,384].map(x=>{
        let contrast=0;
        for(let i=x-64;i<x+64;i++) contrast+=Math.abs(row[i*4]-127.5);
        return Math.round(contrast/128);
      });
    }
    const near=read({focusDistance:3,aperture:24});
    const far=read({focusDistance:12,aperture:24});
    const exposure=read({exposure:-1});
    return {near,far,exposure,error:gl.getError()};
  };
  const results=[run(new T.OrthographicCamera(-2,2,1,-1,.1,50)),run(new T.PerspectiveCamera(48,2,.1,50))];
  bars.dispose();geometry.dispose();pass.dispose();renderer.dispose();
  return results;
}
