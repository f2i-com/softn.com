import { expect, test, type Page } from '@playwright/test';
import { keepShadowRoots, textIn } from '../helpers/container';

test('author soft bodies and attach a rope point to a scene object', async ({page}) => {
  await page.goto('/game/');
  const click = (name: string) => page.getByRole('button',{name,exact:true}).click();
  await click('Project menu');
  await click('New scene');
  await click('Empty');
  await click('Scene settings');
  await page.locator('summary').filter({hasText:/^Physics$/}).click();
  await page.locator('summary').filter({hasText:'New soft body'}).click();
  await click('Add cloth');
  const preset = page.getByRole('combobox',{name:'Preset',exact:true});
  await preset.selectOption('surface');
  await click('Add soft ball');
  await preset.selectOption('rope');
  await click('Add rope');
  await page.locator('button.node').filter({hasText:'Rope 1'}).click();
  await page.locator('summary').filter({hasText:/^Physics$/}).click();
  await expect(page.getByText(/17 centerline points · 2 pinned/)).toBeVisible();
  await page.getByRole('combobox',{name:'Follow',exact:true}).selectOption({label:'Cloth 1'});
  await page.getByLabel('Custom local position').check();
  await page.getByLabel('Pin offset X').fill('-1.5');
  await page.getByLabel('Pin offset X').blur();
  await page.getByLabel('Self collision',{exact:true}).check();
  await page.reload();
  await page.locator('button.node').filter({hasText:'Rope 1'}).click();
  await page.locator('summary').filter({hasText:/^Physics$/}).click();
  await expect(page.getByRole('combobox',{name:'Follow',exact:true})).toHaveValue('cloth-1');
  await expect(page.getByLabel('Pin offset X')).toHaveValue('-1.5');
  await expect(page.getByLabel('Self collision',{exact:true})).toBeChecked();
});

// The HUD and attached eyes can keep moving if a native geometry buffer
// stops refreshing. Check Sunbun's golden skin in the composited frame.
async function sunPixels(page: Page, side: number) {
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async ({png,side}) => {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes],{type:'image/png'}));
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 200;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap,0,0,320,200);
    bitmap.close();
    const pixels = ctx.getImageData(142+side*36,96,36,44).data;
    let count = 0;
    for (let i=0; i<pixels.length; i+=4) {
      const r=pixels[i], g=pixels[i+1], b=pixels[i+2];
      if (r>185 && g>115 && g<235 && b<112 && r>g*1.07) count++;
    }
    return count;
  },{png,side});
}

test('Silk Sky deforms cloth and steers a pressurized mesh into three bells in ZIPP', async ({page}) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (name: string) => page.getByRole('button',{name,exact:true}).click();
  await click('Project menu');
  await click('Load Silk Sky');
  const select = (name: string) => page.locator('button.node').filter({hasText:name}).click();
  await select('Jade silk');
  await expect(page.getByLabel('Soft point index')).toHaveValue('0');
  await page.locator('summary').filter({hasText:/^Physics$/}).click();
  await expect(page.getByText(/40 vertices · 3 pinned/)).toBeVisible();
  const compute=page.getByLabel('Use WebGPU for cloth');
  await expect(compute).toBeChecked();
  await compute.uncheck();
  await expect(compute).not.toBeChecked();
  await compute.check();
  await click('Pin top');
  await expect(page.getByText(/40 vertices · 5 pinned/)).toBeVisible();
  await select('Sunbun');
  await expect(page.getByLabel('Keep volume value')).toHaveValue('0.72');
  await expect(page.getByLabel('Push rigid bodies')).toBeChecked();
  await expect(page.getByLabel('Soft mass')).toHaveValue('2.8');
  await click('Play');
  const score = () => expect.poll(()=>textIn(page,'#score'),{timeout:30000});
  await score().toBe('0 / 3');
  for (const [i,key] of ['a','d','Space'].entries()) {
    await page.keyboard.down(key);
    try {
      await score().toBe((i+1)+' / 3');
      if (i<2) await expect.poll(()=>sunPixels(page,i===0?-1:1),{timeout:20000}).toBeGreaterThan(55);
    } finally {
      await page.keyboard.up(key);
    }
  }
  await expect.poll(()=>textIn(page,'#message')).toContain('Festival alight!');
  await page.keyboard.press('r');
  await score().toBe('0 / 3');
  await expect.poll(()=>textIn(page,'#message')).toContain('jade bell');
});
