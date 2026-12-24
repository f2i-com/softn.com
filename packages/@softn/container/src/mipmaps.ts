type GL = WebGL2RenderingContext;

/** What `texStorage2D` or `texStorage3D` set aside for a texture. */
interface Storage { levels:number; width:number; height:number; layers:number }

const guarded = new WeakSet<object>();

/** ARM's Mali and Immortalis chips. A browser that does not name the chip is judged by its system. */
function mali(gl:GL) {
  let chip='';
  try {
    const info=gl.getExtension('WEBGL_debug_renderer_info');
    chip=String((info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || '');
  } catch { /* Not named. */ }
  return chip ? /mali|immortalis/i.test(chip) : typeof navigator!=='undefined' && /android/i.test(navigator.userAgent ?? '');
}

/**
 * Make `generateMipmap` safe on a WebGL 2 context whose driver loses it there.
 *
 * On a Pixel 10a (Mali-G715, Android 17, Chrome 160) the call takes the whole context down when the texture's memory
 * came from `texStorage2D`, whatever its size, format or contents. Three makes every texture so. The context came back,
 * drew, and was lost again: the screen flashed and no game appeared. A texture made with `texImage2D` is not affected.
 *
 * On those chips each level is copied here from the one before at half the size, which gives the same picture. Three
 * calls through the context object, so putting the two methods on that object reaches it, and no other page's context.
 */
export function safeMipmaps(context:WebGLRenderingContext | WebGL2RenderingContext | null | undefined, always=false) {
  const gl=context as GL | null | undefined;
  if(!gl || typeof gl.texStorage2D!=='function' || typeof gl.blitFramebuffer!=='function' || guarded.has(gl))return;
  if(!always && !mali(gl))return;
  guarded.add(gl);
  const stored=new WeakMap<WebGLTexture,Storage>();
  const bound=(target:number)=>gl.getParameter(target===gl.TEXTURE_CUBE_MAP ? gl.TEXTURE_BINDING_CUBE_MAP :
    target===gl.TEXTURE_2D_ARRAY ? gl.TEXTURE_BINDING_2D_ARRAY :
    target===gl.TEXTURE_3D ? gl.TEXTURE_BINDING_3D : gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  const store2D=gl.texStorage2D, store3D=gl.texStorage3D, generate=gl.generateMipmap;
  gl.texStorage2D=function(target,levels,format,width,height) {
    store2D.call(gl,target,levels,format,width,height);
    const texture=bound(target);
    if(texture)stored.set(texture,{levels,width,height,layers:1});
  };
  gl.texStorage3D=function(target,levels,format,width,height,depth) {
    store3D.call(gl,target,levels,format,width,height,depth);
    const texture=bound(target);
    if(texture)stored.set(texture,{levels,width,height,layers:depth});
  };
  gl.generateMipmap=function(target) {
    const texture=bound(target), storage=texture && stored.get(texture);
    if(!texture || !storage)generate.call(gl,target);
    else if(storage.levels>1 && !halve(gl,target,texture,storage))
      // Three dimensions, or a format that cannot be drawn into. The full size alone is better than no picture at all.
      gl.texParameteri(target,gl.TEXTURE_MAX_LEVEL,Number(gl.getTexParameter(target,gl.TEXTURE_BASE_LEVEL)) || 0);
  };
}

/** Fill every level from the one before. Says whether it could. */
function halve(gl:GL,target:number,texture:WebGLTexture,{levels,width,height,layers}:Storage) {
  if(target===gl.TEXTURE_3D)return false;
  const first=Number(gl.getTexParameter(target,gl.TEXTURE_BASE_LEVEL)) || 0;
  const images=target===gl.TEXTURE_CUBE_MAP ? 6 : layers;
  const attach=(side:number,level:number,image:number)=>target===gl.TEXTURE_2D_ARRAY ?
    gl.framebufferTextureLayer(side,gl.COLOR_ATTACHMENT0,texture,level,image) :
    gl.framebufferTexture2D(side,gl.COLOR_ATTACHMENT0,target===gl.TEXTURE_CUBE_MAP ? gl.TEXTURE_CUBE_MAP_POSITIVE_X+image : target,texture,level);
  const size=(whole:number,level:number)=>Math.max(1,whole>>level);
  // Three remembers what it bound, so everything is put back as it was. A scissor would cut the copies.
  const reading=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), drawing=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const cut=gl.isEnabled(gl.SCISSOR_TEST), from=gl.createFramebuffer(), to=gl.createFramebuffer();
  if(cut)gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER,from);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,to);
  let whole=true;
  for(let image=0;image<images && whole;image++) {
    for(let level=first+1;level<levels;level++) {
      attach(gl.READ_FRAMEBUFFER,level-1,image);
      attach(gl.DRAW_FRAMEBUFFER,level,image);
      if(!image && level===first+1 && gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) {
        whole=false;
        break;
      }
      gl.blitFramebuffer(0,0,size(width,level-1),size(height,level-1),0,0,size(width,level),size(height,level),
        gl.COLOR_BUFFER_BIT,gl.LINEAR);
    }
  }
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER,reading);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,drawing);
  gl.deleteFramebuffer(from);
  gl.deleteFramebuffer(to);
  if(cut)gl.enable(gl.SCISSOR_TEST);
  return whole;
}
