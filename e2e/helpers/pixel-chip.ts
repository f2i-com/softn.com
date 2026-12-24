/** Make WebGL 2 fail as it does on a Pixel 10a (Mali-G715, Android 17, Chrome 160): `generateMipmap`
 * on a texture from `texStorage2D` loses the context. It names itself as that phone's chip does. */
export function pixelChip() {
  const proto=WebGL2RenderingContext.prototype, reserved=new WeakSet<WebGLTexture>();
  const store=proto.texStorage2D, generate=proto.generateMipmap, ask=proto.getParameter;
  const bound=(gl:WebGL2RenderingContext,target:number)=>
    ask.call(gl,target===gl.TEXTURE_CUBE_MAP ? gl.TEXTURE_BINDING_CUBE_MAP : gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  proto.texStorage2D=function(target,...rest) {
    store.call(this,target,...rest);
    const texture=bound(this,target);
    if(texture)reserved.add(texture);
  };
  proto.generateMipmap=function(target) {
    const texture=bound(this,target);
    if(texture && reserved.has(texture))this.getExtension('WEBGL_lose_context')?.loseContext();
    else generate.call(this,target);
  };
  proto.getParameter=function(name) {
    return name===0x9246 ? 'ANGLE (ARM, Mali-G715, OpenGL ES 3.2)' : ask.call(this,name);
  };
}
