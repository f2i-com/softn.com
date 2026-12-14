import { expect, test } from '@playwright/test';
import { keepShadowRoots, textIn } from '../helpers/container';

test.beforeEach(async ({ page }) => {
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
});

test('fly a round trip with a binary Godot AnimationPlayer and pause and resume via GDScript in ZIPP', async ({ page }) => {
  const click = (name: string) => page.getByRole('button', { name, exact:true }).click();
  const message = () => expect.poll(() => textIn(page, '#message'), { timeout:35000 });
  await click('Project menu');
  await click('Import Godot');
  await page.getByRole('button', { name:/Try Star Port/ }).click();
  await expect(page.getByLabel('Entry scene')).toHaveValue('Star-Port/port.scn');
  await click('Open converted scene');
  await click('Play');
  await message().toContain('Space to launch');
  // Keep keys down until delivered, including on software WebGL.
  const press = async (key: string, text: string) => {
    await page.keyboard.down(key);
    try { await message().toContain(text); }
    finally { await page.keyboard.up(key); }
  };
  await press('Space', 'In flight');
  await press('p', 'Holding orbit');
  // A distinct input frame between the two P edges.
  await page.waitForTimeout(550);
  await press('p', 'Approaching');
  await message().toContain('East dock');
  await press('Space', 'In flight');
  await message().toContain('Flights 2');
  await message().toContain('West dock');
});

test('edit independent Godot players and complete three Orbit Works docking cycles inside ZIPP', async ({ page }) => {
  const click = (name: string) => page.getByRole('button', { name, exact:true }).click();
  await click('Project menu');
  await click('Import Godot');
  await page.getByRole('button', { name:/Try Orbit Works/ }).click();
  await expect(page.getByLabel('Entry scene')).toHaveValue('Orbit-Works/works.scn');
  await click('Open converted scene');
  await page.locator('summary').filter({ hasText:/^Motion$/ }).click();
  const layer = page.getByLabel('Motion layer', { exact:true });
  const playback = page.getByLabel('Motion playback');
  await expect(playback).toHaveValue('Shuttle');
  await layer.selectOption({ label:'Dock' });
  await playback.selectOption('Lower');
  await expect(playback).toHaveValue('Lower');
  await layer.selectOption({ label:'Generator' });
  await expect(playback).toHaveValue('Rotate');
  await layer.selectOption({ label:'Main' });
  await expect(playback).toHaveValue('Shuttle');
  await click('Logic');
  await click('Add node');
  await click('Scene motion');
  await page.getByLabel('Scene motion layer').selectOption({ label:'Dock' });
  const action = page.getByLabel('Scene motion action');
  await expect(action).toHaveValue('play:Lower');
  await action.selectOption('play:Lift');
  await expect(action).toHaveValue('play:Lift');
  await click('Play');
  // Catch the on-screen timing window promptly even with high frame rates.
  const message = () => expect.poll(() => textIn(page, '#message'), { intervals:[60], timeout:35000 });
  for (let load = 1; load <= 3; load++) {
    await message().toContain('SPACE now');
    await page.keyboard.down('Space');
    try { await message().toContain('Docking  /  Load ' + load); }
    finally { await page.keyboard.up('Space'); }
  }
  await message().toContain('Shift complete!');
});

test('fly Sky Courier through a nested Godot animation tree inside ZIPP', async ({ page }) => {
  const click = (name: string) => page.getByRole('button', { name, exact:true }).click();
  await click('Project menu');
  await click('Import Godot');
  await page.getByRole('button', { name:/Try Sky Courier/ }).click();
  await expect(page.getByLabel('Entry scene')).toHaveValue('Sky-Courier/sky.scn');
  await click('Open converted scene');
  await page.locator('summary').filter({ hasText:/^Motion$/ }).click();
  await expect(page.getByLabel('Motion playback')).toHaveValue('Cruise');
  for (const mix of ['Cruise/Bank', 'Cruise/Updraft']) {
    await expect(page.getByRole('button', { name:'Inspect mix ' + mix, exact:true })).toBeVisible();
  }
  await click('Play');
  const message = () => expect.poll(() => textIn(page, '#message'), { intervals:[70], timeout:35000 });
  await message().toContain('D to steer right');
  for (const [index, key] of ['d', 'a', 'd'].entries()) {
    await page.keyboard.down(key);
    try {
      await message().toContain('Space to boost  /  Gate ' + (index + 1));
      await page.keyboard.down('Space');
      try { await message().toContain('Boosting  /  Gate ' + (index + 1)); }
      finally { await page.keyboard.up('Space'); }
    } finally { await page.keyboard.up(key); }
  }
  await message().toContain('Delivery complete!');
});

test('inspect Signal Forge masks and method keys, then play three timed strikes in ZIPP', async ({ page }) => {
  const click = (name: string) => page.getByRole('button', { name, exact:true }).click();
  await click('Project menu');
  await click('Import Godot');
  await page.getByRole('button', { name:/Try Signal Forge/ }).click();
  await expect(page.getByLabel('Entry scene')).toHaveValue('Signal-Forge/forge.scn');
  await click('Open converted scene');
  await page.locator('summary').filter({hasText:/^Motion$/}).click();
  const clip = page.getByLabel('Motion playback');
  await expect(clip).toHaveValue('Drive');
  await expect(page.getByLabel('Mix mode')).toHaveValue('additive');
  await expect(page.getByLabel('Mix track mask')).toBeChecked();
  await expect(page.getByLabel('Mix mask target').locator('option')).toHaveCount(17);
  await clip.selectOption('Clock');
  await page.locator('summary').filter({hasText:/Clip events/}).click();
  await expect(page.getByLabel('Clip event').locator('option')).toHaveCount(3);
  await expect(page.getByLabel('Event name')).toHaveValue('open_gate');
  await clip.selectOption('Drive');
  await click('Play');
  const message = () => expect.poll(() => textIn(page,'#message'), {intervals:[60],timeout:35000});
  for (let i=1;i<=3;i++) {
    await message().toContain('SPACE now!  /  Ingot '+i);
    await page.keyboard.down('Space');
    try { await message().toContain('Armed  /  Ingot '+i); }
    finally { await page.keyboard.up('Space'); }
  }
  await message().toContain('Forge complete!');
});

test('preview a masked one-shot and complete Neon Vault at two different clock rates in ZIPP',async({page})=>{
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await click('Project menu');
  await click('Import Godot');
  await page.getByRole('button',{name:/Try Neon Vault/}).click();
  await expect(page.getByLabel('Entry scene')).toHaveValue('Neon-Vault/dash.scn');
  await click('Open converted scene');
  await page.locator('summary').filter({hasText:/^Motion$/}).click();
  await expect(page.getByLabel('Additive reference')).toHaveValue('RESET');
  await expect(page.getByLabel('One-shot clip')).toHaveValue('Leap');
  await click('Fire');
  const status=page.getByLabel('One-shot status');
  await expect(status).toContainText('Active');
  await expect(status).toContainText('Ready');
  await click('Play');
  const message=()=>expect.poll(()=>textIn(page,'#message'),{intervals:[45],timeout:35000});
  await message().toContain('Space on green');
  await page.keyboard.down('s');
  try {
    for(let gate=1;gate<=3;gate++) {
      await message().toContain('SPACE now!  /  Gate '+gate);
      await page.keyboard.down('Space');
      try {await message().toContain('Vaulting  /  Gate '+gate);}
      finally {await page.keyboard.up('Space');}
      if (gate===1) await page.keyboard.up('s');
    }
    await message().toContain('Skyline cleared!');
  } finally {await page.keyboard.up('s');}
});

test('switch lighthouse inputs and seek the beacon pulse through three rescues inside ZIPP',async({page})=>{
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await click('Project menu'); await click('Import Godot');
  await page.getByRole('button',{name:/Try Beacon Bay/}).click();
  await expect(page.getByLabel('Entry scene')).toHaveValue('Beacon-Bay/bay.scn');
  await click('Open converted scene');
  await page.locator('summary').filter({hasText:/^Motion$/}).click();
  await expect(page.getByLabel('Motion playback')).toHaveValue('Beacon');
  await expect(page.getByRole('button',{name:'Inspect mix Beacon/Compass'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Inspect mix Beacon/Flash'})).toBeVisible();
  await click('Play');
  const message=()=>expect.poll(()=>textIn(page,'#message'),{intervals:[80],timeout:35000});
  for(const [i,key] of ['d','a','a'].entries()){
    await message().toContain((i?'A to aim left':'D to aim right')+'  /  Boat '+(i+1));
    await page.keyboard.down(key);
    try{await message().toContain('Space to signal  /  Boat '+(i+1));}finally{await page.keyboard.up(key);}
    await page.keyboard.down('Space');
    try{await message().toContain('Signalling  /  Boat '+(i+1));}finally{await page.keyboard.up('Space');}
  }
  await message().toContain('Harbour safe!');
});

test('inspect a branch in the live visual debugger, step a node and resume with breakpoints disabled', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact:true }).first();
  const inspect = page.locator('.logic-inspect');
  const history = page.locator('.logic-history button');
  await button('Logic').click();
  await button('Try a sprint example').click();
  const mark = button('Breakpoint · Key held?');
  await mark.click();
  await expect(mark).toHaveAttribute('aria-pressed','true');
  await button('Debug').click();
  await expect(button('Resume')).toBeVisible({ timeout:30000 });
  await expect(inspect.locator('strong')).toHaveText('Key held?');
  await expect(inspect).toContainText('Heldfalse');
  await expect(history).toHaveCount(1);
  await button('Step').click();
  await expect(history).toHaveCount(2);
  await expect(inspect.locator('strong')).toHaveText('Set speed');
  await history.first().click();
  await expect(inspect).toContainText('Branchfalse');
  await expect(inspect).toContainText('NextSet speed');
  await button('Follow live').click();
  await mark.click();
  await expect(mark).toHaveAttribute('aria-pressed','false');
  await button('Resume').click();
  await expect(history).toHaveCount(24,{ timeout:15000 });
  await button('Pause').click();
  await expect(button('Resume')).toBeVisible();
  await button('End debug').click();
  await expect(button('Debug')).toBeVisible();
  await expect(inspect).toHaveCount(0);
});
