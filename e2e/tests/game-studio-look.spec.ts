import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

type Probe=typeof import('../helpers/look-probe');
type Result=NonNullable<Awaited<ReturnType<Probe['lookPixels']>>>;
const force=process.env.SOFTN_TEST_WEBGPU==='1';
if(force)test.use({channel:'chromium',launchOptions:{
  args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-webgpu-adapter=swiftshader'],
}});

/** Run the game's own scene and passes from their source. WebGPU needs a secure page. */
async function probe(page:Page,webgpu:boolean):Promise<Result|null> {
  await page.route('**/look-probe',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}));
  await page.goto('http://localhost/look-probe');
  const script=await build({
    entryPoints:[fileURLToPath(new URL('../helpers/look-probe.ts',import.meta.url))],
    bundle:true,write:false,platform:'browser',format:'iife',globalName:'look',logLevel:'error',
    define:{LOOK_WEBGPU:String(webgpu),__SOFTN_GAME_GUEST__:String(webgpu)},
    // Nodes know lights and textures by constructor, so there can only be one Three.
    plugins:[{name:'one-three',setup(b){
      if(webgpu)b.onResolve({filter:/^three$/},args=>b.resolve('three/webgpu',{resolveDir:args.resolveDir,kind:args.kind}));
    }}],
  });
  await page.addScriptTag({content:script.outputFiles[0].text});
  return page.evaluate(()=>(window as unknown as {look:Probe}).look.lookPixels());
}

let webgl:Result|undefined;
for(const webgpu of [false,true])test('sunlight, edges and sky on '+(webgpu?'WebGPU':'WebGL 2'),async({page})=>{
  test.setTimeout(180000);
  if(!webgpu)test.skip(!await page.evaluate(()=>!!document.createElement('canvas').getContext('webgl2')),'Requires WebGL 2.');
  const result=await probe(page,webgpu);
  test.skip(!result && !force,'Requires WebGPU. Set SOFTN_TEST_WEBGPU=1 to use a software adapter.');
  const {shadow,edges,sun,step,mirror,clouds,pictures,error}=result!;
  expect(error).toBeUndefined();

  // Without the setting the ground 25 units out stays bright.
  expect(shadow.near).toBeLessThan(.85);
  expect(shadow.far).toBeLessThan(.85);
  expect(shadow.fixed).toBeGreaterThan(.93);
  // Flat grass in performance quality measured 1.88 before the offset followed the map.
  expect(shadow.rough).toBeLessThan(.15);
  expect(shadow.roughFar).toBeLessThan(.15);

  expect(edges.off).toBeLessThan(30);
  expect(edges.fast).toBeGreaterThan(300);
  expect(edges.fine).toBeGreaterThan(300);
  expect(edges.small).toBeGreaterThan(150);
  // Performance quality and a refused reservation filter the picture instead.
  expect(edges.quick).toBe(edges.fast);
  if(webgpu) {
    expect(edges.short).toBe(edges.fast);
    expect(edges.bytes).toBe(56);
  }
  for(const change of [...edges.flat,...edges.effects])expect(change).toBeLessThan(1);

  expect(sun.top).toBeGreaterThan(250);
  expect(sun.off).toBeLessThan(2.5);
  expect(sun.pixels).toBeGreaterThan(20);
  expect(step).toBeLessThanOrEqual(4);
  expect(mirror.off).toBeLessThan(8);
  expect(mirror.pixels).toBeGreaterThan(10);
  expect(clouds.seen).toBeGreaterThan(5);
  expect(clouds.moved).toBeGreaterThan(3);
  expect(clouds.fast).toBeLessThan(1);

  // Two languages, one sky.
  if(!webgpu)webgl=result!;
  else if(webgl)for(const name of ['clear','clouds'] as const)
    pictures[name].forEach((cell,i)=>expect(Math.abs(cell-webgl!.pictures[name][i]),name+' '+i).toBeLessThanOrEqual(3));
});
