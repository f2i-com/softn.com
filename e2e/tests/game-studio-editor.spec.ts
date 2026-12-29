import { expect, test, type Page } from '@playwright/test';
import { centreOf, keepShadowRoots, seeIn, textIn } from '../helpers/container';

type Stored = { name: string; radius: number; nodes: { id: string; name: string; position: number[]; group?: string }[] };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
// The editor saves a moment after a change, so the first draft may not be there yet.
const saved = async (page: Page) => (await page.waitForFunction(() => JSON.parse(localStorage.getItem('softn.game.project.v1') ?? 'null')?.project)).jsonValue() as Promise<Stored>;
const objects = (page: Page) => expect.poll(async () => (await saved(page)).nodes.length);
const row = (page: Page, name: string) => page.locator('.tree-list .node').filter({ hasText: new RegExp('^' + name + '$') });

async function open(page: Page) {
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  await expect(page.locator('canvas.viewport')).toBeVisible();
}
async function start(page: Page, starter: string) {
  await button(page, 'Project menu').click();
  await button(page, 'New scene').click();
  await page.locator('.new-scene').getByLabel(starter, { exact: true }).click();
  await expect(page.locator('.new-scene')).toHaveCount(0);
}
async function middle(page: Page) {
  const box = (await page.locator('canvas.viewport').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('editing links no shaders again', async ({ page }) => {
  await page.addInitScript(() => {
    const counted = window as unknown as { links: number };
    counted.links = 0;
    const link = WebGL2RenderingContext.prototype.linkProgram;
    WebGL2RenderingContext.prototype.linkProgram = function (program) { counted.links++; return link.call(this, program); };
  });
  await open(page);
  const links = () => page.evaluate(() => (window as unknown as { links: number }).links);
  await row(page, 'Fox').click();
  const x = page.getByLabel('Position X');
  // The first edits may meet a shader for the first time.
  for (const value of ['0.5', '0.6']) { await x.fill(value); await page.waitForTimeout(400); }
  const before = await links();
  expect(before).toBeGreaterThan(0);
  for (const value of ['0.7', '0.8', '0.9', '1', '1.1']) { await x.fill(value); await page.waitForTimeout(150); }
  await expect.poll(async () => (await saved(page)).nodes.find(n => n.name === 'Fox')!.position[0]).toBe(1.1);
  expect(await links()).toBe(before);
});

test('assets land beside each other, on what they are dropped on, and never under the ground', async ({ page }) => {
  await open(page);
  await start(page, 'Empty');
  await button(page, 'Primitives').click();
  const cube = page.locator('.cards button', { hasText: 'Cube' });
  for (let i = 1; i <= 3; i++) { await cube.click(); await objects(page).toBe(i); }
  const { nodes } = await saved(page);
  for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
    expect(a.position.some((v, axis) => Math.abs(v - b.position[axis]) >= .95), a.name + ' and ' + b.name).toBe(true);
  }
  await start(page, 'Empty');
  await cube.click();
  await objects(page).toBe(1);
  await page.locator('canvas.viewport').focus();
  await page.keyboard.press('f');
  await page.waitForTimeout(500);
  await button(page, 'Ready-made').click();
  const card = (await page.locator('.cards button', { hasText: 'Maple' }).boundingBox())!, { x, y } = await middle(page);
  await page.mouse.move(card.x + 30, card.y + 30);
  await page.mouse.down();
  await page.mouse.move(x, y - 60, { steps: 5 });
  // The side of the cube, below its top.
  await page.mouse.move(x, y + 40, { steps: 5 });
  await page.mouse.up();
  await objects(page).toBe(2);
  expect((await saved(page)).nodes[1].position[1]).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Control+z');
  await objects(page).toBe(1);
});

test('the shelf shows what the open game is made of, drawn from its own models', async ({ page }) => {
  await open(page);
  const cards = page.locator('.cards button'), names = () => cards.locator('b').allTextContents();
  // A big scene draws only the cards that are in view.
  await expect.poll(names).toEqual(['Fox', 'Floating island', 'Torii gate', 'Red maple', 'Golden maple', 'Stone lantern', 'Coin']);
  /** How much of a card's picture is covered, and its usual colour. */
  const picture = (name: string) => cards.filter({ hasText: name }).locator('img').evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d')!;
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    context.drawImage(img, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height), sum = [0, 0, 0];
    let covered = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200) { covered++; for (let c = 0; c < 3; c++) sum[c] += data[i + c]; }
    return { covered: covered * 4 / data.length, colour: sum.map(v => v / covered) };
  });
  const red = await picture('Red maple'), golden = await picture('Golden maple');
  for (const { covered } of [red, golden, await picture('Coin')]) { expect(covered).toBeGreaterThan(.08); expect(covered).toBeLessThan(.9); }
  expect(golden.colour[1]).toBeGreaterThan(red.colour[1] + 30);
  // Moving an object is no reason to draw it again.
  await row(page, 'Fox').click();
  const before = await cards.filter({ hasText: 'Fox' }).locator('img').getAttribute('src');
  await page.getByLabel('Position X').fill('1.5');
  await expect.poll(async () => (await saved(page)).nodes.find(n => n.name === 'Fox')!.position[0]).toBe(1.5);
  await page.waitForTimeout(600);
  expect(await cards.filter({ hasText: 'Fox' }).locator('img').getAttribute('src')).toBe(before);
  await button(page, 'Add another Red maple').click();
  await objects(page).toBe(13);
  expect((await saved(page)).nodes[12].name).toBe('Red maple 2');
  // What comes with the editor has a place of its own, and is what an empty scene starts with.
  await expect(page.getByTitle('Add Butterfly')).toHaveCount(0);
  await start(page, 'Empty');
  await expect(page.getByTitle('Add Butterfly')).toBeVisible();
});

type Pose = { position: number[]; target: number[]; fov: number };
/** Where the view stands, as "Use view for play" writes it into the project. */
async function viewpoint(page: Page) {
  const read = async () => (await saved(page) as Stored & { camera?: Pose }).camera;
  const before = await read();
  await button(page, 'Camera view').click();
  await button(page, 'Use view for play').click();
  await expect.poll(read).not.toEqual(before);
  return (await read())!;
}
const away = ({ position, target }: Pose) => Math.hypot(...position.map((v, i) => v - target[i]));

for (const [starter, name] of [['Empty', 'Cube'], ['Collect', 'Coin 1'], ['Platformer', 'Platform 1'], ['Explore', 'Torii gate']]) {
  test('the picture answers the mouse in ' + starter, async ({ page }) => {
    await open(page);
    await start(page, starter);
    if (starter === 'Empty') {
      await button(page, 'Primitives').click();
      await page.locator('.cards button', { hasText: name }).click();
    }
    // Look at one object from the front, and leave something else selected.
    await button(page, 'Camera view').click();
    await button(page, 'Front').click();
    await row(page, name).click();
    await button(page, 'Frame selection (F)').click();
    await page.locator('.settings').click();
    await expect(page.locator('.tree-list .row.selected')).toHaveCount(0);
    const { x, y } = await middle(page), lead = page.locator('.tree-list .row.lead');
    await page.mouse.click(x, y);
    await expect(lead).toHaveText(name);
    // Drag its red arrow. From the front it points to the right.
    const from = await viewpoint(page), { height } = (await page.locator('canvas.viewport').boundingBox())!;
    const place = async () => (await saved(page)).nodes.find(n => n.name === name)!.position, before = await place();
    // A game with displays is drawn in their frame, which is not as tall as the viewport.
    const frame = page.locator('.hud-preview > div'), tall = await frame.count() ? (await frame.boundingBox())!.height : height;
    const half = away(from) * Math.tan(from.fov * Math.PI / 360);
    const arrow = { x: x + (before[0] - from.target[0]) / half * tall / 2 + height * .08, y: y - (before[1] - from.target[1]) / half * tall / 2 };
    await button(page, 'Move (W)').click();
    await page.mouse.move(arrow.x, arrow.y);
    await page.mouse.down();
    await page.mouse.move(arrow.x + 80, arrow.y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await place())[0]).toBeGreaterThan(before[0] + .1);
    expect((await place()).slice(1)).toEqual(before.slice(1));
    // Turn the view, then zoom.
    await button(page, 'Select (Q)').click();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 120, y, { steps: 5 });
    await page.mouse.up();
    const turned = await viewpoint(page);
    expect(Math.abs(turned.position[0] - from.position[0])).toBeGreaterThan(away(from) * .2);
    expect(away(turned)).toBeCloseTo(away(from), 1);
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(300);
    expect(away(await viewpoint(page))).toBeLessThan(away(turned) * .95);
  });
}

for (const starter of ['Empty', 'Explore']) {
  test('Play and the other tabs give the view back as it was in ' + starter, async ({ page }) => {
    await open(page);
    const shown = page.getByTitle('Camera view');
    async function turned(meanwhile: () => Promise<void>) {
      await start(page, starter);
      if (starter === 'Empty') await page.locator('.cards button', { hasText: 'Fox' }).click();
      const { x, y } = await middle(page);
      await button(page, 'Select (Q)').click();
      await page.mouse.move(x, y - 90);
      await page.mouse.down();
      await page.mouse.move(x + 170, y - 60, { steps: 5 });
      await page.mouse.up();
      await page.mouse.wheel(0, 400);
      const label = await shown.textContent();
      await meanwhile();
      await expect(shown).toHaveText(label!);
      return viewpoint(page);
    }
    const before = await turned(async () => {});
    const after = await turned(async () => {
      await button(page, 'Logic').click();
      await expect(page.getByLabel('Logic graph')).toBeVisible();
      await button(page, 'Scene').click();
      await expect(page.locator('canvas.viewport')).toBeVisible();
      await page.locator('.commands .play').click();
      await expect(page.locator('canvas.viewport')).toHaveCount(0);
      await page.locator('.commands .stop').click();
      await expect(page.locator('canvas.viewport')).toBeVisible();
    });
    for (const key of ['position', 'target'] as const) for (const axis of [0, 1, 2]) expect(after[key][axis], key + axis).toBeCloseTo(before[key][axis], 1);
  });
}

test('the flat ground is drawn, and a gap over it has a way out', async ({ page }) => {
  await open(page);
  await start(page, 'Platformer');
  await button(page, 'Camera view').click();
  await button(page, 'Top').click();
  await page.locator('.settings').click();
  const picture = () => page.locator('canvas.viewport').screenshot();
  const open_ = await picture(), warning = page.locator('.play-warnings'), ground = page.locator('label.field', { hasText: /^Ground/ }).locator('select');
  await expect(warning).toHaveCount(0);
  await page.locator('.inspector summary', { hasText: 'Physics' }).click();
  await ground.selectOption('plane');
  await expect.poll(async () => (await picture()).equals(open_)).toBe(false);
  await warning.getByRole('button').first().click();
  await expect(warning).toContainText('The player cannot fall between Start and Platform 1.');
  await button(page, 'Use open space').click();
  await expect(warning).toHaveCount(0);
  await expect(ground).toHaveValue('none');
  await expect.poll(async () => (await picture()).equals(open_)).toBe(true);
});

test('Ctrl+Z works from a slider, from the script after Play and inside the material editor', async ({ page }) => {
  await open(page);
  await start(page, 'Collect');
  const game = async () => await saved(page) as Stored & { sun: number; code?: string; nodes: { shader?: unknown }[] };
  await page.locator('.settings').click();
  const { sun, code } = await game(), slider = page.getByLabel('Sunlight', { exact: true });
  await slider.focus();
  // Quick changes count as one step. How quick this computer is with five of them is not the question here.
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await game()).sun).toBeGreaterThan(sun);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await game()).sun).toBe(sun);
  await button(page, 'Script').click();
  const text = page.getByLabel('Game script');
  await text.fill('nonsense');
  await expect.poll(async () => (await game()).code).toBe('nonsense');
  await page.locator('.commands .play').click();
  await page.locator('.commands .stop').click();
  await text.click();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await game()).code).toBe(code);
  await expect(text).toHaveValue(code!);
  // Typed text goes back the same way, one edit at a time and not in circles.
  await text.press('Control+End');
  await page.keyboard.type('// more');
  await expect(text).toHaveValue(code + '// more');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect(text).toHaveValue(code + '// more');
  await page.keyboard.press('Control+z');
  await expect(text).toHaveValue(code!);
  await button(page, 'Scene').click();
  await row(page, 'Coin 1').click();
  await button(page, 'Create material nodes').click();
  const count = page.locator('.mat-left .bar > span'), before = await count.textContent(), whole = await game();
  await page.getByLabel('Material preset').selectOption('Glaze');
  await expect(count).not.toHaveText(before!);
  await page.keyboard.press('Control+z');
  await expect(count).toHaveText(before!);
  // The scene behind the dialog keeps its last change.
  expect(await game()).toEqual(whole);
});

test('a damaged sound is refused by name and a good one beside it is kept', async ({ page }) => {
  await open(page);
  await start(page, 'Empty');
  const wav = (broken: boolean) => {
    const file = Buffer.alloc(844);
    file.write('RIFF', 0); file.writeUInt32LE(836, 4); file.write('WAVEfmt ', 8); file.writeUInt32LE(16, 16);
    file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22); file.writeUInt32LE(8000, 24); file.writeUInt32LE(8000, 28); file.writeUInt16LE(1, 32); file.writeUInt16LE(8, 34);
    file.write('data', 36); file.writeUInt32LE(800, 40); file.fill(128, 44);
    if (broken) file.fill(7, 12);
    return file;
  };
  await page.locator('.settings').click();
  await page.getByLabel('Sound files').setInputFiles([{ name: 'broken.wav', mimeType: 'audio/wav', buffer: wav(true) }, { name: 'Coin.wav', mimeType: 'audio/wav', buffer: wav(false) }]);
  await expect(page.locator('.toast[role=alert]')).toContainText('broken.wav is damaged and cannot be played.');
  await expect(page.getByRole('list', { name: 'Sounds' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.locator('.toast[role=alert]')).toContainText('Added Coin.');
});

test('several objects move, copy into another project and come back in one step each', async ({ page }) => {
  await open(page);
  await start(page, 'Collect');
  await row(page, 'Coin 1').click();
  await row(page, 'Coin 3').click({ modifiers: ['Shift'] });
  await expect(page.locator('.tree-list .row.selected')).toHaveCount(3);
  await expect(page.locator('.inspector')).toContainText('3 objects');
  await objects(page).toBeGreaterThan(3);
  const coins = async () => (await saved(page)).nodes.filter(n => /^Coin [1-3]$/.test(n.name)).map(n => n.position);
  const before = await coins();
  await page.locator('canvas.viewport').focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await coins()).filter((p, i) => String(p) !== String(before[i])).length).toBe(3);
  await page.keyboard.press('Control+z');
  await expect.poll(coins).toEqual(before);
  await page.keyboard.press('Control+c');
  await start(page, 'Empty');
  await objects(page).toBe(0);
  await page.locator('canvas.viewport').focus();
  await page.keyboard.press('Control+v');
  await objects(page).toBe(3);
  expect((await saved(page)).nodes.map(n => n.name)).toEqual(['Coin 1', 'Coin 2', 'Coin 3']);
  await page.keyboard.press('Control+z');
  await objects(page).toBe(0);
});

test('Play shows what a script prints and leads to the line of an error', async ({ page }) => {
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await open(page);
  const script = page.getByLabel('Game script', { exact: true });
  const run = async (code: string) => {
    await button(page, 'Script').click();
    await script.fill(code);
    await button(page, 'Play').click();
  };
  await run("let ticks = 0;\nexport function start() {\n  console.log('ready to go');\n}\nexport function update(game) {\n  if (++ticks === 30) game.nobody.wave();\n}\n");
  const pane = page.getByRole('region', { name: 'Console' });
  // The game is still there, for the error came after its first picture.
  await expect(pane.getByRole('button', { name: 'game.js:6' }).first()).toBeVisible({ timeout: 40000 });
  await expect(pane).toContainText('ready to go');
  await expect.poll(() => textIn(page, '#score')).toContain('/ 5');
  await pane.getByRole('button', { name: 'game.js:6' }).first().click();
  await expect(script).toBeFocused();
  await expect(page.locator('.script-fault')).toContainText('Line 6');
  await run('export function start(game) {\n  game.speed = ;\n}\n');
  await page.getByRole('button', { name: 'Open game.js at line 2' }).click({ timeout: 40000 });
  await expect(page.locator('.script-fault')).toContainText('Line 2');
  await page.keyboard.type(' ');
  await expect(page.locator('.script-fault')).toHaveCount(0);
});

for (const [width, height] of [[390, 667], [320, 568], [667, 375]]) {
  test('controls have room for a finger at ' + width + ' by ' + height, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await open(page);
    // Against the screen's own size: a phone's window grows with what sticks out of the page.
    const measure = () => page.evaluate(([screenWidth, screenHeight]) => {
      const shown = [...document.querySelectorAll('button,a[href],input,select,summary')].filter(e => e.checkVisibility());
      const name = (e: Element) => e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent!.trim();
      const small = shown.filter(e => { const { width, height } = (e.closest('label') ?? e).getBoundingClientRect(); return width < 39.5 || height < 39.5; });
      // Lists scroll. Everything else has to be on the screen.
      const cut = shown.filter(e => { const r = e.getBoundingClientRect(); return !e.closest('.cards,.scroll,.tree-list') && (r.right > screenWidth + 1 || r.left < -1 || r.bottom > screenHeight + 1); });
      return { small: small.map(name), cut: cut.map(name), wide: document.documentElement.scrollWidth > screenWidth };
    }, [width, height]);
    expect(await measure()).toEqual({ small: [], cut: [], wide: false });
    for (const panel of ['Scene tree', 'Inspector']) {
      await button(page, panel).tap();
      await expect(button(page, panel)).toHaveAttribute('aria-expanded', 'true');
      expect(await measure(), panel).toEqual({ small: [], cut: [], wide: false });
    }
    await button(page, 'Close panel').tap({ position: { x: 5, y: height / 3 } });
    if (height > 500) {
      await page.locator('.cards button', { hasText: 'Coin' }).tap();
      await expect(page.getByRole('status').filter({ hasText: 'Tap the scene to place Coin' })).toBeVisible();
      const { x, y } = await middle(page);
      await page.touchscreen.tap(x, y);
      await expect(page.getByRole('status').filter({ hasText: 'Tap the scene' })).toHaveCount(0);
      await objects(page).toBe(13);
    }
    await context.close();
  });
}

test('the Explore starter is won on a phone with the controls on the screen', async ({ browser, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'Holds a thumb on the stick through the DevTools protocol.');
  test.setTimeout(180_000);
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await keepShadowRoots(page);
  await open(page);
  await start(page, 'Explore');
  await button(page, 'Script').tap();
  const script = page.getByLabel('Game script', { exact: true });
  // Nothing in the game changes. The test only learns where the fox is.
  await script.fill(await script.inputValue() + `
const place = document.createElement('i');
place.id = 'place';
place.hidden = true;
document.body.appendChild(place);
export function update(game) {
  place.textContent = game.player.position.x.toFixed(2) + ' ' + game.player.position.z.toFixed(2);
}
`);
  const places = async () => (await saved(page)).nodes.filter(n => n.id.startsWith('lantern')).map(n => [n.position[0], n.position[2]]);
  await expect.poll(places).toHaveLength(3);
  const lanterns = await places();
  await button(page, 'Play').tap();
  await expect(page.locator('.player .loading')).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(async () => (await seeIn(page, '#loading'))?.text ?? 'gone', { timeout: 60_000 }).toBe('gone');
  expect(await textIn(page, '#message')).toBe('Move with the left thumb   ·   Drag to look   ·   Tap Use to interact');
  for (const id of ['#use', '#jump']) {
    const key = (await seeIn(page, id))!;
    expect([key.width >= 44, key.height >= 44, key.left >= 0, key.left + key.width <= 390], id).toEqual([true, true, true, true]);
  }

  const cdp = await context.newCDPSession(page);
  const stick = await centreOf(page, '.stick-base');
  const thumb = (type: string, x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x: stick.x + x, y: stick.y + y }] } as Parameters<typeof cdp.send<'Input.dispatchTouchEvent'>>[1]);
  const lit = async () => (await seeIn(page, '#use'))!.className;
  for (const [found, [x, z]] of lanterns.entries()) {
    await expect.poll(lit).toBe('');
    await thumb('touchStart');
    // The view does not turn on its own here, so up on the stick is always the same way.
    await expect.poll(async () => {
      const [px, pz] = (await textIn(page, '#place'))!.split(' ').map(Number), away = Math.hypot(x - px, z - pz);
      if (away > 1.8) await thumb('touchMove', (x - px) / away * 40, (z - pz) / away * 40);
      return away;
    }, { timeout: 60_000, intervals: [80] }).toBeLessThan(1.8);
    await thumb('touchEnd');
    await expect.poll(lit).toBe('ready');
    const use = await centreOf(page, '#use');
    await page.touchscreen.tap(use.x, use.y);
    await expect.poll(() => textIn(page, '.hud-stack[data-at="top-left"]')).toBe('Lanterns ' + (found + 1) + ' / 3');
  }
  await expect.poll(() => textIn(page, '.hud-screen:not([hidden]) h1')).toBe('All lanterns found');
  await page.waitForTimeout(600);
  const again = await centreOf(page, '.hud-screen:not([hidden]) button');
  await page.touchscreen.tap(again.x, again.y);
  await expect.poll(() => textIn(page, '.hud-stack[data-at="top-left"]')).toBe('Lanterns 0 / 3');
  await context.close();
});

test('the keyboard starts at the top and can skip to the scene', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to the scene' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('canvas.viewport')).toBeFocused();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Maple Shrine');
});
