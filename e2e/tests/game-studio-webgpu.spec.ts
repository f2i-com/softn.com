import { expect,test,type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { butterflySource } from '../../apps/softn-game/src/butterfly';
import { createProject,makeNode } from '../../packages/@softn/game/src/project';
import { centreOf,keepShadowRoots,textIn } from '../helpers/container';
import { needs3D } from '../helpers/graphics';

// Use full Chromium on software CI. The default headless shell may expose the
// GPU entry point without an adapter. That run checks the WebGL path as well.
const force=process.env.SOFTN_TEST_WEBGPU==='1';
if(force)test.use({channel:'chromium',launchOptions:{
  args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-webgpu-adapter=swiftshader'],
}});

const click=(page:Page,name:string)=>page.getByRole('button',{name,exact:true}).click();
const stats=(page:Page)=>expect.poll(()=>textIn(page,'#frame-times'),{timeout:45000});

test.beforeEach(async({page})=>{
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await page.setViewportSize({width:980,height:660});
  await page.goto('/game/');
  await needs3D(page);
});

test('display the active backend and keep lighting after adaptive resolution and resize',async({page})=>{
  const warnings:string[]=[];
  page.on('console',line=>{if(/SoftN WebGPU|GPUValidationError|Error while parsing WGSL/.test(line.text()))warnings.push(line.text());});
  const adapter=await page.evaluate(async()=>Boolean(await (navigator as Navigator & {
    gpu?:{requestAdapter():Promise<unknown>};
  }).gpu?.requestAdapter()));
  if(force)expect(adapter).toBe(true);
  const name=adapter?'WebGPU':'WebGL 2';
  await click(page,'Play');
  await expect.poll(()=>textIn(page,'#message'),{timeout:45000}).toContain('WASD');
  await page.keyboard.press('F3');
  await stats(page).toContain(name);
  await stats(page).toMatch(/Cull [\d.]+ ms.+Draw list [\d.]+ ms.+Renderer [\d.]+ ms/);
  await stats(page).toMatch(/p95 [\d.]+ ms.+peak [\d.]+ ms.+\d+\/\d+ over 25 ms/);
  await stats(page).toMatch(/Busiest tick.+[\d.]+ ms.+[\d.]+ update.+[\d.]+ submit/);
  await expect(page.locator('.engine b')).toHaveText(name);
  await page.setViewportSize({width:900,height:598});
  await page.keyboard.down('d');
  try {await page.waitForTimeout(800);} finally {await page.keyboard.up('d');}
  await stats(page).toContain(name);
  const png=await page.screenshot({clip:{x:100,y:145,width:700,height:340}});
  const lit=await page.evaluate(async data=>{
    const img=new Image();
    img.src='data:image/png;base64,'+data;
    await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=img.width;canvas.height=img.height;
    const ctx=canvas.getContext('2d')!;
    ctx.drawImage(img,0,0);
    const pixels=ctx.getImageData(0,0,img.width,img.height).data;
    let count=0;
    for(let i=0;i<pixels.length;i+=4)if(pixels[i+1]>90 && pixels[i+1]>pixels[i+2]*1.4)count++;
    return count;
  },png.toString('base64'));
  expect(lit).toBeGreaterThan(2000);
  expect(warnings).toEqual([]);
});

test('keep a scripted camera across resize and resume without advancing paused time',async({page})=>{
  const project={...createProject('Camera on resume'),nodes:[makeNode('box','centre')],code:`
    let zeroFrames=0;
    export function start(game) {
      game.camera.position.set(3,2,6);
      game.camera.lookAt(0,0,0);
      game.camera.fov=51;
      game.camera.updateProjectionMatrix();
    }
    export function update(game,dt) {
      if(dt===0)zeroFrames++;
      const c=game.camera;
      document.getElementById('message').textContent=[c.position.x,c.fov,c.aspect.toFixed(2),zeroFrames].join(' ');
    }
  `};
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'camera.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  const message=()=>textIn(page,'#message');
  await expect.poll(message,{timeout:30000}).toMatch(/^3 51 [\d.]+ 1$/);
  const before=await message();
  await page.setViewportSize({width:840,height:790});
  await expect.poll(message).not.toEqual(before);
  await expect.poll(message).toMatch(/^3 51 [\d.]+ 1$/);
  await click(page,'Pause game');
  await expect(page.getByRole('button',{name:'Resume game',exact:true})).toBeVisible();
  await page.waitForTimeout(250);
  await click(page,'Resume game');
  await expect.poll(message).toMatch(/^3 51 [\d.]+ 2$/);
  await page.keyboard.press('r');
  await expect.poll(message).toMatch(/^3 51 [\d.]+ 3$/);
});

test('warm only previously used WebGPU effects across a full ZIPP player reload',async({page})=>{
  test.skip(!force,'Requires a WebGPU adapter.');
  const project={...createProject('Warm lights'),bloom:.7,nodes:[makeNode('box','lit')],code:`
    export function start(game){game.scene.userData.softnBloom=0;}
    export function update(game){
      if(game.keys.has('b'))game.scene.userData.softnBloom=.7;
    }
  `};
  await click(page,'Project menu');
  const openLights=async()=>{
    const chooser=page.waitForEvent('filechooser');
    await click(page,'Open project');
    await (await chooser).setFiles({name:'lights.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  };
  await openLights();
  const play=async()=>{
    await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
    await click(page,'Play');
    await expect(page.locator('.engine b')).toHaveText('WebGPU',{timeout:45000});
    await page.keyboard.press('F3');
    await stats(page).toContain('WebGPU');
  };
  await play();
  await page.keyboard.press('b');
  await stats(page).toContain('0 warm hits');
  const plans=()=>page.evaluate(async()=>{
    if(!(await indexedDB.databases()).some(d=>d.name==='softn-studio-shaders'))return [];
    return new Promise<Array<{key:string;used:number;variants:string[]}>>((resolve,reject)=>{
      const open=indexedDB.open('softn-studio-shaders');
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const db=open.result;
        const read=db.transaction('plans').objectStore('plans').getAll();
        read.onsuccess=()=>resolve(read.result);
        read.onerror=()=>reject(read.error);
        db.close();
      };
    });
  });
  await expect.poll(plans).toEqual([{key:expect.stringMatching(/^[0-9a-f]{64}$/),used:expect.any(Number),
    variants:['extract','reduce','present']}]);
  await click(page,'Stop');
  await page.reload();
  await play();
  // Keep the effect off until the prewarm completes. Normal rendering
  // never waits for it, and slow adapters can miss an immediate first draw.
  await stats(page).toContain('3 ready');
  await page.keyboard.press('b');
  await stats(page).toContain('3 warm hits');
  expect(await plans()).toHaveLength(1);
  await click(page,'Stop');
  const draft=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('softn.game.project.v1')!).previewId);
  const original=await draft();
  await click(page,'Project menu');
  await openLights();
  await expect.poll(draft).not.toBe(original);
  await play();
  await page.keyboard.press('b');
  await stats(page).toContain('0 warm hits');
  await expect.poll(plans).toHaveLength(2);
});

test('reuse a persistent glTF after restarting the ZIPP player',async({page})=>{
  // Isolate Flutter Meadow's textured butterfly. A loading placeholder or
  // an untextured mesh cannot produce cyan patches on both sides of the body.
  const project={...createProject('Butterfly wings'),camera:{position:[0,3,.05],target:[0,0,0],orthoHeight:1.5},
    nodes:[makeNode('gltf','butterfly',{model:{source:butterflySource(),bones:[],clips:[],size:[1.42,.16,.8]}})]};
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'wings.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  async function play() {
    await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
    await click(page,'Play');
    await expect(page.locator('.engine b')).toHaveText(force?'WebGPU':/WebGPU|WebGL 2/,{timeout:45000});
    const {x,y}=await centreOf(page,'#view');
    await expect.poll(async()=>{
      const clip={x:Math.floor(x)-140,y:Math.floor(y)-80,width:280,height:160};
      const png=await page.screenshot({clip,scale:'css'});
      return page.evaluate(async bytes=>{
        const image=new Image();
        image.src='data:image/png;base64,'+bytes;
        await image.decode();
        const ctx=new OffscreenCanvas(280,160).getContext('2d')!;
        ctx.drawImage(image,0,0);
        const pixels=ctx.getImageData(0,0,280,160).data;
        const counts=[0,0];
        for(let i=0;i<pixels.length;i+=4)if(pixels[i+2]>145 && pixels[i+1]>95 && pixels[i+2]>pixels[i]*1.6)
          counts[(i/4)%280<140?0:1]++;
        return Math.min(...counts);
      },png.toString('base64'));
    },{timeout:20000}).toBeGreaterThan(250);
  }
  // Rendering succeeds on cache misses too. Check the persisted GLB and
  // hit count independently after a reload discards the entire worker.
  const entries=()=>page.evaluate(async()=>{
    const name='softn-studio-models';
    if(!(await indexedDB.databases()).some(db=>db.name===name))return [];
    type Entry={key:string;data:Blob;hits:number};
    const rows=await new Promise<Entry[]>((resolve,reject)=>{
      const open=indexedDB.open(name);
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const db=open.result;
        const read=db.transaction('models').objectStore('models').getAll();
        read.onsuccess=()=>resolve(read.result);
        read.onerror=()=>reject(read.error);
        db.close();
      };
    });
    return Promise.all(rows.map(async({key,data,hits})=>({key,hits,magic:await data.slice(0,4).text()})));
  });
  // A game does not wait for the cache: a model that takes longer than 100 ms with it is loaded
  // without (studio-model-cache.ts), as on a machine that draws with its processor. It is then
  // played again.
  async function playUntil(hits:number) {
    for(let i=0;i<5;i++) {
      if(i) await click(page,'Stop');
      await play();
      if(await expect.poll(async()=>(await entries())[0]?.hits,{timeout:4000}).toBe(hits).then(()=>true,()=>false)) break;
    }
    expect(await entries()).toEqual([{key:expect.any(String),hits,magic:'glTF'}]);
  }
  await playUntil(0);
  const [{key}]=await entries();
  await click(page,'Stop');
  await page.reload();
  await playUntil(1);
  expect((await entries())[0].key).toBe(key);
});

test('keep a selected WebGL renderer without fetching the WebGPU vendor',async({page})=>{
  let requests=0;
  page.on('request',r=>{if(r.url().includes('three-webgpu.js'))requests++;});
  await click(page,'Scene settings');
  await page.getByLabel('Play renderer').selectOption('webgl2');
  await click(page,'Play');
  await expect.poll(()=>textIn(page,'#message'),{timeout:45000}).toContain('WASD');
  await page.keyboard.press('F3');
  await stats(page).toContain('WebGL 2');
  expect(requests).toBe(0);
});

test('keep a live lens on WebGPU and retain state on an unsupported GLSL effect',async({page})=>{
  test.skip(!force,'Requires a WebGPU adapter for the first frame.');
  const project={
    version:1,name:'Live lens',background:'#273745',sun:2.15,speed:3.5,radius:4.45,
    nodes:[{id:'floor',kind:'box',name:'Floor',role:'scenery',color:'#92bb54',position:[0,0,0],
      rotation:[0,0,0],scale:[4,1,4],roughness:.75,metalness:0}],
    code:`
      import * as THREE from 'three';
      export function start(game) {
        game.stats.gems=0;
        document.getElementById('message').textContent='Ready';
      }
      export function update(game) {
        if(game.keys.has('a') && game.stats.gems===0) {
          game.stats.gems=7;
          game.setLens({aperture:2});
          document.getElementById('message').textContent='Focusing';
        }
        if(game.keys.has('s') && game.stats.gems===7) {
          game.objects.get('floor').material=new THREE.ShaderMaterial({
            vertexShader:'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
            fragmentShader:'void main(){gl_FragColor=vec4(0.7,0.6,0.1,1.0);}'
          });
          game.stats.gems++;
        }
        if(game.keys.has('d'))document.getElementById('message').textContent=game.stats.gems+' gems';
      }
    `,
  };
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'lens.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  await expect.poll(()=>textIn(page,'#message'),{timeout:30000}).toContain('Ready');
  await page.keyboard.press('F3');
  await stats(page).toContain('WebGPU');
  await page.keyboard.press('a');
  await expect.poll(()=>textIn(page,'#message')).toContain('Focusing');
  await page.waitForTimeout(1200);
  await stats(page).toContain('WebGPU');
  await page.keyboard.press('s');
  await stats(page).toMatch(/WebGL 2.*material/);
  await expect(page.locator('.engine b')).toHaveText('WebGL 2');
  await page.keyboard.press('d');
  await expect.poll(()=>textIn(page,'#message')).toBe('8 gems');
});

test('WebGPU keeps the transforms and colours of coral moving between detail batches',async({page})=>{
  test.skip(!force,'Requires a WebGPU adapter.');
  await page.route('**/instance-probe.js',route=>route.fulfill({
    path:fileURLToPath(new URL('../../packages/@softn/container/dist/runtime/vendor/three-webgpu.js',import.meta.url)),
    contentType:'text/javascript',
  }));
  const rows=await page.evaluate(async url=>{
    const g=await import(url) as typeof import('three/webgpu');
    const canvas=new OffscreenCanvas(300,60);
    const renderer=new g.WebGPURenderer({canvas:canvas as unknown as HTMLCanvasElement});
    await renderer.init();
    const image=new OffscreenCanvas(300,60).getContext('2d',{willReadFrequently:true})!;
    image.globalCompositeOperation='copy';
    const scene=new g.Scene(),camera=new g.OrthographicCamera(0,5,1,0,.1,10);
    camera.position.z=3;
    const geo=new g.BoxGeometry(.8,.8,.8),mat=new g.MeshBasicMaterial();
    const coral=new g.InstancedMesh(geo,mat,4),rock=new g.InstancedMesh(geo,mat,4);
    scene.add(coral,rock);
    // Just one member per batch when the shader first compiles. The next
    // draw expands the near batch and reassigns its first slot as well.
    rock.count=1;
    rock.setMatrixAt(0,new g.Matrix4().makeTranslation(4.5,.5,0));
    rock.setColorAt(0,new g.Color('blue'));
    const draw=(colors:string[])=>{
      coral.count=colors.length;
      colors.forEach((color,i)=>{
        coral.setMatrixAt(i,new g.Matrix4().makeTranslation(i+.5,.5,0));
        coral.setColorAt(i,new g.Color(color));
      });
      coral.instanceMatrix.needsUpdate=true;
      coral.instanceColor!.needsUpdate=true;
      coral.computeBoundingSphere();
      renderer.render(scene,camera);
      const frame=canvas.transferToImageBitmap();
      image.drawImage(frame,0,0);
      frame.close();
      return [30,90,150,210,270].map(x=>{
        const [r,g,b]=image.getImageData(x,30,1,1).data;
        return (r>100?4:0)+(g>100?2:0)+(b>100?1:0);
      });
    };
    try {
      return [draw(['red']),draw(['lime','red','lime','red']),draw(['red']),draw(['lime','red'])];
    } finally {
      coral.dispose();rock.dispose();geo.dispose();mat.dispose();renderer.dispose();
    }
  },new URL('/instance-probe.js',page.url()).href);
  expect(rows).toEqual([[4,0,0,0,1],[2,4,2,4,1],[4,0,0,0,1],[2,4,0,0,1]]);
});

test('WebGPU draws prepared batches even if an async pipeline is late or rejected',async({page})=>{
  test.skip(!force,'Requires a WebGPU adapter.');
  await page.route('**/preparation-probe.js',route=>route.fulfill({
    path:fileURLToPath(new URL('../../packages/@softn/container/dist/runtime/vendor/three-webgpu.js',import.meta.url)),
    contentType:'text/javascript',
  }));
  const runs=await page.evaluate(async url=>{
    const g=await import(url) as typeof import('three/webgpu');
    const canvas=new OffscreenCanvas(64,64);
    const image=new OffscreenCanvas(64,64).getContext('2d',{willReadFrequently:true})!;
    const renderer=new g.WebGPURenderer({canvas:canvas as unknown as HTMLCanvasElement});
    await renderer.init();
    const scene=new g.Scene(),camera=new g.OrthographicCamera(-1,1,1,-1,.1,10);
    camera.position.z=3;
    const geo=new g.BoxGeometry(),mat=new g.MeshStandardMaterial();
    scene.add(new g.AmbientLight(0xffffff,3));
    const device=(renderer.backend as unknown as {device:GPUDevice}).device;
    const sync=device.createRenderPipeline.bind(device);
    const asyncPipeline=device.createRenderPipelineAsync.bind(device);
    const result=[];
    try {
      renderer.render(scene,camera);
      // Vertex streams share a pipeline across instance capacities. Verify
      // reuse, then force fresh pipelines for both fallback races.
      for(const [index,mode] of ['ready','cached','late','rejected'].entries()){
        const material=mode==='late' ? new g.MeshStandardMaterial({side:g.DoubleSide}) :
          mode==='rejected' ? new g.MeshStandardMaterial({flatShading:true}) : mat;
        const mesh=new g.InstancedMesh(geo,material,4<<index);
        mesh.visible=false;
        mesh.count=0;
        mesh.setColorAt(0,new g.Color('red'));
        scene.add(mesh);
        let requests=0,drawCompiles=0,release!:()=>void;
        const gate=new Promise<void>(done=>{release=done;});
        device.createRenderPipelineAsync=async desc=>{
          requests++;
          if(mode==='rejected')throw new Error('No asynchronous pipeline');
          if(mode==='late')await gate;
          return asyncPipeline(desc);
        };
        device.createRenderPipeline=desc=>{drawCompiles++;return sync(desc);};
        const staged=renderer as typeof renderer & {
          softnPrepareObject(obj:typeof mesh,sc:typeof scene,cam:typeof camera):Promise<void>
        };
        const prepared=staged.softnPrepareObject(mesh,scene,camera).then(()=>true,()=>false);
        if(mode!=='late')await prepared;
        mesh.visible=true;
        mesh.count=1;
        mesh.setColorAt(0,new g.Color('lime'));
        mesh.instanceColor!.needsUpdate=true;
        const draw=()=>{
          renderer.render(scene,camera);
          const frame=canvas.transferToImageBitmap();
          image.drawImage(frame,0,0);
          frame.close();
          const [r,green,b]=image.getImageData(32,32,1,1).data;
          return green>140 && r<10 && b<10;
        };
        const first=draw();
        release();
        result.push([requests,await prepared,first,draw(),drawCompiles]);
        scene.remove(mesh);
        mesh.dispose();
        if(material!==mat)material.dispose();
      }
      return result;
    } finally {
      device.createRenderPipeline=sync;
      device.createRenderPipelineAsync=asyncPipeline;
      geo.dispose();mat.dispose();renderer.dispose();
    }
  },new URL('/preparation-probe.js',page.url()).href);
  expect(runs).toEqual([[1,true,true,true,0],[0,true,true,true,0],[1,true,true,true,1],[1,false,true,true,1]]);
});

test('project offscreen objects into separate water levels and clip behind a WebGPU mirror',async({page})=>{
  test.skip(!force,'Requires a WebGPU adapter.');
  const script=await build({
    entryPoints:[fileURLToPath(new URL('../helpers/webgpu-reflection-probe.ts',import.meta.url))],
    bundle:true,write:false,platform:'browser',format:'iife',globalName:'wgProbe',
  });
  await page.route('**/reflection-probe.js',route=>route.fulfill({
    path:fileURLToPath(new URL('../../packages/@softn/container/dist/runtime/vendor/three-webgpu.js',import.meta.url)),
    contentType:'text/javascript',
  }));
  // Exercise the production script policy without an inline script exception.
  await page.route('**/reflection-test.js',route=>route.fulfill({
    body:script.outputFiles[0].text,contentType:'text/javascript',
  }));
  await page.addScriptTag({url:'/reflection-test.js'});
  const results=await page.evaluate(()=> (window as unknown as {
    wgProbe:typeof import('../helpers/webgpu-reflection-probe')
  }).wgProbe.reflectionPixels(location.origin+'/reflection-probe.js'));
  for(const result of results){
    expect(result.error).toBe(0);
    expect(result.left[0]).toBeGreaterThan(220);
    expect(result.left[1]).toBeLessThan(10);
    expect(result.right[1]).toBeGreaterThan(220);
    expect(result.right[0]).toBeLessThan(10);
    expect(result.disabled[1]).toBeLessThan(120);
    expect(result.mirror[0]).toBeGreaterThan(220);
    expect(result.mirror[1]).toBeLessThan(10);
    expect(result.fallback[0]).toBeLessThan(10);
  }
});

test('simulate the two Silk Sky banners on WebGPU while scoring on the CPU',async({page})=>{
  test.skip(!force,'Requires a WebGPU adapter.');
  await click(page,'Project menu');
  await click(page,'Load Silk Sky');
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText('Silk Sky');
  await click(page,'Scene settings');
  await page.locator('summary').filter({hasText:/^Physics$/}).click();
  const setup=page.getByLabel('Asynchronous physics setup');
  await expect(setup).toBeChecked();
  await setup.uncheck();
  await setup.check();
  await click(page,'Play');
  await expect.poll(()=>textIn(page,'#message'),{timeout:45000}).toContain('jade bell');
  await page.keyboard.press('F3');
  await stats(page).toMatch(/WebGPU[\s\S]*2 cloth meshes/);
  await stats(page).toMatch(/Physics setup [1-9]\d* slices?/);
  await page.keyboard.down('a');
  try {await expect.poll(()=>textIn(page,'#score'),{timeout:35000}).toContain('1 / 3');}
  finally {await page.keyboard.up('a');}
  await page.keyboard.press('r');
  await expect.poll(()=>textIn(page,'#score')).toContain('0 / 3');
  // The old meter still describes the previous run until the next sample.
  await page.keyboard.press('F3');
  await stats(page).toBe('');
  await page.keyboard.press('F3');
  await stats(page).toMatch(/WebGPU[\s\S]*2 cloth meshes/);
  await expect(page.locator('.engine b')).toHaveText('WebGPU');
});

test('WebGPU draws streamed terrain, custom materials and weather in a linked game',async({page})=>{
  test.skip(!force,'Run with SOFTN_TEST_WEBGPU=1 for a required WebGPU adapter.');
  await click(page,'Project menu');
  await click(page,'Load Wildlight Trail');
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText('Wildlight Trail');
  await click(page,'Play');
  await expect.poll(()=>textIn(page,'#message'),{timeout:45000}).toContain('Follow the lights');
  await page.keyboard.press('F3');
  await stats(page).toMatch(/WebGPU[\s\S]*particles[\s\S]*grass clumps/);
  await page.setViewportSize({width:780,height:520});
  await page.keyboard.down('w');
  try {await expect.poll(()=>textIn(page,'#score'),{timeout:35000}).toContain('1 light');}
  finally {await page.keyboard.up('w');}
  await stats(page).toContain('WebGPU');
});

test('ZIPP publishes a decoded district together and reuses the archive on return',async({page})=>{
  const vertices:[number,number,number][]=[],faces:number[][]=[];
  for(let y=0;y<=32;y++)for(let x=0;x<=32;x++) {
    const i=vertices.length;
    vertices.push([x/16-1,y/16-1,0]);
    if(x && y)faces.push([i-34,i-33,i,i-1]);
  }
  const project={...createProject('Town square'),streaming:{cellSize:10,radius:1},
    sharePrimitives:true,renderer:force?'auto':'webgl2',
    camera:{position:[0,0,6],target:[0,0,0],orthoHeight:6},
    nodes:[makeNode('mesh','square',{position:[24,0,1],mesh:{vertices,faces}}),
      ...Array.from({length:96},(_,i)=>makeNode('sphere','tree-'+i,{
        position:[21+i%12*.5,Math.floor(i/12)*.5-2,2],scale:[.25,.25,.25],
      }))],
    code:`let partial=false;
      export function update(game){
        if(game.keys.has('d'))game.camera.position.x=24;
        if(game.keys.has('a'))game.camera.position.x=-40;
        const n=game.objects.size, stats=game.worldStats;
        if(n && (n!==97 || !game.objects.has('tree-95') ||
          game.objects.get('square')?.geometry.attributes.position.count!==6144))partial=true;
        document.getElementById('message').textContent=partial?'Partial district':
          n+' objects, '+stats.cacheHits+' returns, '+game.camera.position.x+' x';
      }`};
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'town.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  const message=()=>expect.poll(()=>textIn(page,'#message'),{timeout:45000});
  await message().toBe('0 objects, 0 returns, 0 x');
  await page.keyboard.press('d');
  await message().toBe('97 objects, 0 returns, 24 x');
  await page.keyboard.press('a');
  await message().toBe('0 objects, 0 returns, -40 x');
  await page.keyboard.press('d');
  await message().toBe('97 objects, 1 returns, 24 x');
  await expect(page.locator('.engine b')).toHaveText(force?'WebGPU':'WebGL 2');
});

for(const width of [1,16])test('ZIPP uploads a detached cell mesh before WebGPU binds it to a visible draw ('+width+' by '+width+')',async({page})=>{
  test.skip(!force,'Requires a WebGPU adapter.');
  // Step from the origin into the second half of a cell. Stay there until
  // the predicted panel has uploaded, then move into its active radius.
  // A single quad uses the normal builder. A 16×16 grid crosses both
  // thresholds for background preparation in the ZIPP game worker.
  const vertices:[number,number,number][]=[],faces:number[][]=[];
  for(let y=0;y<=width;y++)for(let x=0;x<=width;x++) {
    const i=vertices.length;
    vertices.push([2*x/width-1,2*y/width-1,0]);
    if(x && y)faces.push([i-width-2,i-width-1,i,i-1]);
  }
  const project={...createProject('Ahead'),streaming:{cellSize:10,radius:1},autoLOD:false,
    camera:{position:[0,0,6],target:[0,0,1],orthoHeight:4},background:'#112233',
    nodes:[makeNode('mesh','panel',{position:[21,0,1],color:'#ff2000',mesh:{vertices,faces}})],
    code:`export function update(game){
      if(game.keys.has('d'))game.camera.position.x=6;
      if(game.keys.has('w'))game.camera.position.x=21;
      document.getElementById('message').textContent = game.objects.has('panel')?'Showing panel':
        game.camera.position.x===6?'Approaching':'At origin';
    }`};
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'ahead.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  const message=()=>expect.poll(()=>textIn(page,'#message'),{timeout:30000});
  await message().toBe('At origin');
  await expect(page.locator('.engine b')).toHaveText('WebGPU');

  // Observe the same physical buffer on the write and bind paths. A
  // re-upload on arrival or a placeholder draw cannot satisfy both checks.
  const traces=await Promise.all(page.workers().map(worker=>worker.evaluateHandle(positionBytes=>{
    const trace={written:0,bound:0};
    if(typeof GPUQueue==='undefined')return trace;
    const staged=new WeakSet<GPUBuffer>();
    const write=GPUQueue.prototype.writeBuffer;
    GPUQueue.prototype.writeBuffer=function(...args){
      const buffer=args[0];
      if(buffer.label==='SoftN upload position' && buffer.size===positionBytes) {
        staged.add(buffer);
        trace.written++;
      }
      return write.apply(this,args);
    };
    const bind=GPURenderPassEncoder.prototype.setVertexBuffer;
    GPURenderPassEncoder.prototype.setVertexBuffer=function(...args){
      const buffer=args[1];
      if(buffer && staged.has(buffer))trace.bound++;
      return bind.apply(this,args);
    };
    return trace;
  },72*faces.length).catch(()=>undefined)));
  const total=async(key:'written'|'bound')=>(await Promise.all(traces.map(async t=>
    t ? t.evaluate((trace,key)=>trace[key],key).catch(()=>0) : 0))).reduce((n,value)=>n+value,0);
  await page.keyboard.press('d');
  await message().toBe('Approaching');
  await expect.poll(()=>total('written')).toBe(1);
  expect(await total('bound')).toBe(0);
  await page.keyboard.press('w');
  await message().toBe('Showing panel');
  await expect.poll(()=>total('bound')).toBeGreaterThan(0);
  expect(await total('written')).toBe(1);
  await expect(page.locator('.engine b')).toHaveText('WebGPU');
});

test('WebGPU reuses both instance vertex buffers between distant streamed cells',async({page})=>{
  test.skip(!force,'Requires WebGPU.');
  const project={...createProject('Batch handoff'),streaming:{cellSize:10,radius:1},
    autoLOD:false,occlusionCulling:false,sharePrimitives:true,gpuCulling:false,
    camera:{position:[2,0,6],target:[2,0,1],orthoHeight:4},
    nodes:[0,50].flatMap(x=>Array.from({length:32},(_,i)=>makeNode('box','box-'+x+'-'+i,{
      position:[x+.5+(i%8)*.45,Math.floor(i/8)-1.5,1],color:x?'#22ee44':'#ff3300',
    }))),
    code:`export function update(game) {
      if(game.keys.has('d'))game.camera.position.x=52;
      if(game.keys.has('a'))game.camera.position.x=2;
      const right=game.camera.position.x>10;
      const obj=game.objects.get(right?'box-50-0':'box-0-0');
      if(obj)obj.position.y=Math.sin(game.time)*.25;
      document.getElementById('message').textContent=obj?(right?'East':'West'):'Travelling';
    }`};
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'handoff.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  const message=()=>expect.poll(()=>textIn(page,'#message'),{timeout:30000});
  await message().toBe('West');
  await expect(page.locator('.engine b')).toHaveText('WebGPU');
  // Dense batches use matrix vertex streams. Disable GPU compaction so
  // we observe the two persistent inputs. Only the matrix and RGB
  // streams have these byte lengths. Observe actual buffer identities over
  // three separate visits, independently of the SDK's reuse counter.
  const probes=await Promise.all(page.workers().map(worker=>worker.evaluateHandle(()=>{
    if(typeof GPURenderPassEncoder==='undefined')return;
    const transforms=new Set<GPUBuffer>(),colours=new Set<GPUBuffer>();
    const bind=GPURenderPassEncoder.prototype.setVertexBuffer;
    let draws=0;
    GPURenderPassEncoder.prototype.setVertexBuffer=function(...args){
      const buffer=args[1];
      if(buffer?.size===32*64){transforms.add(buffer);draws++;}
      if(buffer?.size===32*12)colours.add(buffer);
      return bind.apply(this,args);
    };
    return ()=>[transforms.size,colours.size,draws];
  }).catch(()=>undefined)));
  const read=async()=>(await Promise.all(probes.map(p=>p?.evaluate(fn=>fn?.())))).find(row=>row?.[0]);
  // Main and shadow passes can each have their own buffers. Record the
  // complete working set and fail on any additional allocation after travel.
  await expect.poll(async()=>(await read())?.[2] ?? 0).toBeGreaterThanOrEqual(6);
  const initial=(await read())!.slice(0,2);
  expect(initial[0]).toBeGreaterThan(0);
  expect(initial[1]).toBeGreaterThan(0);
  await page.keyboard.press('F3');
  for(const [key,place] of [['d','East'],['a','West']]){
    await page.keyboard.press(key);
    await message().toBe(place);
    const before=(await read())![2];
    await expect.poll(async()=>(await read())?.[2]).toBeGreaterThan(before);
    expect((await read())?.slice(0,2)).toEqual(initial);
  }
  await stats(page).toMatch(/background budget[\s\S]*2 batches reused/);
});

test('ZIPP can remove and restore the tint of a live instance buffer',async({page})=>{
  const project={...createProject('Changing tint'),background:'#101010',renderer:force?'auto':'webgl2',
    camera:{position:[0,0,6],target:[0,0,0],orthoHeight:4},nodes:[],
    code:`
      import * as THREE from 'three';
      let mesh;
      export function start(game){
        mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial(),1);
        mesh.setColorAt(0,new THREE.Color(0xff0000));
        game.scene.add(mesh);
      }
      export function update(game){
        if(game.keys.has('s'))mesh.instanceColor=null;
        // Drop the attribute without drawing the untinted material, then
        // replace it with a new allocation of exactly the previous size.
        if(game.keys.has('x')){mesh.visible=false;mesh.instanceColor=null;}
        if(game.keys.has('a') && !mesh.visible){
          mesh.setColorAt(0,new THREE.Color(0x00ff00));
          mesh.visible=true;
        }
        if(game.keys.has('d') && !mesh.instanceColor)mesh.setColorAt(0,new THREE.Color(0x0000ff));
        if(game.keys.has('q') && !mesh.userData.swapped){
          const old=mesh.geometry;
          mesh.geometry=new THREE.BoxGeometry().translate(100,0,0);
          old.dispose();
          mesh.userData.swapped=true;
        }
        if(game.keys.has('e'))mesh.position.x=-100;
        if(game.keys.has('k') && mesh.isInstancedMesh){
          mesh.visible=false;
          mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial({color:0xff0000}));
          game.scene.add(mesh);
        }
        if(game.keys.has('j') && !mesh.userData.shifted){
          const p=mesh.geometry.attributes.position;
          mesh.userData.original=p.array;
          p.array=p.array.slice();
          for(let i=0;i<p.count;i++)p.array[i*3]+=1.5;
          mesh.userData.shifted=true;
        }
        if(game.keys.has('l') && mesh.userData.shifted){
          mesh.geometry.setAttribute('position',new THREE.BufferAttribute(mesh.userData.original,3));
        }
      }
    `};
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'tint.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  const backend=force?'WebGPU':'WebGL 2';
  await expect(page.locator('.engine b')).toHaveText(backend,{timeout:45000});
  const {x,y}=await centreOf(page,'#view');
  const tint=()=>expect.poll(async()=>{
    const png=await page.screenshot({clip:{x:Math.floor(x),y:Math.floor(y),width:2,height:2},scale:'css'});
    return page.evaluate(async bytes=>{
      const image=new Image();
      image.src='data:image/png;base64,'+bytes;
      await image.decode();
      const ctx=new OffscreenCanvas(2,2).getContext('2d')!;
      ctx.drawImage(image,0,0);
      const [r,g,b]=ctx.getImageData(0,0,1,1).data;
      return [r>160,g>160,b>160];
    },png.toString('base64'));
  },{timeout:10000});
  await tint().toEqual([true,false,false]);
  await page.keyboard.press('s');
  await tint().toEqual([true,true,true]);
  await page.keyboard.press('d');
  await tint().toEqual([false,false,true]);
  await page.keyboard.press('x');
  await tint().toEqual([false,false,false]);
  await page.keyboard.press('a');
  await tint().toEqual([false,true,false]);
  // Replacing geometry on the same mesh must release its cached draw.
  await page.keyboard.press('q');
  await tint().toEqual([false,false,false]);
  await page.keyboard.press('e');
  await tint().toEqual([false,true,false]);
  // Replace the typed array, then the attribute, keeping the same geometry
  // identity, item count and zero version throughout.
  await page.keyboard.press('k');
  await tint().toEqual([true,false,false]);
  await page.keyboard.press('j');
  await tint().toEqual([false,false,false]);
  await page.keyboard.press('l');
  await tint().toEqual([true,false,false]);
  await expect(page.locator('.engine b')).toHaveText(backend);
});

// Each scene below has one indexed batch with either one draw or a draw
// per LOD. Read the actual arguments in the worker, never in the player.
async function indirectCounts(page:Page,bands=1) {
  const probes=force ? await Promise.all(page.workers().map(worker=>worker.evaluateHandle(bands=>{
    if(typeof GPUDevice==='undefined')return;
    const probe:{device?:GPUDevice,buffer?:GPUBuffer,pass?:GPURenderPassEncoder}={};
    const offsets:number[]=[];
    const encoder=GPUDevice.prototype.createCommandEncoder;
    GPUDevice.prototype.createCommandEncoder=function(...args){
      probe.device=this;
      return encoder.apply(this,args);
    };
    const draw=GPURenderPassEncoder.prototype.drawIndexedIndirect;
    GPURenderPassEncoder.prototype.drawIndexedIndirect=function(args,start){
      if(args.label==='SoftN visibility draws'){
        if(this!==probe.pass){probe.pass=this;offsets.length=0;}
        probe.buffer=args;
        offsets.push(start);
      }
      return draw.call(this,args,start);
    };
    return async()=>{
      const {device,buffer}=probe;
      if(!device || !buffer || offsets.length!==bands)return;
      const starts=offsets.slice().sort((a,b)=>a-b);
      // Each band has 128 slots of five u32s. Gather index count, instance
      // count and first index in one submission to compare the same frame.
      if(starts.some((offset,i)=>offset!==starts[0]+i*128*5*4))return;
      const copy=device.createBuffer({size:12*bands,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
      try{
        const command=device.createCommandEncoder();
        starts.forEach((offset,i)=>command.copyBufferToBuffer(buffer,offset,copy,12*i,12));
        device.queue.submit([command.finish()]);
        await copy.mapAsync(GPUMapMode.READ);
        const counts=new Uint32Array(copy.getMappedRange());
        return bands===1 ? counts[1] : Array.from(counts);
      }finally{copy.destroy();}
    };
  },bands).catch(()=>undefined))) : [];
  return ()=>expect.poll(()=>Promise.all(probes.map(probe=>probe?.evaluate(read=>read?.()))),{timeout:15000});
}

test('ZIPP preserves GPU LOD hysteresis when a hidden sibling shifts the sphere batch',async({page})=>{
  // Projection at depth 10, FOV 90° and bias .8 gives size = .04 * scale.
  // The top plane crosses the edge sphere at y=10 but misses the last one.
  const sphere=(id:string,x:number,y:number,s:number)=>makeNode('sphere',id,{position:[x,y,0],scale:[s,s,s]});
  const project={...createProject('Sphere detail'),sun:0,fill:1.5,renderer:force?'auto':'webgl2',
    sharePrimitives:true,autoLOD:true,lodBias:.8,occlusionCulling:false,gpuCulling:true,
    camera:{position:[0,0,10],target:[0,0,0],fov:90},
    nodes:[
      sphere('first',-4,-4,5),sphere('upper',2,0,2.5),sphere('lower',-5,0,.75),
      sphere('high',5,4,5),sphere('middle',0,4,2),sphere('low',-4,4,.625),
      sphere('edge',0,10.15,.8),sphere('outside',0,14,1.75),
    ],
    code:`export function update(game){
      const ball=id=>game.objects.get(id);
      if(game.keys.has('d') || game.keys.has('w')){
        ball('upper').scale.setScalar(3.75);
        ball('lower').scale.setScalar(1);
      }
      if(game.keys.has('d')){
        ball('outside').position.y=-5;
        ball('outside').scale.setScalar(5);
      }
      if(game.keys.has('s'))ball('first').visible=false;
      if(game.keys.has('a')){
        ball('upper').scale.setScalar(4.5);
        ball('lower').scale.setScalar(1.25);
      }
      if(game.keys.has('w'))ball('edge').scale.setScalar(2.5);
    }`};
  const warnings:string[]=[];
  page.on('console',line=>{if(/SoftN WebGPU|GPUValidationError|Error while parsing WGSL/.test(line.text()))warnings.push(line.text());});
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'detail.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  const backend=force?'WebGPU':'WebGL 2';
  await expect(page.locator('.engine b')).toHaveText(backend,{timeout:45000});
  const counts=await indirectCounts(page,3);
  await page.keyboard.press('F3');
  const levels=async(high:number,medium:number,low:number)=>{
    if(force){
      // 32×20, 20×12 and 10×6 spheres occupy consecutive atlas ranges.
      await counts().toContainEqual([3648,high,0,1320,medium,3648,300,low,4968]);
    }else{
      await stats(page).toContain(high+' high  ·  '+medium+' medium  ·  '+low+' low');
    }
  };
  // The CPU fallback counts submitted instances before frustum clipping.
  await levels(2,force?2:3,3);
  if(force)await stats(page).toContain('8 GPU LOD');
  await page.keyboard.press('d');
  // .15 and .04 lie inside the two hysteresis bands. Keep medium and low.
  await levels(3,2,3);
  await page.keyboard.press('s');
  // Both must keep their history when the preceding high detail ball leaves.
  await levels(2,2,3);
  if(force)await stats(page).toContain('7 GPU LOD');
  await page.keyboard.press('a');
  await levels(3,2,2);
  await page.keyboard.press('w');
  // Same sizes as D, now entered from high and medium. The edge grows too.
  await levels(3,3,1);
  await expect(page.locator('.engine b')).toHaveText(backend);
  expect(warnings).toEqual([]);
});

for(const ortho of [true,false])test('ZIPP culls a small sphere batch behind a moving wall in '+(ortho?'orthographic':'perspective')+' view',async({page})=>{
  // Keep the projected wall width at the spheres' depth in both views.
  const factor=ortho ? 1 : 4/6;
  const project={...createProject('Moving screen'),sun:0,fill:1.5,renderer:force?'auto':'webgl2',
    sharePrimitives:true,autoLOD:false,occlusionCulling:true,gpuCulling:true,
    camera:{position:[0,0,6],target:[0,0,0],...(ortho?{orthoHeight:6}:{fov:60})},
    nodes:[
      makeNode('box','wall',{position:[0,0,2],scale:[2.5*factor,2,.2],hidden:true}),
      ...[-2,-1.15,-.45,.45,1.15,2].map((x,i)=>makeNode('sphere','ball-'+i,{position:[x,0,0],scale:[.6,.6,.6]})),
    ],
    code:`export function update(game){
      const wall=game.objects.get('wall');
      if(game.keys.has('a'))wall.visible=true;
      if(game.keys.has('d'))wall.position.x=${2.35*factor};
      if(game.keys.has('s'))wall.visible=false;
    }`};
  const warnings:string[]=[];
  page.on('console',line=>{if(/SoftN WebGPU|GPUValidationError|Error while parsing WGSL/.test(line.text()))warnings.push(line.text());});
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'screen.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  const backend=force?'WebGPU':'WebGL 2';
  await expect(page.locator('.engine b')).toHaveText(backend,{timeout:45000});
  const counts=await indirectCounts(page);
  await page.keyboard.press('F3');
  const visible=async(n:number)=>{
    if(force){
      await counts().toContain(n);
      // The GPU must receive the full batch even when the wall hides some.
      await stats(page).toContain('6 tested for visibility');
      if(n<6)await stats(page).toContain('1 wall');
    }else{
      await stats(page).toContain(n+' instances in 1 batch');
      if(n<6)await stats(page).toContain((6-n)+' hidden');
    }
  };
  await visible(6);
  await page.keyboard.press('a');
  // The wall covers both centre balls. The balls at ±1.15 cross its edges.
  await visible(4);
  await page.keyboard.press('d');
  // Moving the same wall leaves just the rightmost ball hidden.
  await visible(5);
  await page.keyboard.press('s');
  await visible(6);
  await expect(page.locator('.engine b')).toHaveText(backend);
  expect(warnings).toEqual([]);
});

test('ZIPP keeps instance colours and transforms across a WebGPU visibility boundary',async({page})=>{
  // One dense batch always straddles the view. The two pairs occupy distant
  // slots in it, so drawing the first two instances cannot satisfy this check.
  const ball=(index:number,x:number,color:string)=>makeNode('sphere','ball-'+index,{position:[x,0,0],color});
  const project={...createProject('Two stations'),background:'#101010',sun:0,fill:1.5,
    renderer:force?'auto':'webgl2',sharePrimitives:true,autoLOD:false,occlusionCulling:false,
    camera:{position:[0,0,6],target:[0,0,0],orthoHeight:4},
    nodes:[ball(0,-.6,'#ff0000'),ball(1,.6,'#00ff00'),
      ...Array.from({length:60},(_,i)=>ball(i+2,i+30,'#cccccc')),
      ball(62,11.4,'#0000ff'),ball(63,12.6,'#ff0000')],
    code:`export function update(game){
      if(game.keys.has('d'))game.camera.position.x=12;
      if(game.keys.has('t'))game.objects.get('ball-0').material.color.set(0x0000ff);
      if(game.keys.has('w')){
        game.objects.get('ball-62').position.x=12.6;
        game.objects.get('ball-63').position.x=11.4;
        // The centre is above the top plane at y=2. The lower edge of the
        // scaled sphere still enters the view, so it must survive culling.
        const edge=game.objects.get('ball-2');
        edge.position.set(12,2.75,0);
        edge.scale.y=2;
      }
      if(game.keys.has('a'))game.camera.position.x=0;
    }`};
  const warnings:string[]=[];
  page.on('console',line=>{if(/SoftN WebGPU|GPUValidationError|Error while parsing WGSL/.test(line.text()))warnings.push(line.text());});
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'stations.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  const backend=force?'WebGPU':'WebGL 2';
  await expect(page.locator('.engine b')).toHaveText(backend,{timeout:45000});
  const {x,y}=await centreOf(page,'#view');
  const colours=()=>expect.poll(async()=>{
    const png=await page.screenshot({clip:{x:Math.floor(x)-120,y:Math.floor(y)-4,width:240,height:8},scale:'css'});
    return page.evaluate(async bytes=>{
      const image=new Image();
      image.src='data:image/png;base64,'+bytes;
      await image.decode();
      const ctx=new OffscreenCanvas(240,8).getContext('2d')!;
      ctx.drawImage(image,0,0);
      return [0,120].map(left=>{
        const pixels=ctx.getImageData(left,0,120,8).data;
        const counts=[0,0,0];
        for(let i=0;i<pixels.length;i+=4)for(let c=0;c<3;c++){
          if(pixels[i+c]>100 && pixels[i+c]>2*Math.max(pixels[i+(c+1)%3],pixels[i+(c+2)%3]))counts[c]++;
        }
        return 'RGB'[counts.findIndex(n=>n>100)] ?? '-';
      }).join('');
    },png.toString('base64'));
  });
  await colours().toBe('RG');
  const counts=await indirectCounts(page);
  await page.keyboard.press('d');
  await colours().toBe('BR');
  if(force)await counts().toContain(2);
  await page.keyboard.press('w');
  await colours().toBe('RB');
  if(force)await counts().toContain(3);
  await page.keyboard.press('a');
  await colours().toBe('RG');
  // Only one slot changes colour. Neither the matrices nor the neighbouring
  // instance can be disturbed by a sparse colour upload.
  await page.keyboard.press('t');
  await colours().toBe('BG');
  if(force){
    await counts().toContain(2);
    await page.keyboard.press('F3');
    await stats(page).toContain('64 tested for visibility');
  }
  await expect(page.locator('.engine b')).toHaveText(backend);
  expect(warnings).toEqual([]);
});

test('ZIPP displays the original mesh while simplifying and restores its full detail up close',async({page})=>{
  const vertices:[number,number,number][]=[],faces:number[][]=[];
  for(let i=0;i<=30;i++)for(let j=0;j<=30;j++){
    const k=vertices.push([i/30,j/30,0])-1;
    if(i && j)faces.push([k-32,k-1,k,k-31]);
  }
  const project={...createProject('Mesh LOD'),camera:{position:[0,0,0],target:[0,0,-1],fov:90},autoLOD:true,
    nodes:[makeNode('mesh','grid',{position:[-.5,-.5,-32],mesh:{vertices,faces}})],
    code:`let first='';
    export function update(game){
      const w=game.worldStats;
      if(!first && (w.near || w.far))first=w.near?'original':'reduced';
      if(game.keys.has('w'))game.camera.position.z=-30;
      if(game.keys.has('s'))game.camera.position.z=0;
      const source=game.objects.get('grid').geometry.attributes.position.count/3;
      document.getElementById('message').textContent=first+' / '+source+' / '+w.near+' / '+w.trianglesSaved;
    }`};
  await click(page,'Project menu');
  const chooser=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await chooser).setFiles({name:'grid.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText(project.name);
  await click(page,'Play');
  const message=()=>expect.poll(()=>textIn(page,'#message'),{timeout:30000});
  await message().toBe('original / 1800 / 0 / 1638');
  await page.keyboard.press('w');
  await message().toBe('original / 1800 / 1 / 0');
  await page.keyboard.press('s');
  await message().toBe('original / 1800 / 0 / 1638');
  await expect(page.locator('.engine b')).toHaveText(force?'WebGPU':/WebGPU|WebGL 2/);
});
