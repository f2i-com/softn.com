import { it, expect } from 'vitest';
import { createProject, archiveScene, validEnvironment, type GameEnvironment } from '@softn/game';
import { readPanorama } from '../src/hdr';

function image(w:number,h:number,data:number[]){
  const header=new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y '+h+' +X '+w+'\n');
  return new Uint8Array([...header,...data]).buffer;
}
it('preserves linear highlights, row orientation and moves HDR out of the guest JSON',()=>{
  const rgbe=readPanorama(image(2,1,[128,42,0,133,0,245,12,128]));
  const bytes=atob(rgbe);
  expect([...bytes.slice(0,4)].map(c=>c.charCodeAt(0))).toEqual([128,42,0,133]);
  expect(bytes.charCodeAt(512*256*4-3)).toEqual(245);
  const environment:GameEnvironment={preset:'custom',intensity:1,rotation:0,background:true,rgbe};
  expect(validEnvironment(environment)).toBe(true);
  const {assets,scene}=archiveScene({...createProject(),environment});
  expect(assets['environment.rgbe']).toBe(rgbe);
  expect(scene.environment?.rgbe).toBe('');
  expect(environment.rgbe).toBe(rgbe);
});
it('decodes run and literal components and rejects malformed or oversized images',()=>{
  const row=[2,2,0,8,136,128,8,1,2,3,4,5,6,7,8,136,10,136,130];
  const pixels=atob(readPanorama(image(8,4,Array(4).fill(row).flat())));
  expect(pixels.charCodeAt(1)).toBe(1);
  expect(pixels.charCodeAt(511*4+1)).toBe(8);
  expect(()=>readPanorama(image(8,4,row))).toThrow();
  expect(()=>readPanorama(image(16384,8192,[]))).toThrow();
  expect(()=>readPanorama(image(8,4,[2,2,0,8,155,23]))).toThrow();
});
