import { prepareStudioGPU } from '../../packages/@softn/container/src/studio-webgpu';
import { measureReflections } from './reflection-probe';

// Sample the same authored markers as the WebGL test from the image that
// goes to the compositor. The two framebuffer APIs have opposite Y axes.
export async function reflectionPixels(url:string) {
  const gpu=await prepareStudioGPU(url,false);
  const output=new OffscreenCanvas(512,384).getContext('2d',{willReadFrequently:true})!;
  gpu.renderer.setSize(512,384,false);
  try {
    const samples=measureReflections((scene,camera)=>{
      const fallback=gpu.render(scene,camera,()=>true);
      if(fallback)throw new Error(fallback);
      const bitmap=gpu.canvas.transferToImageBitmap();
      output.drawImage(bitmap,0,0);
      bitmap.close();
    },(x,y)=>Array.from(output.getImageData(x,383-y,1,1).data),()=>Number(!gpu.healthy));
    return samples;
  } finally {gpu.dispose();}
}
