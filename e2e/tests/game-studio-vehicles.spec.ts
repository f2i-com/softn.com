import { expect, test, type Page } from '@playwright/test';
import { keepShadowRoots, textIn } from '../helpers/container';

async function openExample(page: Page, name: string) {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (label: string) => page.getByRole('button', { name: label, exact: true }).click();
  await click('Project menu');
  await click('Load ' + name);
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  return {
    play: () => click('Play'),
    message: () => expect.poll(() => textIn(page, '#message'), { timeout: 30000 }),
    score: () => expect.poll(() => textIn(page, '#score'), { timeout: 30000 }),
  };
}

test('Snowcap Sprint batches the course, simulates gates and emits GPU snow in ZIPP', async ({ page }) => {
  const { play, message, score } = await openExample(page, 'Snowcap Sprint');
  await page.getByRole('button', { name:'Scene settings' }).click();
  await expect(page.getByLabel('GPU instancing')).toBeChecked();
  await page.locator('summary').filter({hasText:/^Physics$/}).click();
  await expect(page.getByLabel('Broad phase')).toHaveValue('auto');
  await play();
  await message().toContain('launch');
  await page.keyboard.press('F3');
  const stats = () => expect.poll(() => textIn(page, '#frame-times'), {timeout:30000});
  await stats().toContain('340 instances in 7 batches');
  await stats().toContain('8192 particles');
  await stats().toContain('Spatial tree');
  await page.keyboard.press('Space');
  await score().toContain('1 / 8');
  await page.keyboard.press('r');
  await message().toContain('launch');
  await score().toContain('0 / 8');
});

test('drive Dune Rally over two jumps and through all three gates in ZIPP', async ({ page }) => {
  const { play, message, score } = await openExample(page, 'Dune Rally');
  await page.locator('button.node').filter({ hasText: 'Rally chassis' }).click();
  await expect(page.getByLabel('Wheel 1 visual')).toHaveValue('wheel-0');
  await expect(page.getByLabel('Wheel 1 travel')).toHaveValue('0.36');
  await play();
  await message().toContain('Drive');
  await page.keyboard.down('w');
  try {
    await score().toBe('1 / 3');
    await score().toBe('2 / 3');
    await score().toBe('3 / 3');
  } finally {
    await page.keyboard.up('w');
  }
  await message().toContain('Course complete!');
  await page.keyboard.press('r');
  await score().toBe('0 / 3');
  await message().toContain('Drive');
});

test('release the Stunt Lab ragdoll, land on the mat and restore the harness on restart', async ({ page }) => {
  const { play, message, score } = await openExample(page, 'Stunt Lab');
  await page.locator('button.node').filter({ hasText: 'Breakaway harness' }).click();
  await expect(page.getByLabel('Breaking force')).toHaveValue('900');
  await page.locator('button.node').filter({ hasText: 'Left thigh' }).click();
  await expect(page.getByLabel('Minimum twist')).toHaveValue('-35');
  await play();
  await message().toContain('Release the harness');
  // A tap between display frames must reach the next ZIPP update.
  await page.keyboard.press('Space');
  await score().toBe('Landed');
  await message().toContain('On target!');
  await page.keyboard.press('r');
  await score().toBe('Ready');
  await message().toContain('Release the harness');
});

// The HUD and physics could still work with a missing model or a stale
// skin. Look for Pip's orange jacket in the actual composited player.
async function checkPip(page: Page, right: boolean) {
  await expect.poll(async () => {
    const png = (await page.screenshot()).toString('base64');
    return page.evaluate(async ({ png,right }) => {
      const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes],{ type:'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 200;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap,0,0,320,200);
      bitmap.close();
      const data = ctx.getImageData(right ? 167 : 13,35,140,144).data;
      let count = 0;
      for (let i=0;i<data.length;i+=4) {
        const r = data[i], g = data[i+1], b = data[i+2];
        if (r > 180 && r > g * 1.46 && g > 48 && b < 92) count++;
      }
      return count;
    },{ png, right });
  },{ timeout:20000 }).toBeGreaterThan(16);
}

test('Puppet Lab transfers an animated skin to physics, lands and recovers in ZIPP', async ({ page }) => {
  const { play, message, score } = await openExample(page, 'Puppet Lab');
  await page.locator('button.node').filter({ hasText:'Pip the courier' }).click();
  await expect(page.getByLabel('Ragdoll driver')).toHaveValue('pip-body-0');
  await expect(page.getByLabel('Physics weight value')).toHaveValue('0');
  await expect(page.getByLabel('Inherit velocity value')).toHaveValue('0.86');
  await page.locator('summary').filter({ hasText:/^Physics$/ }).click();
  await page.locator('summary').filter({ hasText:'Skinned ragdoll' }).click();
  await page.locator('summary').filter({ hasText:'Auto-fit bodies' }).click();
  await expect(page.getByLabel('Keep manual tuning')).toBeChecked();
  await page.getByRole('button',{ name:'Refit ragdoll bodies' }).click();
  await expect(page.getByText(/13 fit to skin/)).toBeVisible();
  await play();
  await message().toContain('Space to launch');
  await checkPip(page,false);
  await page.keyboard.down('Space');
  try { await score().toBe('Airborne'); }
  finally { await page.keyboard.up('Space'); }
  await message().toContain('On target!');
  await score().toBe('1 hit');
  await checkPip(page,true);
  await page.keyboard.down('Space');
  try { await message().toContain('Space to launch'); }
  finally { await page.keyboard.up('Space'); }
  await checkPip(page,false);
  await page.keyboard.press('r');
  await score().toBe('Ready');
});
