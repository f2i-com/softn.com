import { safeMipmaps } from '../../packages/@softn/container/src/mipmaps';
import { pixelChip } from './pixel-chip';

const W=64,H=32,levels=7;
type Kind='colour'|'srgb'|'half'|'cube'|'array';

/** Every level of a picture, made by the driver and made by hand. */
export function mipmapPixels() {
  const context=()=>{
    const gl=new OffscreenCanvas(8,8).getContext('webgl2')!;
    gl.getExtension('EXT_color_buffer_float');
    return gl;
  };
  const size=(whole:number,level:number)=>Math.max(1,whole>>level);
  const make=(gl:WebGL2RenderingContext,kind:Kind)=>{
    const target=kind==='cube' ? gl.TEXTURE_CUBE_MAP : kind==='array' ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
    const height=kind==='cube' ? W : H, images=kind==='cube' ? 6 : kind==='array' ? 3 : 1;
    const format=kind==='srgb' ? gl.SRGB8_ALPHA8 : kind==='half' ? gl.RGBA16F : gl.RGBA8;
    const texture=gl.createTexture()!;
    gl.bindTexture(target,texture);
    if(kind==='array')gl.texStorage3D(target,levels,format,W,height,images);
    else gl.texStorage2D(target,levels,format,W,height);
    for(let image=0;image<images;image++) {
      const data=new Uint8Array(W*height*4).map((_,i)=>i%4===3 ? 255 : (i*37+(i>>5)*91+image*50)%256);
      if(kind==='array')gl.texSubImage3D(target,0,0,0,image,W,height,1,gl.RGBA,gl.UNSIGNED_BYTE,data);
      else if(kind==='half')gl.texSubImage2D(target,0,0,0,W,height,gl.RGBA,gl.FLOAT,Float32Array.from(data,v=>v/64));
      else gl.texSubImage2D(kind==='cube' ? gl.TEXTURE_CUBE_MAP_POSITIVE_X+image : target,0,0,0,W,height,gl.RGBA,gl.UNSIGNED_BYTE,data);
    }
    gl.generateMipmap(target);
    const frame=gl.createFramebuffer(), out:number[][]=[];
    gl.bindFramebuffer(gl.FRAMEBUFFER,frame);
    for(let image=0;image<images;image++)for(let level=1;level<levels;level++) {
      if(kind==='array')gl.framebufferTextureLayer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,texture,level,image);
      else gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,kind==='cube' ? gl.TEXTURE_CUBE_MAP_POSITIVE_X+image : target,texture,level);
      const w=size(W,level), h=size(height,level), pixels=kind==='half' ? new Float32Array(w*h*4) : new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,kind==='half' ? gl.FLOAT : gl.UNSIGNED_BYTE,pixels);
      out.push(Array.from(pixels,v=>kind==='half' ? v*64 : v));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    return out;
  };
  const driver=context(), hand=context();
  safeMipmaps(hand,true);
  const apart:Record<string,number>={}, spread:Record<string,number>={};
  for(const kind of ['colour','srgb','half','cube','array'] as const) {
    const a=make(driver,kind), b=make(hand,kind);
    apart[kind]=Math.max(...a.flatMap((level,i)=>level.map((v,j)=>Math.abs(v-b[i][j]))));
    spread[kind]=Math.max(...a[0])-Math.min(...a[0]);
  }

  // What the caller had bound and cut stays so.
  const texture=hand.createTexture(), read=hand.createFramebuffer(), draw=hand.createFramebuffer();
  hand.bindFramebuffer(hand.READ_FRAMEBUFFER,read);
  hand.bindFramebuffer(hand.DRAW_FRAMEBUFFER,draw);
  hand.enable(hand.SCISSOR_TEST);
  hand.scissor(0,0,1,1);
  hand.bindTexture(hand.TEXTURE_2D,texture);
  hand.texStorage2D(hand.TEXTURE_2D,levels,hand.RGBA8,W,H);
  hand.texSubImage2D(hand.TEXTURE_2D,0,0,0,W,H,hand.RGBA,hand.UNSIGNED_BYTE,new Uint8Array(W*H*4).fill(200));
  hand.generateMipmap(hand.TEXTURE_2D);
  const kept=hand.getParameter(hand.READ_FRAMEBUFFER_BINDING)===read && hand.getParameter(hand.DRAW_FRAMEBUFFER_BINDING)===draw &&
    hand.isEnabled(hand.SCISSOR_TEST) && hand.getParameter(hand.TEXTURE_BINDING_2D)===texture;
  const pixel=new Uint8Array(4);
  hand.framebufferTexture2D(hand.READ_FRAMEBUFFER,hand.COLOR_ATTACHMENT0,hand.TEXTURE_2D,texture,1);
  hand.readPixels(W/2-1,H/2-1,1,1,hand.RGBA,hand.UNSIGNED_BYTE,pixel);

  // A block of pictures cannot be halved so. It is shown at its full size.
  const block=hand.createTexture();
  hand.bindTexture(hand.TEXTURE_3D,block);
  hand.texStorage3D(hand.TEXTURE_3D,3,hand.RGBA8,4,4,4);
  hand.generateMipmap(hand.TEXTURE_3D);
  const top=hand.getTexParameter(hand.TEXTURE_3D,hand.TEXTURE_MAX_LEVEL);
  const errors=[driver.getError(),hand.getError()];

  // The phone itself: without the guard its context goes, with it the picture is made.
  pixelChip();
  const phone=(guard:boolean)=>{
    const gl=context();
    if(guard)safeMipmaps(gl);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texStorage2D(gl.TEXTURE_2D,levels,gl.RGBA8,W,H);
    gl.generateMipmap(gl.TEXTURE_2D);
    return new Promise<boolean>(done=>setTimeout(()=>done(gl.isContextLost()),50));
  };
  return Promise.all([phone(false),phone(true)]).then(([bare,guarded])=>({apart,spread,kept,corner:pixel[0],top,errors,bare,guarded}));
}
