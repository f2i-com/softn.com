import {describe,it,expect,vi} from 'vitest';
import { decodeStudioTextures,textureAssetPath } from '../src/studio-textures';

describe('Studio texture decoding in the renderer worker',()=>{
  it('yields between batches, preserving RGBA order across chunk boundaries and binary archives',async()=>{
    const pixels=Buffer.alloc(512*512*4);
    for(let i=0;i<pixels.length;i++)pixels[i]=(i*13+7)&255;
    const files:Record<string,string|Uint8Array>={
      [textureAssetPath(0)]:pixels.toString('base64'),
      [textureAssetPath(1)]:new TextEncoder().encode('qrvM/w=='),
    };
    const pause=vi.fn(async()=>{});
    const maps=await decodeStudioTextures(path=>files[path],()=>false,pause);
    expect(pause.mock.calls.length).toBeGreaterThan(1);
    expect(maps).toHaveLength(2);
    expect(Buffer.from(maps[0]).equals(pixels)).toBe(true);
    expect(Array.from(maps[1])).toEqual([170,187,204,255]);
  });

  it('drops partial output when the game closes and does no work for an inline project',async()=>{
    const pause=vi.fn(async()=>{});
    expect(await decodeStudioTextures(()=>undefined,()=>false,pause)).toEqual([]);
    expect(pause).not.toHaveBeenCalled();
    const payload=Buffer.alloc(512*512*4).toString('base64');
    expect(await decodeStudioTextures(()=>payload,()=>pause.mock.calls.length>1,pause)).toEqual([]);
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it('rejects invalid lengths, invalid base64 and oversized maps before upload',async()=>{
    for(const bad of ['','AA==','ABCDEFG!','A AAAAA=','AA==AAAA','A'.repeat(1398108)]){
      await expect(decodeStudioTextures(()=>bad,()=>false,async()=>{})).rejects.toThrow(/Studio texture/);
    }
  });
});
