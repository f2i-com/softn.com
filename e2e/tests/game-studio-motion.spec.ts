import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { keepShadowRoots, textIn } from '../helpers/container';

test('edit a binary Godot blend space and run its imported state in ZIPP',async({page})=>{
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(()=>!!document.createElement('canvas').getContext('webgl2')), 'Requires WebGL 2.');
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await click('Project menu');
  await click('Import Godot');
  const pending=page.waitForEvent('filechooser');
  await click('Choose ZIP or files');
  await (await pending).setFiles('apps/softn-game/test/fixtures/Drift-Bay.scn');
  await click('Open converted scene');
  await page.locator('summary').filter({hasText:/^Motion$/}).click();
  await expect(page.getByLabel('Motion playback')).toHaveValue('Steering');
  await expect(page.getByLabel('Blend space')).toHaveValue('2d');
  const weights=page.getByLabel('Blend weights').getByRole('button');
  await expect(weights).toHaveCount(3);
  await expect(weights.filter({hasText:'Rise'})).toContainText('50%');
  const plane=page.getByLabel('2D blend plane');
  await plane.scrollIntoViewIfNeeded();
  const bounds=(await plane.boundingBox())!;
  await plane.click({position:{x:bounds.width*.2,y:bounds.height*.8}});
  await expect(weights).toHaveCount(1);
  await expect(weights.first()).toContainText('Idle');
  await click('Play');
  await expect.poll(()=>textIn(page,'#message'),{timeout:30000}).toContain('Scene preview');
});

test('export a skinned ragdoll from an imported Blender NLA armature',async({page})=>{
  await page.goto('/game/');
  test.skip(!await page.evaluate(()=>!!document.createElement('canvas').getContext('webgl2')), 'Requires WebGL 2.');
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await click('Project menu');
  await click('Import Blender');
  const pending=page.waitForEvent('filechooser');
  await click('Choose .blend file');
  await (await pending).setFiles('apps/softn-game/test/fixtures/Object-strips.blend');
  await click('Open converted scene');
  await page.locator('button.node').filter({hasText:/^Arm$/}).click();
  const physics=page.locator('summary').filter({hasText:/^Physics$/}).first();
  if (!await physics.evaluate(s=>(s.parentElement as HTMLDetailsElement).open)) await physics.click();
  await page.locator('summary').filter({hasText:/^Skinned ragdoll/}).click();
  await click('Generate ragdoll bodies');
  await expect(page.getByLabel('Ragdoll driver')).toHaveValue('skin1-0');
  await page.getByLabel('Physics weight value').fill('0.75');
  const pendingExport=page.waitForEvent('download');
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await page.getByRole('button',{name:/^Download \.softn/}).click();
  const files=unzipSync(Uint8Array.from(await readFile(await (await pendingExport).path())));
  const scene=JSON.parse(strFromU8(files['scene.json']));
  const arm=scene.nodes.find((n:{name:string})=>n.name==='Arm');
  expect(arm.ragdoll).toMatchObject({weight:.75,links:[{bone:0,body:'skin1-0'}]});
  expect(arm.animation.keys.length).toBeGreaterThan(90);
  expect(scene.motion.clips[0].tracks).toHaveLength(9);
});

test('select the two sides of a Blender visibility step independently',async({page})=>{
  await page.goto('/game/');
  test.skip(!await page.evaluate(()=>!!document.createElement('canvas').getContext('webgl2')), 'Requires WebGL 2.');
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await click('Project menu');
  await click('Import Blender');
  const pending=page.waitForEvent('filechooser');
  await click('Choose .blend file');
  await (await pending).setFiles('apps/softn-game/test/fixtures/Object-motion.blend');
  await expect(page.getByText('1 motion clip')).toBeVisible();
  await click('Open converted scene');
  await page.locator('button.node').filter({hasText:/^Star$/}).click();
  await page.locator('summary').filter({hasText:/^Motion$/}).click();
  const select=page.getByLabel('Transform keys');
  // Opening Motion mounts its editor on the next render. Wait for the
  // placeholder, 25 frame samples and the extra pre-step key.
  await expect(select.locator('option')).toHaveCount(27);
  const labels=await select.locator('option').allTextContents();
  expect(new Set(labels).size).toBe(labels.length);
  await select.selectOption({index:labels.length-2});
  const visible=page.getByRole('checkbox',{name:'Visible',exact:true});
  await expect(visible).toBeChecked();
  await select.selectOption('1');
  await expect(visible).not.toBeChecked();
});

test('edit a locomotion tree then use root motion to finish Trailrunner in ZIPP', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (name:string) => page.getByRole('button',{ name,exact:true }).click();
  const message = () => expect.poll(() => textIn(page,'#message'),{timeout:30000});
  await click('Project menu');
  await click('Load Trailrunner');
  await page.locator('button.node').filter({ hasText:'Trail fox' }).click();
  await page.locator('summary').filter({hasText:/^Motion$/}).click();
  const current = page.getByLabel('Motion playback');
  await expect(current).toHaveValue('Idle');
  await current.selectOption('Running');
  await expect(page.getByLabel('Blend clip 2')).toHaveValue('Dash');
  await page.getByLabel('Threshold 2').fill('1.9');
  await expect(page.getByLabel('Root motion',{exact:true})).toHaveValue('runner');
  await current.selectOption('Trot');
  await page.getByLabel('Transform keys').selectOption('0.32');
  await expect(page.getByLabel('Key position Z')).toHaveValue('0.825');
  await current.selectOption('Running');
  await expect(page.getByLabel('Threshold 2')).toHaveValue('1.9');
  await current.selectOption('Idle');
  await click('Preview');
  await click('Play');
  await message().toContain('Run right');
  // start() sets the prompt before the first guest frame attaches input.
  await expect.poll(() => textIn(page,'#score'),{timeout:20000}).toContain('Idle');
  await page.keyboard.down('Shift');
  await page.keyboard.down('ArrowRight');
  try { await message().toContain('Summit reached!'); }
  finally {
    await page.keyboard.up('ArrowRight');
    await page.keyboard.up('Shift');
  }
  await expect.poll(() => textIn(page,'#score')).toContain('3 / 3');
  await page.keyboard.press('r');
  await message().toContain('Run right');
  await expect.poll(() => textIn(page,'#score')).toContain('0 / 3');
});

test('edit 2D clip weights and steer the Compass Run star across all four bearings',async({page})=>{
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (name:string) => page.getByRole('button',{name,exact:true}).click();
  const message = () => expect.poll(() => textIn(page,'#message'),{timeout:30000});
  await click('Project menu');
  await click('Load Compass Run');
  await page.locator('button.node').filter({hasText:/^North star$/}).click();
  await page.locator('summary').filter({hasText:/^Motion$/}).click();
  await expect(page.getByLabel('Blend space')).toHaveValue('2d');
  const plane = page.getByLabel('2D blend plane');
  await plane.scrollIntoViewIfNeeded();
  const size = (await plane.boundingBox())!;
  await plane.click({position:{x:size.width*.70,y:size.height*.30}});
  const output = page.getByLabel('Blend weights');
  await expect(output).toContainText('North');
  await expect(output).toContainText('East');
  await plane.click();
  await page.getByLabel('Blend point',{exact:true}).selectOption('1');
  await expect(page.getByLabel('Point clip')).toHaveValue('North');
  await page.getByLabel('Point Y',{exact:true}).fill('0.98');
  await page.getByLabel('Point Y',{exact:true}).fill('1');
  await click('Play');
  await message().toContain('Northeast');
  await expect.poll(()=>textIn(page,'#score'),{timeout:20000}).toContain('Hover');
  for(const [keys,expected] of [['wd','Southeast'],['s','Southwest'],['a','Northwest'],['w','Compass aligned!']]) {
    for(const key of keys) await page.keyboard.down(key);
    try { await message().toContain(expected); }
    finally { for(const key of keys) await page.keyboard.up(key); }
  }
  await expect.poll(()=>textIn(page,'#score')).toContain('4 / 4');
});
