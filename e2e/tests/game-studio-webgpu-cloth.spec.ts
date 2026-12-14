import {fileURLToPath} from 'node:url';
import {expect,test} from '@playwright/test';
import {build} from 'esbuild';

const force=process.env.SOFTN_TEST_WEBGPU==='1';
if(force)test.use({channel:'chromium',launchOptions:{
  args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-webgpu-adapter=swiftshader'],
}});

test('GPU cloth writes wind, pins, collisions and restart into resident Three vertex buffers',async({page})=>{
  test.setTimeout(90000);
  await page.route('http://localhost:8765/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body>'}));
  await page.goto('http://localhost:8765/');
  const available=await page.evaluate(async()=>Boolean(await (navigator as Navigator & {
    gpu?:{requestAdapter():Promise<unknown>};
  }).gpu?.requestAdapter()));
  if(force)expect(available).toBe(true);
  test.skip(!available,'Requires WebGPU.');
  const script=await build({bundle:true,write:false,platform:'browser',format:'iife',globalName:'clothProbe',
    stdin:{resolveDir:fileURLToPath(new URL('../../',import.meta.url)),contents:`
      import * as gpu from 'three/webgpu';
      import {WebGPUPhysics} from './packages/@softn/container/src/webgpu-physics';
      import {clothPacket} from './packages/@softn/container/src/webgpu-physics-data';
      import {Game,createProject,createCloth,makeNode} from './packages/@softn/game/src/index';
      export async function run(){
        const device=await(await navigator.gpu.requestAdapter()).requestDevice();
        const problems=[];
        device.addEventListener('uncapturederror',e=>problems.push(e.error.message));
        const canvas=new OffscreenCanvas(320,240);
        const renderer=new gpu.WebGPURenderer({canvas,context:canvas.getContext('webgpu'),device,trackTimestamp:false});
        await renderer.init();
        renderer.onDeviceLost=()=>{};
        const physics=new WebGPUPhysics(gpu,renderer,device);
        const cloth=createCloth('flag',8,5,3,2);
        cloth.position=[0,1.01,0];
        cloth.softBody.gpu=true;
        const ball=makeNode('sphere','post',{position:[-.2142857,.01,.2],scale:[.7,.7,.7],
          body:{type:'static',shape:'sphere'}});
        const game=new Game({...createProject(),nodes:[cloth,ball],physics:{floor:0}});
        game.physics.setGPUCloth(true);
        const o=game.objects.get('flag'),source=o.geometry,scene=game.scene;
        for(const light of [...scene.children])if(light.isLight)scene.remove(light);
        scene.add(new gpu.AmbientLight());
        let reserved=0,prior;
        const draw=async()=>{
          const {topology,frame}=o.userData.softnCloth;
          prior=clothPacket(topology===prior?.topology?null:topology,frame,prior);
          if(!prior)throw Error('Unexpected packet');
          const error=physics.begin(scene,(_,bytes)=>{reserved=bytes;return true;});
          if(error)throw Error(error);
          renderer.render(scene,game.camera);
          // Read back only in this test. Production never maps the vertex buffers.
          const buf=renderer.backend.get(o.geometry.getAttribute('position')).buffer;
          const dest=device.createBuffer({size:buf.size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
          const encoder=device.createCommandEncoder();
          encoder.copyBufferToBuffer(buf,0,dest,0,buf.size);
          device.queue.submit([encoder.finish()]);
          physics.end();
          if(source!==o.geometry || !reserved)throw Error('Invalid draw lifecycle');
          await dest.mapAsync(GPUMapMode.READ);
          const values=Array.from(new Float32Array(dest.getMappedRange()));
          dest.unmap();dest.destroy();
          const vertex=(i,k)=>values[topology.slots.indexOf(i)*3+k];
          return {buf,values,pin:vertex(0,1),bend:vertex(39,2),contact:vertex(35,2),floor:vertex(39,1)};
        };
        const start=await draw();
        game.physics.step(1/120);
        const impact=await draw();
        for(let i=0;i<3;i++){game.physics.step(.1);await draw();}
        const end=await draw();
        game.restart();
        const reset=await draw();
        physics.dispose();game.dispose();renderer.dispose();device.destroy();
        return {problems,reserved,reused:reset.buf===start.buf,pin:end.pin,bend:end.bend,contact:impact.contact,floor:impact.floor,
          replay:reset.values.every((x,i)=>x===start.values[i])};
      }
    `}});
  await page.addScriptTag({content:script.outputFiles[0].text});
  const result=await page.evaluate(()=>(window as unknown as {clothProbe:{run():Promise<{
    problems:string[];reserved:number;pin:number;bend:number;contact:number;floor:number;replay:boolean;reused:boolean;
  }>}}).clothProbe.run());
  expect(result.problems).toEqual([]);
  expect(result.reserved).toBe(0);
  expect(result.pin).toBeCloseTo(1,5);
  expect(Math.abs(result.bend)).toBeGreaterThan(.01);
  expect(result.contact).toBeLessThan(-.1);
  expect(result.floor).toBeGreaterThanOrEqual(-.976);
  expect(result.replay).toBe(true);
  expect(result.reused).toBe(true);
});
