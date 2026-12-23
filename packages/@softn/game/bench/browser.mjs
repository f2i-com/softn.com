// With Game Studio running, e.g. node packages/@softn/game/bench/browser.mjs "Stunt Lab" --full
// Observe the same F3 meter players see. No script replacement or script access
// to host state. Each sample covers at least half a second.
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

// Scenes for tests and measurements. They are not in the menu, so Studio opens them as files.
const examples=new URL('../../../../examples/game-studio/',import.meta.url);
const fixtures={
  'Slalom Course':async()=>JSON.stringify((await import(new URL('Slalom-Course.ts',examples))).slalomCourse()),
  'Rally Chassis':()=>readFile(new URL('Rally-Chassis.game.json',examples),'utf8'),
};

const options=process.argv.slice(2);
const full=options.includes('--full');
const gl=options.includes('--webgl2');
const syncPhysics=options.includes('--sync-physics');
const cpuCloth=options.includes('--cpu-cloth');
const software=options.includes('--software-webgpu');
const warm=options.includes('--warm-shaders');
const gpu=options.includes('--webgpu') || software || warm;
if(gl && gpu)throw new Error('Select one renderer per run.');
const rate=options.find(t=>t.startsWith('--hz='))?.slice(5);
if(rate!==undefined && rate!=='60' && rate!=='120')throw new Error('Choose --hz=60 or --hz=120.');
const instancing=!options.includes('--no-instancing');
const route=options.includes('--route');
const restart=options.includes('--restart');
const summary=options.includes('--summary');

// Report the same half-second windows as the in-game overlay. Older players
// may omit the CPU breakdown, so leave those figures out of comparisons.
function summarize(windows) {
  const parts=[windows.length+' samples'];
  for(const key of ['Update','Physics','Submit','Cull','Draw list','Renderer']) {
    const pattern=new RegExp('(?:^|\\n| ·  )'+key+' ([0-9.]+) ms');
    const times=windows.map(sample=>Number(pattern.exec(sample)?.[1]));
    if(times.length && times.every(Number.isFinite))
      parts.push(key+' '+(times.reduce((sum,ms)=>sum+ms,0)/times.length).toFixed(2)+' ms');
  }
  const peaks=windows.map(sample=>Number(/peak ([0-9.]+) ms/.exec(sample)?.[1]));
  if(peaks.length && peaks.every(Number.isFinite))parts.push('Peak '+Math.max(...peaks).toFixed(1)+' ms');
  const counts=windows.map(sample=>/(\d+)\/(\d+) over 25 ms/.exec(sample));
  if(counts.length && counts.every(Boolean)) {
    const total=i=>counts.reduce((sum,match)=>sum+Number(match[i]),0);
    parts.push(total(1)+'/'+total(2)+' over 25 ms');
  }
  const ticks=windows.map(sample=>Number(/Busiest tick {2}\u00b7 {2}([0-9.]+) ms/.exec(sample)?.[1]));
  if(ticks.length && ticks.every(Number.isFinite))parts.push('Busiest tick '+Math.max(...ticks).toFixed(1)+' ms');
  return parts.join('  ·  ');
}
const worldFlags=[['--no-lod','Automatic LOD'],['--no-culling','Occlusion culling'],['--no-cache','Predictive cache'],
  ['--fixed-budget','Adaptive frame budget'],
  ['--immediate-unload','Incremental unloading'],['--no-gpu-culling','GPU visibility culling'],
  ['--complete-start','Incremental activation'],['--resident','World streaming']]
  .filter(([option])=>options.includes(option));
const broad=options.includes('--tree')?'tree':options.includes('--sweep')?'sweep':'auto';
const effects=options.includes('--performance')?'performance':full?'full':'';
const samples=options.filter(t=>!t.startsWith('--'));
if(!samples.length)samples.push('Stunt Lab','Rally Chassis','Puppet Lab','Silk Sky','Lantern Vale');
const url=process.env.SOFTN_GAME_URL ?? 'http://localhost:1425/game/';
const browser=await chromium.launch({
  channel:gpu || gl ? 'chromium' : undefined,
  headless:!options.includes('--headed'),
  args:software?['--enable-unsafe-swiftshader','--enable-unsafe-webgpu','--use-webgpu-adapter=swiftshader'] :
    (gpu || gl ? [] : ['--enable-unsafe-swiftshader']),
});
try {
  for(const name of samples) {
    const page=await browser.newPage({viewport:{width:1024,height:640},deviceScaleFactor:1});
    page.on('console',line=>{
      if(/SoftN WebGPU|GPUValidationError|Error while parsing WGSL/.test(line.text()))console.warn(line.text());
    });
    // A dev-server refresh would discard the current measurement window.
    await page.routeWebSocket('**/*',()=>{});
    await page.addInitScript(()=>{
      const attach=Element.prototype.attachShadow;
      const roots=[];
      Element.prototype.attachShadow=function(init){
        const root=attach.call(this,init);
        roots.push(root);
        return root;
      };
      window.findHUD=selector=>roots.filter(root=>root.host.isConnected)
        .map(root=>root.querySelector(selector)).find(Boolean);
    });
    await page.goto(url);
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await click('Project menu');
    if(name==='Neon Run'){
      await click('Import Godot');
      await page.getByRole('button',{name:/Try Neon Run/}).click();
      await click('Open converted scene');
      await page.getByRole('button',{name:'Edit material nodes',exact:true}).waitFor();
    }else{
      if(fixtures[name]){
        const chooser=page.waitForEvent('filechooser');
        await click('Open project');
        await (await chooser).setFiles({name:name+'.game.json',mimeType:'application/json',buffer:Buffer.from(await fixtures[name]())});
      }else await click('Load '+name);
      await page.getByRole('button',{name:'Project menu'}).getByText(name,{exact:true}).waitFor();
    }
    // Keep the same renderer, geometry and camera for both measurements.
    if(cpuCloth && name==='Silk Sky')for(const banner of ['Jade silk','Rose silk']){
      await page.locator('button.node').filter({hasText:banner}).click();
      const field=page.getByLabel('Use WebGPU for cloth');
      if(!await field.isVisible())await page.locator('summary').filter({hasText:/^Physics$/}).click();
      await field.uncheck();
    }
    if(syncPhysics || rate || gl || effects || !instancing || broad!=='auto' || worldFlags.length){
      await click('Scene settings');
      if(gl)await page.getByLabel('Play renderer').selectOption('webgl2');
      if(full)await page.getByLabel('Play resolution').selectOption('1');
      if(effects)await page.getByLabel('Play effects').selectOption(effects);
      if(!instancing)await page.getByLabel('GPU instancing').uncheck();
      for(const [,label] of worldFlags)await page.getByLabel(label,{exact:true}).uncheck();
      if(syncPhysics || rate || broad!=='auto'){
        await page.locator('summary').filter({hasText:/^Physics$/}).click();
        if(syncPhysics)await page.getByLabel('Asynchronous physics setup').uncheck();
        if(rate)await page.getByLabel('Physics tick rate').selectOption(rate);
        if(broad!=='auto')await page.getByLabel('Broad phase').selectOption(broad);
      }
    }
    if(warm) {
      // Prime one real play session, then discard the entire worker/device.
      // A restart in the same renderer would only measure live handles.
      const menu=page.getByRole('button',{name:'Project menu'});
      const project=await menu.innerText();
      await click('Play');
      await page.waitForFunction(()=>window.findHUD('canvas[data-game-renderer]'));
      await page.keyboard.press('F3');
      await page.waitForFunction(()=>window.findHUD('#frame-times')?.textContent.includes('FPS'));
      const cold=await page.evaluate(()=>window.findHUD('#frame-times').textContent);
      if(!cold.includes('WebGPU'))throw Error('WebGPU unavailable during warmup for '+name);
      await click('Stop');
      await page.reload();
      await menu.waitFor();
      if(await menu.innerText()!==project)throw Error('Draft did not survive reload for '+name);
    }
    const start=performance.now();
    await click('Play');
    await page.waitForFunction(()=>{
      const failure=document.querySelector('.player [role="alert"]');
      if(failure)throw new Error(failure.textContent);
      return window.findHUD('canvas[data-game-renderer]');
    },null,{timeout:60000});
    const firstFrame=Math.round(performance.now()-start);
    await page.waitForFunction(()=>{
      const message=window.findHUD('#message')?.textContent;
      return message && !message.startsWith('Loading');
    });
    const hudTime=Math.round(performance.now()-start);
    await page.keyboard.press('F3');
    await page.waitForFunction(()=>window.findHUD('#frame-times')?.textContent.includes('FPS'));
    await page.evaluate(()=>{
      window.frameSamples=[];
      const output=window.findHUD('#frame-times');
      new MutationObserver(()=>{
        if(output.textContent.includes('FPS'))window.frameSamples.push(output.textContent);
      }).observe(output,{childList:true,characterData:true,subtree:true});
    });
    await page.waitForFunction(()=>window.frameSamples.length>=2);
    if(name==='Stunt Lab'||name==='Slalom Course')await page.keyboard.press('Space');
    const flight=route && name==='Cloud Post';
    if(flight){
      const message=text=>page.waitForFunction(text=>window.findHUD('#message').textContent.includes(text),text);
      await page.keyboard.down('d');
      try{
        for(let i=0;i<6;i++){
          await message('Space to deliver');
          await page.keyboard.press('Space');
          await message('Mail away!');
        }
        await message('Perfect delivery!');
      }finally{await page.keyboard.up('d');}
    }else if(route && name==='Manta School') {
      // Cross the first pearl and swim back through the same draw batches.
      await page.keyboard.down('Space');
      try {
        for(const [key,end] of [['w',6],['s',10]]) {
          await page.keyboard.down(key);
          try {await page.waitForFunction(end=>window.frameSamples.length>=end,end);}
          finally {await page.keyboard.up(key);}
        }
      } finally {await page.keyboard.up('Space');}
      if(!await page.evaluate(()=>window.findHUD('#score')?.textContent.includes('1 / 3')))
        throw Error('Manta School did not swim through the first pearl');
    }else await page.waitForFunction(()=>window.frameSamples.length>=8);
    const measurements=await page.evaluate(()=>window.frameSamples.slice(2));
    const beforeReset=measurements.length;
    if(flight || restart){
      await page.keyboard.press('r');
      if(flight)await page.waitForFunction(()=>window.findHUD('#message').textContent.includes('Dock 1'));
      // The first F3 window can include frames from both runs. Skip it for
      // restart comparisons, then take three complete windows.
      const count=await page.evaluate(()=>window.frameSamples.length);
      await page.waitForFunction(n=>window.frameSamples.length>=n,count+(restart?4:2));
      const from=restart ? count+1 : beforeReset+2;
      measurements.push(...await page.evaluate(i=>window.frameSamples.slice(i),from));
    }
    const actual=await page.evaluate(()=>window.findHUD('canvas[data-game-renderer]').dataset);
    const requested=gpu?'webgpu':gl?'webgl2':undefined;
    if(name==='Silk Sky' && actual.gameRenderer==='webgpu' &&
        measurements.some(m=>cpuCloth?/cloth mesh/.test(m):!m.includes('2 cloth meshes')))
      throw new Error('Unexpected cloth backend in Silk Sky');
    if(requested && (actual.gameRenderer!==requested || measurements.some(m=>!m.includes(gpu?'WebGPU':'WebGL 2'))))
      throw new Error(name+' could not sustain '+requested+' ('+(actual.renderFallback || actual.gameRenderer)+')');
    const report=summary
      ? summarize(measurements.slice(0,beforeReset))+(restart?'\nAfter restart\n'+summarize(measurements.slice(beforeReset)):'')
      : measurements.map((sample,i)=>(restart && i===beforeReset?'After restart\n':'')+
          sample.replaceAll('\n','  ·  ')).join('\n');
    process.stdout.write(name+' ('+actual.gameRenderer+(warm?', second launch':'')+', first frame observed after '+firstFrame+' ms, HUD after '+hudTime+' ms, '+
      (full?'Full':'Automatic')+' resolution, '+(effects||'automatic')+' effects, '+
      (instancing?'automatic':'no')+' instancing, '+broad+' broad phase'+(rate?', '+rate+' Hz physics':'')+
      (syncPhysics?', synchronous physics setup':'')+
      (name==='Silk Sky' && cpuCloth?', CPU cloth':'')+
      worldFlags.map(([,label])=>', '+label+' off').join('')+')\n'+report+'\n');
    await page.close();
  }
} finally {
  await browser.close();
}
