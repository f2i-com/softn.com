import { test, expect, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { keepShadowRoots, textIn } from '../helpers/container';
import { readFileSync } from 'node:fs';
import { needs3D } from '../helpers/graphics';

const games: { id: string; file: string }[] = JSON.parse(readFileSync(new URL('../../examples/game-studio/starters.json', import.meta.url), 'utf8'));

/** The page opens at its top and then glides to the games. A card pressed on the way has moved on by the time the button is let go. */
const atRest = (page: Page) => expect.poll(async () => {
  const at = () => page.evaluate(() => scrollY);
  const before = await at();
  await page.waitForTimeout(300);
  return before > 0 && (await at()) === before;
}).toBe(true);

test('the landing page moves the footage of the game pointed at, without starting it', async ({ page, request }) => {
  const fetched: string[] = [];
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (/\.softn$|\/extensions\/catalogue\.json$|\/(?:container|backend)-worker[^/]*\.js$/.test(path)) fetched.push(path);
  });
  await page.goto('/');
  expect(fetched).toEqual([]);
  await page.goto('/#games');
  await atRest(page);
  await expect(page.locator('#games')).toBeInViewport();
  const cards = page.locator('#games article');
  await expect(cards).toHaveCount(games.length);
  const clips = cards.locator('video');
  await expect(clips).toHaveCount(games.length);
  await expect(page.locator('#games video[src]')).toHaveCount(0);
  let source: string | null = null;
  for (const card of await cards.all()) {
    const name = await card.getByRole('heading').innerText();
    // Play; the editors and the file are behind "Change it".
    await expect(card.getByRole('link')).toHaveCount(1);
    await card.getByText('Change it', { exact: true }).click();
    const bundle = (await card.getByRole('link', { name: /^Download The game/ }).getAttribute('href'))!;
    const image = card.locator('img'), clip = card.locator('video');
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate(i => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    // The keyboard is on its menu, and the pointer may be as well.
    await expect.poll(() => clip.evaluate(el => {
      const video = el as HTMLVideoElement;
      return video.muted && video.loop && !video.paused && video.currentTime > 0;
    }), name).toBe(true);
    expect(await clips.evaluateAll(items => items.filter(el => !(el as HTMLVideoElement).paused).length)).toBe(1);
    const archive = await request.get(bundle);
    expect(archive.ok()).toBe(true);
    const files = unzipSync(await archive.body());
    expect(JSON.parse(new TextDecoder().decode(files['scene.json'])).name).toBe(name);
    for (const [label, path] of [['Play ' + name, '/web/'], [/^With AI/, '/studio/'], [/^By hand/, '/builder/']] as const) {
      const url = new URL((await card.getByRole('link', { name: label }).getAttribute('href'))!, page.url());
      expect(url.pathname).toBe(path);
      expect(url.searchParams.get('open')).toBe(bundle);
    }
    if (bundle.endsWith('/Skybound.softn')) source = await card.getByRole('link', { name: /^Download its project/ }).getAttribute('href');
    await page.keyboard.press('Escape');
    await expect(card.getByRole('link', { name: /^With AI/ })).toHaveCount(0);
  }
  expect(source).toBe('/examples/Skybound-Source.zip');
  const projects = unzipSync(await (await request.get(source!)).body());
  expect(projects['skybound/projects/Driftwood.game.json']).toBeDefined();
  expect(projects['skybound/projects/Bellspire.game.json']).toBeDefined();
  expect(Object.keys(projects).some(name => name.endsWith('.db'))).toBe(false);
  // Away from the games nothing moves.
  await page.mouse.move(2, 2);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect.poll(() => clips.evaluateAll(items => items.every(el => (el as HTMLVideoElement).paused))).toBe(true);
  expect(fetched.filter(path => games.some(({ file }) => path.includes(file)))).toEqual([]);
});

test('reduced motion leaves previews and demos still until requested', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const bundles: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('.softn')) bundles.push(request.url());
  });
  await page.goto('/#games');
  await atRest(page);
  await expect(page.locator('#games')).toBeInViewport();
  await page.getByRole('link', { name: 'Play Offshore', exact: true }).focus();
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
  await atRest(page);
  await page.locator('#game-parcel-express').getByText('Change it', { exact: true }).click();
  await page.locator('#game-parcel-express').getByRole('link', { name: /^In 3D/ }).click();
  // Its models and sounds are made here, which takes a few seconds.
  await expect(button('Project menu')).toContainText('Parcel Express', { timeout: 60000 });
  await button('Script').click();
  await source.fill('// my edited shift');
  await expect(page.locator('.save-state')).toContainText('Example draft saved');
  await page.reload();
  await button('Script').click({ timeout: 60000 });
  await expect(source).toHaveValue('// my edited shift');
  await button('Project menu').click();
  await button('Reset example').click();
  await button('Script').click();
  await expect(source).toHaveValue(/parcel-express/);
  await button('Project menu').click();
  await page.getByRole('link', { name: 'My workspace' }).click();
  await button('Script').click();
  await expect(source).toHaveValue('// original workspace');
});

test('play a game, return to its card and open the same game in Agent', async ({ page }) => {
  test.setTimeout(180000);
  await keepShadowRoots(page);
  await page.goto('/#games');
  await atRest(page);
  await needs3D(page);
  await page.getByRole('link', { name: 'Play Parcel Express', exact: true }).click();
  await expect.poll(() => textIn(page, '#parcels'), { timeout: 60000 }).toContain('Parcel Express');
  await page.locator('.softn-frame-close').first().click();
  await expect(page).toHaveURL(/\/#game-parcel-express$/);
  await expect(page.locator('#game-parcel-express')).toBeInViewport();
  await page.locator('#game-parcel-express').getByText('Change it', { exact: true }).click();
  await page.locator('#game-parcel-express').getByRole('link', { name: /^With AI/ }).click();
  await page.getByRole('button', { name: 'Open Game Studio', exact: true }).click();
  await expect(page.frameLocator('[title="Game Studio editor"]').getByRole('button', { name: 'Project menu' })).toContainText('Parcel Express', { timeout: 60000 });
});

test('links to a game that the front page had still lead to the games and open it', async ({ page }) => {
  await page.goto('/#game-amber-run');
  await expect(page.locator('#games-heading')).toBeInViewport();
  await page.goto('/studio/?open=/examples/Amber-Run.softn');
  await page.getByRole('button', { name: 'Open Game Studio', exact: true }).click();
  const embedded = page.frameLocator('[title="Game Studio editor"]');
  await expect(embedded.getByRole('button', { name: 'Project menu' })).toContainText('Amber Run');
  await embedded.getByRole('button', { name: 'Backend', exact: true }).click();
  await expect(embedded.getByLabel('Backend handler')).toBeVisible();
});

test('a saved Game Studio project opens from the homepage file picker without uploading', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/?example=maple-shrine');
  await needs3D(page);
  const menu = page.getByRole('button', { name: 'Project menu' });
  await menu.click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Save project/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.game\.json$/);
  await page.getByRole('link', { name: 'SoftN home' }).click();
  await expect(page).toHaveURL(/:\d+\/$/);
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
