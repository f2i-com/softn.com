// Studio keeps small samplers inline. The total encoded project budget
// limits the number of separate 16 KiB or larger maps to 1536.
export const maxTextureAssets=1536;
export const textureAssetPath=(id:number)=>'textures/'+id+'.rgba';
export const packedTextureMarker='// softn-packed-textures-v1\n';

const maxEncodedBytes=24*1024*1024;
const maxPixels=512*512;
const quantum=64*1024;

function yieldToWorker() {
  const scheduler=(globalThis as {scheduler?:{yield?():Promise<void>}}).scheduler;
  return scheduler?.yield?.() ?? new Promise<void>(done=>setTimeout(done,0));
}

/** Decode once per packed map, alongside renderer startup in the trusted
 * worker. Never move a complete base64 string or a pixel buffer through
 * ZIPP. Keep jobs serial and let input, cancellation and compilation run
 * between slices. A partially decoded table must never reach a frame. */
export async function decodeStudioTextures(
  read:(path:string)=>string|Uint8Array|undefined,
  stopped:()=>boolean,
  pause:()=>Promise<void>=yieldToWorker,
) {
  const maps:Uint8Array[]=[];
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const native=(Uint8Array as unknown as {fromBase64?(text:string):Uint8Array}).fromBase64;
  let remaining=maxEncodedBytes, budget=0;
  for(let id=0;id<maxTextureAssets;id++){
    if(stopped())return [];
    const source=read(textureAssetPath(id));
    if(source===undefined)break;
    if(source.length===0 || source.length%4 || source.length>Math.ceil(4*maxPixels/3)*4 ||
        (remaining-=source.length)<0)throw new Error('Invalid Studio texture size.');
    const encoded=typeof source==='string' ? source : decoder.decode(source);
    const padding=encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
    const length=encoded.length/4*3-padding;
    if(length<=0 || length%4 || length>maxPixels*4 || encoded.length!==source.length)
      throw new Error('Invalid Studio texture length.');
    const bytes=new Uint8Array(length);
    for(let start=0;start<encoded.length;start+=quantum){
      if(budget<=0){
        await pause();
        if(stopped())return [];
        budget=4*quantum;
      }
      const chunk=encoded.slice(start,start+quantum);
      const end=start+chunk.length===encoded.length ? chunk.length-padding : chunk.length;
      if(/[^A-Za-z0-9+/]/.test(chunk.slice(0,end)))throw new Error('Invalid Studio texture data.');
      const offset=start/4*3;
      if(native)bytes.set(native(chunk),offset);
      else {
        const raw=atob(chunk);
        for(let i=0;i<raw.length;i++)bytes[offset+i]=raw.charCodeAt(i);
      }
      budget-=chunk.length;
    }
    maps.push(bytes);
  }
  return maps;
}
