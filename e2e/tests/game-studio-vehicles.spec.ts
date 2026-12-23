import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { keepShadowRoots, textIn } from '../helpers/container';

/** Opens an example from the menu, or a scene that is not in it as a file. */
async function openExample(page: Page, name: string, scene?: object) {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (label: string) => page.getByRole('button', { name: label, exact: true }).click();
  await click('Project menu');
  if (scene) {
    const chooser = page.waitForEvent('filechooser');
    await click('Open project');
    await (await chooser).setFiles({ name: name + '.game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(scene)) });
  } else await click('Load ' + name);
  // A whole game brings tens of models, which the editor draws as it opens.
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 60000 });
  return {
    play: () => click('Play'),
    message: () => expect.poll(() => textIn(page, '#message'), { timeout: 30000 }),
    score: () => expect.poll(() => textIn(page, '#score'), { timeout: 30000 }),
  };
}

/** The slalom fixture. It names the SDK as a package, which this runner cannot load next to a spec that imports the SDK's sources. */
async function slalomCourse(): Promise<object> {
  const made = await build({ entryPoints: ['examples/game-studio/Slalom-Course.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], logLevel: 'error' });
  const { slalomCourse } = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
  return slalomCourse();
}

/** Presses a button that a game has drawn itself. */
const press = (page: Page, id: string) => expect.poll(() => page.evaluate(name => {
  const roots = (window as unknown as { __softnRoots: ShadowRoot[] }).__softnRoots;
  const button = roots.map(root => root.querySelector<HTMLElement>('#' + name)).find(Boolean);
  button?.click();
  return !!button;
}, id), { timeout: 60000 }).toBe(true);

/** Asks a game for its faster picture, unless it has already chosen that itself because the pictures came late. */
async function lighten(page: Page, game: string) {
  const picture = () => page.evaluate(name => {
    const roots = (window as unknown as { __softnRoots: ShadowRoot[] }).__softnRoots;
    const button = roots.map(root => root.querySelector<HTMLElement>('#' + name)).find(Boolean);
    return button && (button.getAttribute('aria-label') || button.textContent);
  }, game + '-fine');
  await expect.poll(picture, { timeout: 60000 }).toBeTruthy();
  if (!/^Faster/.test(await picture() ?? '')) await press(page, game + '-fine');
  await expect.poll(picture, { timeout: 60000 }).toMatch(/^Faster/);
}

test('Slalom Course batches the course, simulates gates and emits GPU snow in ZIPP', async ({ page }) => {
  const { play, message, score } = await openExample(page, 'Slalom Course', await slalomCourse());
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

test('start Dune Rally from its title and drive away from the line in ZIPP', async ({ page }) => {
  test.slow();
  const { play } = await openExample(page, 'Dune Rally');
  await page.locator('button.node').filter({ hasText: 'Rally car' }).click();
  await expect(page.getByLabel('Wheel 1 visual')).toHaveValue('wheel-0');
  await expect(page.getByLabel('Wheel 3 grip')).toHaveValue('0.9');
  await play();
  // Drawn without a graphics chip, the desert is slow. A small window and the faster picture help.
  await page.setViewportSize({ width: 720, height: 460 });
  await lighten(page, 'rally');
  await press(page, 'rally-stage');
  await expect.poll(() => textIn(page, '#rally-where'), { timeout: 30000 }).toBe('Salt Wash');
  await expect.poll(() => textIn(page, '#rally-nowcall'), { timeout: 30000 }).toBe('Right 4');
  await page.keyboard.down('w');
  try {
    await expect.poll(async () => Number(await textIn(page, '#rally-speed')), { timeout: 120000 }).toBeGreaterThan(30);
  } finally {
    await page.keyboard.up('w');
  }
  // R begins the stage again, with the car on the line.
  await page.keyboard.press('r');
  await expect.poll(() => textIn(page, '#rally-clock'), { timeout: 30000 }).toBe('0:00.00');
});

test('start Snowcap Sprint from its title and ride away from the start in ZIPP', async ({ page }) => {
  test.setTimeout(480_000);
  const { play } = await openExample(page, 'Snowcap Sprint');
  await expect(page.locator('button.node').filter({ hasText: 'Safety net' })).toBeVisible();
  await play();
  // Drawn without a graphics chip, the mountain is slow. A small window and the faster picture help.
  await page.setViewportSize({ width: 720, height: 460 });
  await lighten(page, 'snowcap');
  await press(page, 'snowcap-one');
  await expect.poll(() => textIn(page, '#snowcap-gates'), { timeout: 30000 }).toBe('Gates 0 of 17');
  // The push out of the start is 20 km/h, and the slope gives more. Without a graphics chip, the seconds of
  // the countdown take most of a minute.
  await page.keyboard.down('w');
  try {
    await expect.poll(async () => Number(await textIn(page, '#snowcap-speed')), { timeout: 240000 }).toBeGreaterThan(22);
  } finally {
    await page.keyboard.up('w');
  }
  // R begins the run again, at the start.
  await page.keyboard.press('r');
  await expect.poll(() => textIn(page, '#snowcap-clock'), { timeout: 30000 }).toBe('0:00.00');
});

test('shoot a ball in Motor Works and move its flippers in ZIPP', async ({ page }) => {
  test.slow();
  const { play } = await openExample(page, 'Motor Works');
  await expect(page.locator('button.node').filter({ hasText: 'Left flipper' })).toBeVisible();
  await play();
  // Drawn without a graphics chip, the machine is slow. A small window and the faster picture help.
  await page.setViewportSize({ width: 720, height: 460 });
  await lighten(page, 'motor');
  await press(page, 'motor-play');
  await expect.poll(() => textIn(page, '#motor-hint'), { timeout: 30000 }).toContain('Space: hold and let go to shoot');
  await page.keyboard.down('Space');
  await page.waitForTimeout(4000);
  await page.keyboard.up('Space');
  await expect.poll(() => textIn(page, '#motor-hint'), { timeout: 30000 }).toBeNull();
  await page.keyboard.down('a');
  try {
    await expect.poll(async () => Number((await textIn(page, '#motor-score') ?? '').replace(/\D/g, '')), { timeout: 60000 }).toBeGreaterThan(0);
  } finally {
    await page.keyboard.up('a');
  }
});

test('move the crane of Cargo Drop out over the ship and hoist its frame in ZIPP', async ({ page }) => {
  test.slow();
  const { play } = await openExample(page, 'Cargo Drop');
  await expect(page.locator('button.node').filter({ hasText: 'Tank container' })).toBeVisible();
  await play();
  // Drawn without a graphics chip, the harbour is slow. A small window and the faster picture help.
  await page.setViewportSize({ width: 720, height: 460 });
  await lighten(page, 'cargo');
  await press(page, 'cargo-play');
  await expect.poll(() => textIn(page, '#cargo-hint'), { timeout: 30000 }).toContain('Lower the yellow frame onto the box on the truck');
  await expect.poll(() => textIn(page, '#cargo-mass')).toBe('Empty');
  await expect.poll(() => textIn(page, '#cargo-gapw')).toBe('free below');
  const hold = async (key: string, until: () => Promise<void>) => {
    await page.keyboard.down(key);
    try { await until(); }
    finally { await page.keyboard.up(key); }
  };
  // How far it may be lowered: once the frame hangs still, the ground below it no longer changes.
  const gap = async () => Number(((await textIn(page, '#cargo-gap')) ?? '').replace(/[^\d.]/g, ''));
  const quay = await gap();
  expect(quay).toBeGreaterThan(5);
  // Whatever lies out there, deck, boxes or water, none of it is as high as the quay. A key that is held too long only goes further.
  await hold('w', () => expect.poll(async () => Math.abs(await gap() - quay), { timeout: 60000 }).toBeGreaterThan(1));
  let still = -1;
  await expect.poll(async () => { const now = await gap(), same = Math.abs(now - still) < .1; still = now; return same; }, { timeout: 60000, intervals: [1500] }).toBe(true);
  await hold('ArrowUp', () => expect.poll(gap, { timeout: 60000 }).toBeGreaterThan(still + 2));
  const high = await gap();
  await hold('ArrowDown', () => expect.poll(gap, { timeout: 60000 }).toBeLessThan(high - 1.5));
});

test('roll the marble of Tilt Garden with keys and with a drag in ZIPP', async ({ page }) => {
  test.slow();
  const { play } = await openExample(page, 'Tilt Garden');
  await expect(page.locator('button.node').filter({ hasText: 'Red bridge' })).toBeVisible();
  await play();
  // Drawn without a graphics chip, the garden is slow. A small window and the faster picture help.
  await page.setViewportSize({ width: 720, height: 460 });
  await lighten(page, 'garden');
  await press(page, 'garden-play');
  await expect.poll(() => textIn(page, '#garden-word'), { timeout: 30000 }).toContain('Lean the tray');
  await expect.poll(() => textIn(page, '#garden-clock')).toBe('0:00.00');
  // The clock starts with the first lean, not before.
  await page.waitForTimeout(1500);
  expect(await textIn(page, '#garden-clock')).toBe('0:00.00');
  await page.keyboard.down('d');
  try { await expect.poll(() => textIn(page, '#garden-clock'), { timeout: 30000 }).not.toBe('0:00.00'); }
  finally { await page.keyboard.up('d'); }
  // R begins the garden again, and a drag leans the tray too.
  await page.keyboard.press('r');
  await expect.poll(() => textIn(page, '#garden-clock'), { timeout: 30000 }).toBe('0:00.00');
  await page.mouse.move(360, 300);
  await page.mouse.down();
  await page.mouse.move(420, 300, { steps: 4 });
  try {
    await expect.poll(() => textIn(page, '#garden-ring'), { timeout: 30000 }).toBe('');
    await expect.poll(() => textIn(page, '#garden-clock'), { timeout: 30000 }).not.toBe('0:00.00');
  } finally { await page.mouse.up(); }
  await press(page, 'garden-home');
  await expect.poll(() => textIn(page, '#garden-strip7'), { timeout: 30000 }).toContain('Lantern night');
});

test('turn the sorters of Parcel Express with a click and with keys, and stop its tunnels in ZIPP', async ({ page }) => {
  test.slow();
  const { play } = await openExample(page, 'Parcel Express');
  await expect(page.locator('button.node').filter({ hasText: 'Rubber of the belts' })).toBeVisible();
  await play();
  // Drawn without a graphics chip, the hall is slow. A small window and the faster picture help.
  await page.setViewportSize({ width: 720, height: 460 });
  await lighten(page, 'parcels');
  await press(page, 'parcels-play');
  await expect.poll(() => textIn(page, '#parcels-word'), { timeout: 30000 }).toContain('press its number');
  await expect.poll(() => textIn(page, '#parcels-count')).toBe('0 of 18');
  await press(page, 'parcels-hold');
  await expect.poll(() => textIn(page, '#parcels-holdt'), { timeout: 30000 }).toBe('Let the parcels come');
  await press(page, 'parcels-hold');
  await expect.poll(() => textIn(page, '#parcels-holdt'), { timeout: 30000 }).toBe('Stop the tunnels');
  // The first parcels of the night all come to a lorry, whichever it is.
  await page.keyboard.press('1');
  await expect.poll(() => textIn(page, '#parcels-count'), { timeout: 60000 }).toMatch(/^[1-9]\d* of 18$/);
  await page.keyboard.press('p');
  await expect.poll(() => textIn(page, '#parcels-pname'), { timeout: 30000 }).toBe('First sort');
  await press(page, 'parcels-home');
  await expect.poll(() => textIn(page, '#parcels-row7'), { timeout: 30000 }).toContain('The last post');
});

test('run, jump and pause in Skyport, and choose a stage from its board in ZIPP', async ({ page }) => {
  test.slow();
  const { play } = await openExample(page, 'Skyport');
  await expect(page.locator('button.node').filter({ hasText: 'Sea of clouds' })).toBeVisible();
  await play();
  // Drawn without a graphics chip, the harbour is slow. A small window and the faster picture help.
  await page.setViewportSize({ width: 720, height: 460 });
  await lighten(page, 'skyport');
  await press(page, 'skyport-play');
  await expect.poll(() => textIn(page, '#skyport-word'), { timeout: 30000 }).toContain('Space jumps');
  // The clock waits for the first step.
  await expect.poll(() => textIn(page, '#skyport-time')).toBe('1:20');
  await page.keyboard.down('d');
  try {
    await page.keyboard.press('Space');
    await expect.poll(() => textIn(page, '#skyport-time'), { timeout: 60000 }).toMatch(/^1:1\d$/);
  } finally { await page.keyboard.up('d'); }
  await page.keyboard.press('p');
  await expect.poll(() => textIn(page, '#skyport-pname'), { timeout: 30000 }).toBe('Old harbour');
  await press(page, 'skyport-home');
  await expect.poll(() => textIn(page, '#skyport-row7'), { timeout: 30000 }).toContain('Night storm');
  await press(page, 'skyport-row7');
  await expect.poll(() => textIn(page, '#skyport-time'), { timeout: 60000 }).toBe('2:05');
});

test('release the Stunt Lab ragdoll, land on the mat and restore the harness on restart', async ({ page }) => {
  const { play, message, score } = await openExample(page, 'Stunt Lab');
  await page.locator('button.node').filter({ hasText: 'Breakaway harness' }).click();
  await expect(page.getByLabel('Breaking force')).toHaveValue('900');
  await page.locator('button.node').filter({ hasText: 'Left thigh' }).click();
  await expect(page.getByLabel('Minimum twist')).toHaveValue('-35');
  await play();
  await message().toContain('release the harness');
  // A tap between display frames must reach the next ZIPP update.
  await page.keyboard.press('Space');
  await score().toBe('Landed');
  await message().toContain('On target!');
  await page.keyboard.press('r');
  await score().toBe('Ready');
  await message().toContain('release the harness');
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
