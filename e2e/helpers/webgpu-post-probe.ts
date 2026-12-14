import * as T from 'three/webgpu';
import type { GameLens } from '../../packages/@softn/container/src/lens';
import { WebGPUPost } from '../../packages/@softn/container/src/webgpu-post';

// Render unlit, opaque primaries over a dark floor. This isolates lighting
// changes in the post pass from materials, exposure, shadows or a sky map.
export async function postPixels() {
  const adapter=await navigator.gpu?.requestAdapter();
  if(!adapter)return null;
  let w=384,h=256;
  const canvas=new OffscreenCanvas(w,h);
  const context=canvas.getContext('webgpu')!;
  const device=await adapter.requestDevice();
  device.pushErrorScope('validation');
  const renderer=new T.WebGPURenderer({canvas:canvas as unknown as HTMLCanvasElement,context,device,
    alpha:true,antialias:false,trackTimestamp:false});
  await renderer.init();
  renderer.setSize(w,h,false);
  const scene=new T.Scene();
  scene.background=new T.Color('#08121a');
  const persp=new T.PerspectiveCamera(52,w/h,.1,80);
  const ortho=new T.OrthographicCamera(-4.5,4.5,3,-3,.1,80);
  for(const cam of [persp,ortho]){
    cam.position.set(0,2.8,6);
    cam.lookAt(0,.6,0);
  }
  function box(width:number,height:number,depth:number,x:number,y:number,color:number) {
    const mesh=new T.Mesh(new T.BoxGeometry(width,height,depth),new T.MeshBasicMaterial({color}));
    mesh.position.set(x,y,0);
    scene.add(mesh);
  }
  box(14,.2,14,0,-.1,0x112020);
  box(1.2,2.4,1.2,0,1.2,0xff1300);
  box(.9,2,1.2,-2,1,0x19ff20);
  box(.8,1.5,1,2,.75,0x1320ff);
  const bulb=new T.PointLight(0xffffff,50,6);
  bulb.position.set(2.3,1,2);
  const spot=new T.SpotLight(0xb4d8ff,50,6,Math.PI*.12,.35);
  spot.position.set(-2,2,3);
  spot.target.position.set(-2,0,1);
  scene.add(bulb,spot,spot.target);
  const post=new WebGPUPost(T,device,context);
  const buffer=device.createBuffer({size:w*h*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  async function draw(lens:GameLens,camera:T.Camera=persp) {
    scene.userData.softnLens=lens;
    post.render(renderer,scene,camera,()=>true);
    const texture=context.getCurrentTexture();
    const encoder=device.createCommandEncoder();
    encoder.copyTextureToBuffer({texture},{buffer,bytesPerRow:w*4},[w,h]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const bytes=new Uint8Array(buffer.getMappedRange().slice(0,w*h*4));
    buffer.unmap();
    const red=bytes[(h/2*w+w/2)*4+(texture.format==='bgra8unorm'?2:0)];
    return {bytes,red};
  }
  function changed(a:{bytes:Uint8Array},b:{bytes:Uint8Array},from=0) {
    let count=0;
    for(let i=Math.floor(from*h)*w*4;i<a.bytes.length;i+=4){
      let diff=0;
      for(let j=0;j<3;j++)diff+=Math.abs(a.bytes[i+j]-b.bytes[i+j]);
      if(diff>4)count++;
    }
    return count;
  }
  try {
    const reflections={reflections:.95,reflectionHeight:0,reflectionDistance:9};
    const mist={mist:.25,mistColor:'#6275bb',mistHeight:.4,mistFalloff:.8};
    const defocus={aperture:24,focusDistance:2,focusRange:.05};
    const base=await draw({});
    const floor=changed(base,await draw(reflections),.65);
    const notFloor=changed(base,await draw({...reflections,reflectionHeight:-5}));
    const blurred=changed(base,await draw(defocus));
    const sharp=changed(base,await draw({...defocus,focusRange:100}));
    const unlit=await draw({...mist,scattering:0});
    const lit=await draw(mist);
    const attenuated=await draw({mist:Math.LN2,mistColor:'#000000',mistFalloff:0,mistDistance:1,scattering:0});
    const horizontal=await draw({},ortho);
    const orthoFloor=changed(horizontal,await draw(reflections,ortho),.65);
    const reset=changed(base,await draw({}));
    // Both pipelines and the bloom chain must bind the resized depth and colour targets.
    w/=2;h/=2;
    renderer.setSize(w,h,false);
    scene.userData.softnFast=true;
    scene.userData.softnBloom=.3;
    scene.userData.softnOcclusion=.5;
    const small=await draw({});
    const combined=changed(small,await draw({...reflections,...mist,...defocus}));
    const error=await device.popErrorScope();
    return {floor,notFloor,blurred,sharp,mist:changed(base,unlit),lit:changed(unlit,lit),
      red:attenuated.red,orthoFloor,reset,combined,error:error?.message};
  } finally {
    post.dispose();
    buffer.destroy();
    renderer.dispose();
    context.unconfigure();
    device.destroy();
  }
}
