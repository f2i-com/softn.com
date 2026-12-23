import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { keepShadowRoots, openBundle, textIn } from '../helpers/container';

test('measure depth of field and exposure on orthographic and perspective cameras',async({page})=>{
  const code=await build({entryPoints:[fileURLToPath(new URL('../helpers/lens-probe.ts',import.meta.url))],
    bundle:true,write:false,platform:'browser',format:'iife',globalName:'lensProbe'});
  await page.setContent('<!doctype html><canvas></canvas>');
  await page.addScriptTag({content:code.outputFiles[0].text});
  const samples=await page.evaluate(()=>
    (window as unknown as {lensProbe:typeof import('../helpers/lens-probe')}).lensProbe.lensPixels());
  for(const {near,far,exposure,error} of samples) {
    expect(error).toBe(0);
    expect(near[0]).toBeGreaterThan(120);
    expect(near[1]).toBeLessThan(45);
    expect(far[0]).toBeLessThan(45);
    expect(far[1]).toBeGreaterThan(120);
    expect(exposure).toEqual([64,64]);
  }
});

test('edit a fluid and lens, rescue the three Duckling Bay swimmers and restart in ZIPP',async({page})=>{
  test.setTimeout(140000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(()=>!!document.createElement('canvas').getContext('webgl2')),'Requires WebGL 2.');
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  const message=()=>expect.poll(()=>textIn(page,'#message'),{timeout:65000});
  await click('Project menu');
  await click('Load Duckling Bay');
  await page.locator('button.node').filter({hasText:/^Lagoon$/}).click();
  await expect(page.getByLabel('Fluid density')).toHaveValue('2');
  await page.locator('summary').filter({hasText:/^Physics$/}).click();
  await page.getByLabel('Water drag value').fill('4.2');
  await click('Scene settings');
  await expect(page.getByLabel('Tone curve')).toHaveValue('filmic');
  await page.getByLabel('Set focus').selectOption('Tug');
  await page.getByLabel('Lens blur value').fill('8');
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await page.getByRole('button',{name:/^Download \.softn/}).click();
  const files=unzipSync(Uint8Array.from(await readFile(await (await pending).path())));
  const scene=JSON.parse(strFromU8(files['scene.json']));
  expect(scene.nodes[0].body.fluid).toMatchObject({density:2,drag:4.2});
  expect(scene.lens).toMatchObject({aperture:8,antialias:true});
  await click('Play');
  await message().toContain('Rescue the ducklings');
  await page.keyboard.down('d');
  try { await message().toContain('All aboard'); }
  finally { await page.keyboard.up('d'); }
  await expect.poll(()=>textIn(page,'#score')).toBe('3 / 3');
  await page.keyboard.press('r');
  await message().toContain('Rescue the ducklings');
  await expect.poll(()=>textIn(page,'#score')).toBe('0 / 3');
});

test('edit the harbour lights, fog, bloom and orthographic framing and run the exported scene', async ({ page }) => {
  test.setTimeout(90000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), 'Requires WebGL 2.');
  const click = (name: string) => page.getByRole('button',{name,exact:true}).click();
  const errors: string[] = [];
  page.on('console',msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await click('Project menu');
  await click('Import Blender');
  await page.getByRole('button',{name:/Try Moonlight Harbour/}).click();
  await expect(page.getByText('8 lights')).toBeVisible();
  await expect(page.getByText('13 material graphs')).toBeVisible();
  await click('Open converted scene');
  await click('Scene settings');
  await expect(page.getByLabel('Bloom value')).toHaveValue('0.34');
  await expect(page.getByRole('button',{name:'Add light',exact:true})).toBeDisabled();
  await page.getByRole('combobox',{name:'Light',exact:true}).selectOption({label:'Harbour beam'});
  await expect(page.getByRole('checkbox',{name:'Cast shadows'})).toBeChecked();
  await click('Aim light');
  await expect(page.getByRole('button',{name:'Aim light'})).toHaveAttribute('aria-pressed','true');
  await page.getByLabel('Light intensity').fill('72');
  await page.getByLabel('Bloom value').fill('0.48');
  await page.getByRole('checkbox',{name:'Distance fog'}).check();
  await page.getByLabel('Density value',{exact:true}).fill('0.012');
  await page.getByRole('combobox',{name:'Projection'}).selectOption('ortho');
  await page.getByLabel('View height').fill('11');
  const pending = page.waitForEvent('download');
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await page.getByRole('button',{name:/^Download \.softn/}).click();
  const bytes = await readFile(await (await pending).path());
  const scene = JSON.parse(strFromU8(unzipSync(Uint8Array.from(bytes))['scene.json']));
  expect(scene).toMatchObject({ camera:{orthoHeight:11}, fog:{density:0.012},bloom:0.48 });
  expect(scene.lights).toContainEqual(expect.objectContaining({name:'Harbour beam',intensity:72}));
  await openBundle(page,'Harbour.softn',bytes);
  await expect.poll(() => textIn(page,'#message'),{timeout:30000}).toContain('Scene preview');
  expect(errors.filter(e => /GL_INVALID|shader error|memory budget|WebGLProgram/i.test(e))).toEqual([]);
});
