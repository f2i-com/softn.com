import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { keepShadowRoots, textIn } from '../helpers/container';
import { needs3D } from '../helpers/graphics';

test('Cloud Post streams a canal route while LOD, visibility and fountain collisions run in ZIPP',async({page})=>{
  test.setTimeout(150000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  await needs3D(page);
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  const hud=(id:string)=>expect.poll(()=>textIn(page,'#'+id),{timeout:35000,intervals:[80]});
  await click('Project menu');
  await click('Load Cloud Post');
  await page.locator('button.node').filter({hasText:/^Jet 0$/}).click();
  await page.locator('summary').filter({hasText:/^Particles/}).click();
  await page.locator('summary').filter({hasText:/^Collisions/}).click();
  await expect(page.getByLabel('Collider 1',{exact:true})).toHaveValue('Bowl-0');
  await click('Scene settings');
  for(const name of ['Adaptive frame budget','World streaming','Incremental activation','Incremental unloading','GPU visibility culling','Predictive cache','Automatic LOD','Occlusion culling'])await expect(page.getByLabel(name)).toBeChecked();
  await page.getByLabel('Incremental activation').uncheck();
  await page.getByLabel('Incremental activation').check();
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await page.getByRole('button',{name:/^Download \.softn/}).click();
  const files=unzipSync(Uint8Array.from(await readFile(await (await pending).path())));
  const scene=JSON.parse(strFromU8(files['scene.json']));
  expect(scene.streaming.incremental).toBe(true);
  expect(scene.worldCells).toHaveLength(29);
  expect(Object.keys(files).filter(name=>name.startsWith('world/'))).toHaveLength(29);
  expect(scene.nodes).toHaveLength(56);
  await click('Play');
  await hud('message').toContain('Dock 1');
  await page.keyboard.press('F3');
  await hud('frame-times').toContain('12/29 cells');
  await hud('frame-times').toMatch(/[1-9]\d* triangles saved/);
  await hud('frame-times').toMatch(/[1-9]\d* hidden/);
  await page.keyboard.down('d');
  try{
    for(let i=1;i<=6;i++){
      await hud('message').toContain('Space to deliver');
      await page.keyboard.press('Space');
      await hud('message').toContain('Mail away!');
      if(i===5) {
        // Three cells behind the last dock are retained only if they finished
        // loading. Let the preceding district settle even on software WebGL.
        await page.keyboard.up('d');
        await hud('frame-times').toMatch(/World .*1[5-8]\/29 cells.* 0 loading(?:\n|$)/);
        await page.keyboard.down('d');
      }
    }
    await hud('message').toContain('Perfect delivery!');
  }finally{await page.keyboard.up('d');}
  await hud('frame-times').toContain('14/29 cells');
  await page.keyboard.press('r');
  await hud('frame-times').toContain('12/29 cells');
  await hud('frame-times').toMatch(/Cache.*[1-9]\d* hits/);
  await hud('score').toContain('0 / 6');
});

test('measure reflection, floor mask, contact shading, mist and light scattering in both projections',async({page})=>{
  const code=await build({entryPoints:[fileURLToPath(new URL('../helpers/atmosphere-probe.ts',import.meta.url))],
    bundle:true,write:false,platform:'browser',format:'iife',globalName:'probe'});
  await page.setContent('<!doctype html><canvas></canvas>');
  await needs3D(page, 'page');
  await page.addScriptTag({content:code.outputFiles[0].text});
  const samples=await page.evaluate(()=>
    (window as unknown as {probe:typeof import('../helpers/atmosphere-probe')}).probe.atmospherePixels());
  for(const s of samples) {
    expect(s.error).toBe(0);
    expect(s.reflection).toBeGreaterThan(200);
    expect(s.masked).toBe(0);
    expect(s.mist).toBeGreaterThan(10000);
    expect(s.high).toBe(0);
    expect(s.light).toBeGreaterThan(200);
    expect(s.contact).toBeGreaterThan(50);
  }
});

test('cross stacked decks and inspect play performance in Prism Port on ZIPP',async({page})=>{
  test.setTimeout(165000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  await needs3D(page);
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  const hud=(id:string)=>expect.poll(()=>textIn(page,'#'+id),{timeout:44000});
  await click('Project menu');
  await click('Load Prism Port');
  await page.locator('button.node').filter({hasText:/^West lift$/}).click();
  await expect(page.getByLabel('Link destination')).toHaveValue('West-landing');
  await page.getByLabel('Allow return trips').uncheck();
  await page.locator('button.node').filter({hasText:/^Observatory mirror$/}).click();
  await expect(page.getByLabel('Mirror face')).toHaveValue('+Z');
  await click('Scene settings');
  await page.getByLabel('Show navigation mesh').check();
  await expect(page.getByText(/2 floors per column/)).toBeVisible();
  await page.getByLabel('Play resolution').selectOption('0.5');
  await page.getByLabel('Play effects').selectOption('performance');
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await page.getByRole('button',{name:/^Download \.softn/}).click();
  const files=unzipSync(Uint8Array.from(await readFile(await (await pending).path())));
  const scene=JSON.parse(strFromU8(files['scene.json']));
  expect(scene.navigation.mesh.levels).toBe(2);
  expect(scene.navigation.mesh.edges).toHaveLength(576);
  expect(scene.renderScale).toBe(.5);
  expect(scene.playQuality).toBe('performance');
  await click('Play');
  await hud('message').toContain('Ascend');
  await page.keyboard.press('F3');
  await hud('frame-times').toContain('FPS');
  await hud('frame-times').toContain('50%');
  await hud('frame-times').toContain('performance');
  await page.keyboard.press('F3');
  for(const [key,text] of [['w','Cross the gallery'],['d','Return to the dock'],['s','All prisms delivered']]){
    await page.keyboard.down(key);
    try{await hud('message').toContain(text);}
    finally{await page.keyboard.up(key);}
  }
});

test('bake Lantern Vale, avoid a moving screen and reach three goals in ZIPP',async({page})=>{
  test.setTimeout(195000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  await needs3D(page);
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  const message=()=>expect.poll(()=>textIn(page,'#message'),{timeout:65000});
  await click('Project menu');
  await click('Load Lantern Vale');
  await page.locator('button.node').filter({hasText:/^Yuzu$/}).click();
  await expect(page.getByLabel('Follow target')).toHaveValue('East-spirit');
  await page.getByLabel('Agent speed').fill('6.2');
  await click('Scene settings');
  await page.getByLabel('Show navigation mesh').check();
  await expect(page.getByText(/walkable polygons/)).toBeVisible();
  await page.getByLabel('Reflections value').fill('0.75');
  await page.getByLabel('Mist density value').fill('0.035');
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await page.getByRole('button',{name:/^Download \.softn/}).click();
  const files=unzipSync(Uint8Array.from(await readFile(await (await pending).path())));
  const scene=JSON.parse(strFromU8(files['scene.json']));
  expect(scene.navigation.mesh.heights).toHaveLength(840);
  expect(scene.navigation.show).toBeUndefined();
  expect(scene.lens).toMatchObject({reflections:.75,mist:.035});
  await click('Play');
  for(const [key,str] of [['d','East'],['a','West'],['s','South']]){
    await message().toContain(str);
    await page.keyboard.down(key);
    try { await message().toContain('Following'); }
    finally { await page.keyboard.up(key); }
  }
  await message().toContain('All spirits home');
  await page.keyboard.press('r');
  await message().toContain('East');
});
