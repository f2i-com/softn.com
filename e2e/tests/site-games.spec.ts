import { test, expect } from '@playwright/test';
import { unzipSync } from 'fflate';
import { keepShadowRoots, textIn } from '../helpers/container';

test('the landing page loops silent game footage without starting the games', async ({ page, request }) => {
  const fetched: string[] = [];
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (/\.softn$|\/extensions\/catalogue\.json$|\/(?:container|backend)-worker[^/]*\.js$/.test(path)) fetched.push(path);
  });
  await page.goto('/');
  expect(fetched).toEqual([]);
  await page.goto('/#games');
  await expect(page.locator('#games')).toBeInViewport();
  const cards = page.locator('#games article');
  await expect(cards).toHaveCount(4);
  let source: string | null = null;
  for (const card of await cards.all()) {
    const name = await card.getByRole('heading').innerText();
    // Play, and the file; the editors are behind "Change it".
    await expect(card.getByRole('link', { name: /^(With AI|By hand|In 3D)/ })).toHaveCount(0);
    await card.getByText('Change it', { exact: true }).click();
    const bundle = (await card.getByRole('link', { name: 'Download ' + name, exact: true }).getAttribute('href'))!;
    const image = card.locator('img');
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate(i => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const archive = await request.get(bundle);
    expect(archive.ok()).toBe(true);
    const files = unzipSync(await archive.body());
    expect(JSON.parse(new TextDecoder().decode(files['scene.json'])).name).toBe(name);
    for (const [label, path] of [['Play ' + name, '/web/'], [/^With AI/, '/studio/'], [/^By hand/, '/builder/']] as const) {
      const url = new URL((await card.getByRole('link', { name: label }).getAttribute('href'))!, page.url());
      expect(url.pathname).toBe(path);
      expect(url.searchParams.get('open')).toBe(bundle);
    }
    if (bundle.endsWith('/Skybound.softn')) source = await card.getByRole('link', { name: 'Download its project', exact: true }).getAttribute('href');
    await page.keyboard.press('Escape');
    await expect(card.getByRole('link', { name: /^With AI/ })).toHaveCount(0);
  }
  expect(source).toBe('/examples/Skybound-Source.zip');
  const projects = unzipSync(await (await request.get(source!)).body());
  expect(projects['skybound/projects/Driftwood.game.json']).toBeDefined();
  expect(projects['skybound/projects/Bellspire.game.json']).toBeDefined();
  expect(Object.keys(projects).some(name => name.endsWith('.db'))).toBe(false);
  const clips = cards.locator('video');
  await expect(clips).toHaveCount(4);
  await expect.poll(() => clips.evaluateAll(items => items.every(el => {
    const video = el as HTMLVideoElement;
    return video.muted && video.loop && !video.paused && video.currentTime > 0;
  }))).toBe(true);
  await page.getByRole('button', { name: 'Pause previews' }).click();
  await expect.poll(() => clips.evaluateAll(items => items.every(el => (el as HTMLVideoElement).paused))).toBe(true);
  await page.getByRole('button', { name: 'Resume previews' }).click();
  await expect.poll(() => clips.first().evaluate(el => (el as HTMLVideoElement).paused)).toBe(false);
  expect(fetched.filter(path => /Maple-Shrine|Amber-Run|Manta-School|Skybound/.test(path))).toEqual([]);
});

test('reduced motion leaves previews and demos still until requested', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const bundles: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('.softn')) bundles.push(request.url());
  });
  await page.goto('/#games');
  await expect(page.locator('#games')).toBeInViewport();
  await expect(page.locator('#games').getByRole('button', { name: 'Resume previews' })).toBeVisible();
  await expect(page.locator('#games video[src]')).toHaveCount(0);
  // Even an address that names a demo, which starts it for everybody else.
  await page.goto('/runtimes?flash=vector-clock#flash-showcase');
  for (const id of ['flash-showcase', 'office-bi-showcase', 'native-apps-showcase']) {
    await page.locator('#' + id + ' .demo-stage').scrollIntoViewIfNeeded();
    await expect(page.locator('#' + id).getByRole('button', { name: /^Play / })).toBeVisible();
  }
  expect(bundles).toEqual([]);
});

test('a game starter reopens its own edits and leaves the main workspace intact', async ({ page }) => {
  await page.goto('/game/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const source = page.getByLabel('Game script', { exact: true });
  await button('Script').click();
  await source.fill('// original workspace');
  await page.goto('/#games');
  await page.locator('#game-amber-run').getByText('Change it', { exact: true }).click();
  await page.locator('#game-amber-run').getByRole('link', { name: /^In 3D/ }).click();
  await expect(button('Project menu')).toContainText('Amber Run');
  await button('Backend').click();
  await expect(page.getByLabel('Backend handler')).toBeVisible();
  await button('Script').click();
  await source.fill('// my edited race');
  await page.reload();
  await button('Script').click();
  await expect(source).toHaveValue('// my edited race');
  await button('Project menu').click();
  await button('Reset example').click();
  await button('Script').click();
  await expect(source).toHaveValue(/Collect five coins/);
  await button('Project menu').click();
  await page.getByRole('link', { name: 'My workspace' }).click();
  await button('Script').click();
  await expect(source).toHaveValue('// original workspace');
});

test('play a game, return to its card and open the same game in Agent', async ({ page }) => {
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await page.goto('/#games');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  await page.getByRole('link', { name: 'Play Amber Run', exact: true }).click();
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toContain('Collect five coins');
  await page.locator('.softn-frame-close').first().click();
  await expect(page).toHaveURL(/\/#game-amber-run$/);
  await expect(page.locator('#game-amber-run')).toBeInViewport();
  await page.locator('#game-amber-run').getByText('Change it', { exact: true }).click();
  await page.locator('#game-amber-run').getByRole('link', { name: /^With AI/ }).click();
  await page.getByRole('button', { name: 'Open Game Studio', exact: true }).click();
  const embedded = page.frameLocator('[title="Game Studio editor"]');
  await expect(embedded.getByRole('button', { name: 'Project menu' })).toContainText('Amber Run');
  await embedded.getByRole('button', { name: 'Backend', exact: true }).click();
  await expect(embedded.getByLabel('Backend handler')).toBeVisible();
});

test('a saved Game Studio project opens from the homepage file picker without uploading', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/?example=maple-shrine');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  const menu = page.getByRole('button', { name: 'Project menu' });
  await menu.click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Save project/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.game\.json$/);
  await menu.click();
  await page.getByRole('link', { name: 'SoftN home' }).click();
  await expect(page).toHaveURL(/\/#games$/);
  await page.setViewportSize({ width: 390, height: 844 });
  const posts: string[] = [];
  page.on('request', req => { if (req.method() === 'POST') posts.push(req.url()); });
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a file', exact: true }).click();
  await (await picker).setFiles({
    name: file.suggestedFilename(), mimeType: 'application/json',
    buffer: await (await import('node:fs/promises')).readFile(await file.path()),
  });
  // Reading the file and staging the handoff both happen before navigation.
  await page.waitForURL(url => url.pathname.startsWith('/web/'));
  await expect.poll(() => textIn(page, '#score'), { timeout: 30000 }).toContain('0 / 5');
  expect(posts).toEqual([]);
});
