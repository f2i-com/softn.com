import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { keepShadowRoots, openBundle, textIn } from '../helpers/container';

test('read back independently reflected markers on two water levels in WebGL',async({page})=>{
  const script=await build({
    entryPoints:[fileURLToPath(new URL('../helpers/reflection-probe.ts',import.meta.url))],
    bundle:true,write:false,platform:'browser',format:'iife',globalName:'waterProbe',
  });
  await page.goto('about:blank');
  await page.setContent('<!doctype html><canvas></canvas>');
  await page.addScriptTag({content:script.outputFiles[0].text});
  const results=await page.evaluate(()=>
    (window as unknown as {waterProbe:typeof import('../helpers/reflection-probe')}).waterProbe.reflectionPixels());
  for(const result of results) {
    expect(result.mirror[0]).toBeGreaterThan(220);
    expect(result.mirror[1]).toBeLessThan(10);
    expect(result.fallback[0]).toBeLessThan(10);
    expect(result.error).toBe(0);
    expect(result.left[0]).toBeGreaterThan(220);
    expect(result.left[1]).toBeLessThan(10);
    expect(result.right[1]).toBeGreaterThan(220);
    expect(result.right[0]).toBeLessThan(10);
    expect(result.disabled[1]).toBeLessThan(100);
  }
});

test.beforeEach(async ({page})=>{
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(()=>!!document.createElement('canvas').getContext('webgl2')), 'Requires WebGL 2.');
});

test('guide a pearl through three independently reflected Lotus Falls pools in ZIPP',async({page})=>{
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  const message=()=>expect.poll(()=>textIn(page,'#message'),{timeout:36000});
  await click('Project menu');
  await click('Load Lotus Falls');
  // Wait for the new project's tree before interacting with its settings.
  await expect(page.getByText('Lotus Falls',{exact:true}).first()).toBeVisible();
  await click('Scene settings');
  await expect(page.getByLabel('Reflection planes value')).toHaveValue('3');
  await click('Play');
  await message().toContain('Guide the pearl');
  for(const [key,prompt] of [['d','Middle pool'],['a','Last pool'],['d','All three pools alight']]) {
    await page.keyboard.down(key);
    try { await message().toContain('Aligned'); }
    finally { await page.keyboard.up(key); }
    await page.keyboard.down('Space');
    try { await message().toContain(prompt); }
    finally { await page.keyboard.up('Space'); }
  }
  await expect.poll(()=>textIn(page,'#score')).toBe('3 / 3');
  await page.keyboard.press('r');
  await message().toContain('Guide the pearl');
  await expect.poll(()=>textIn(page,'#score')).toBe('0 / 3');
});

test('play reflective water in ZIPP with HDR lighting, particles and a saved archive',async({page})=>{
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  const errors:string[]=[];
  page.on('console',event=>{if(event.type()==='error') errors.push(event.text());});
  await click('Project menu');
  await click('Load Mirror Lake');
  await page.locator('button.node').filter({hasText:/^Lake$/}).first().click();
  await expect(page.getByLabel('Reflect scene')).toBeChecked();
  await page.getByLabel('Clarity value').fill('0.24');
  await click('Scene settings');
  await expect(page.getByLabel('HDR sky',{exact:true})).toHaveValue('night');
  const buffer=Buffer.from([...new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n'),
    52,88,155,126,92,128,203,126]);
  await page.getByLabel('Radiance HDR').setInputFiles({name:'dusk.hdr',mimeType:'image/vnd.radiance',buffer});
  await expect(page.getByLabel('HDR sky',{exact:true})).toHaveValue('custom');
  await page.getByLabel('Occlusion value').fill('1.1');
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await page.getByRole('button',{name:/^Download \.softn/}).click();
  const bytes=await readFile(await (await pending).path());
  const files=unzipSync(Uint8Array.from(bytes));
  const scene=JSON.parse(strFromU8(files['scene.json']));
  expect(scene.environment.rgbe).toBe('');
  expect(files['environment.rgbe']).toHaveLength(699052);
  expect(scene.prefabs).toBeUndefined();
  expect(scene.occlusion).toBe(1.1);
  expect(scene.nodes[0].shader.water.clarity).toBe(.24);
  await openBundle(page,'Mirror-Lake.softn',bytes);
  await expect.poll(()=>textIn(page,'#message'),{timeout:35000}).toContain('Sail through');
  await page.mouse.click(500,420);
  await page.keyboard.down('w');
  try {await expect.poll(()=>textIn(page,'#score'),{timeout:40000}).toContain('1 / 3');}
  finally {await page.keyboard.up('w');}
  expect(errors).toEqual([]);
});

test('save a particle prefab, place a linked copy and revert a changed emitter',async({page})=>{
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  const library=async()=>{await click('Project menu');await click('Prefabs');};
  await page.locator('button.node').filter({hasText:'Red maple'}).first().click();
  await page.locator('summary').filter({hasText:'Particles'}).click();
  await page.getByLabel('Emitter',{exact:true}).selectOption('Sparks');
  await library();
  await page.getByLabel('Prefab name').fill('Autumn');
  await click('Create prefab (1)');
  await library();
  await click('Autumn (1)');
  const emitter=page.getByLabel('Emitter',{exact:true});
  if(!await emitter.isVisible()) await page.locator('summary').filter({hasText:'Particles'}).click();
  await emitter.selectOption('Snow');
  await library();
  await click('Revert');
  await expect(emitter).toHaveValue('Sparks');
  await library();
  await click('Unpack');
  await library();
  await expect(page.getByRole('button',{name:'Apply to all'})).toHaveCount(0);
});
