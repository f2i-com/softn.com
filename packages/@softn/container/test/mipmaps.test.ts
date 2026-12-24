import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeMipmaps } from '../src/mipmaps';

/** A context that notes its calls. `chip` is what the browser says it is. */
function context(chip: string | null, drawable = true) {
  const calls: string[] = [];
  let bound: object | null = null;
  const note = (name: string) => (...args: unknown[]) => { calls.push(`${name}(${args.filter(a => typeof a === 'number').join(',')})`); };
  const generateMipmap = vi.fn();
  const gl = {
    TEXTURE_2D: 1, TEXTURE_CUBE_MAP: 2, TEXTURE_2D_ARRAY: 3, TEXTURE_3D: 4, TEXTURE_BINDING_2D: 11, TEXTURE_BINDING_CUBE_MAP: 12,
    TEXTURE_BINDING_2D_ARRAY: 13, TEXTURE_BINDING_3D: 14, TEXTURE_BASE_LEVEL: 15, TEXTURE_MAX_LEVEL: 16, TEXTURE_CUBE_MAP_POSITIVE_X: 20,
    READ_FRAMEBUFFER: 30, DRAW_FRAMEBUFFER: 31, READ_FRAMEBUFFER_BINDING: 32, DRAW_FRAMEBUFFER_BINDING: 33, COLOR_ATTACHMENT0: 34,
    FRAMEBUFFER_COMPLETE: 35, COLOR_BUFFER_BIT: 36, LINEAR: 37, SCISSOR_TEST: 38,
    getExtension: () => chip === null ? null : { UNMASKED_RENDERER_WEBGL: 99 },
    getParameter: (name: number) => name === 99 ? chip : name >= 11 && name <= 14 ? bound : null,
    getTexParameter: () => 0, isEnabled: () => false, checkFramebufferStatus: () => drawable ? 35 : 0,
    createFramebuffer: () => ({}), deleteFramebuffer: note('deleteFramebuffer'), bindFramebuffer: note('bindFramebuffer'),
    framebufferTexture2D: note('attach'), framebufferTextureLayer: note('attachLayer'), blitFramebuffer: note('blit'),
    texStorage2D: note('store2D'), texStorage3D: note('store3D'), texParameteri: note('texParameteri'), generateMipmap,
    enable: note('enable'), disable: note('disable'),
  };
  return { gl, calls, generateMipmap, bind: (texture: object) => { bound = texture; },
    guard: (always?: boolean) => safeMipmaps(gl as unknown as WebGL2RenderingContext, always),
    blits: () => calls.filter(call => call.startsWith('blit')).length };
}
const phone = 'ANGLE (ARM, Mali-G715, OpenGL ES 3.2)';

describe('mipmaps on a driver that loses its context over them', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('copies each level of a texture whose memory was set aside, and asks the driver for no more than others', () => {
    const { gl, bind, guard, blits, generateMipmap, calls } = context(phone);
    guard();
    guard();
    bind({});
    gl.texStorage2D(gl.TEXTURE_2D, 4, 0, 8, 2);
    gl.generateMipmap(gl.TEXTURE_2D);
    expect(generateMipmap).not.toHaveBeenCalled();
    expect(calls.filter(call => call.startsWith('blit'))).toEqual(['blit(0,0,8,2,0,0,4,1,36,37)', 'blit(0,0,4,1,0,0,2,1,36,37)', 'blit(0,0,2,1,0,0,1,1,36,37)']);
    // Memory from texImage2D is safe with the driver.
    bind({});
    gl.generateMipmap(gl.TEXTURE_2D);
    expect(generateMipmap).toHaveBeenCalledOnce();
    expect(blits()).toBe(3);
  });

  it('covers the six sides of a cube and the layers of an array', () => {
    const { gl, bind, guard, blits } = context(phone);
    guard();
    bind({});
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 3, 0, 4, 4);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    expect(blits()).toBe(12);
    bind({});
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 2, 0, 4, 4, 5);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    expect(blits()).toBe(17);
  });

  it('shows the full size alone where no level can be drawn', () => {
    const { gl, bind, guard, blits, calls, generateMipmap } = context(phone, false);
    guard();
    bind({});
    gl.texStorage2D(gl.TEXTURE_2D, 3, 0, 4, 4);
    gl.generateMipmap(gl.TEXTURE_2D);
    bind({});
    gl.texStorage3D(gl.TEXTURE_3D, 3, 0, 4, 4, 4);
    gl.generateMipmap(gl.TEXTURE_3D);
    expect(blits()).toBe(0);
    expect(calls.filter(call => call.startsWith('texParameteri'))).toEqual(['texParameteri(1,16,0)', 'texParameteri(4,16,0)']);
    expect(generateMipmap).not.toHaveBeenCalled();
  });

  it('leaves every other chip to its driver', () => {
    for (const chip of ['ANGLE (NVIDIA, Vulkan 1.4)', 'Adreno (TM) 750', 'Apple GPU']) {
      const { gl, generateMipmap, guard } = context(chip);
      guard();
      expect(gl.generateMipmap, chip).toBe(generateMipmap);
    }
    expect(() => safeMipmaps(null)).not.toThrow();
    expect(() => safeMipmaps({} as WebGLRenderingContext)).not.toThrow();
  });

  it('goes by the system where the browser does not name the chip', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 10; K)' });
    const android = context(null);
    android.guard();
    expect(android.gl.generateMipmap).not.toBe(android.generateMipmap);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0)' });
    const desktop = context(null);
    desktop.guard();
    expect(desktop.gl.generateMipmap).toBe(desktop.generateMipmap);
  });
});
