import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { expect, type Page } from '@playwright/test';
import { test } from '../helpers/offlineSite';
import { clickIn, keepShadowRoots, openBundle, seeIn, textIn } from '../helpers/container';
import { cachedWasm, fullEngine, liteEngine, requestedWasm } from '../helpers/engines';
import { openSmallAppInAgent } from '../helpers/agentStart';
import { builderDownload, createSmallApp, openCreateDialog } from '../helpers/editors';
import { savedApp } from '../helpers/library';

for (const [width, height] of [[1440, 1000], [390, 760], [568, 320]]) {
  test(`Builder keeps the create dialog steady across project types at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/builder/');
    await openCreateDialog(page);
    const dialog = page.getByRole('dialog', { name: /^Create a new (app|game)$/ });
    await expect(dialog.getByRole('radio', { name: 'Web starter' })).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    const frame = () => dialog.evaluate(el => {
      const { top, height } = el.getBoundingClientRect();
      return [top, height, el.querySelector('footer')!.getBoundingClientRect().top];
    });
    const initial = await frame();
    await expect(dialog).toBeInViewport({ ratio: 1 });
    // There and back: from the last, one browser's own radio buttons go round to the first and WebKit's stay.
    for (const [key, name] of [['ArrowRight', 'Web layout'], ['ArrowRight', 'Classic SoftN'], ['ArrowRight', 'Game Studio'],
      ['ArrowLeft', 'Classic SoftN'], ['ArrowLeft', 'Web layout'], ['ArrowLeft', 'Web starter']]) {
      await page.keyboard.press(key);
      await expect(dialog.getByRole('radio', { name, exact: true })).toBeChecked();
      expect(await frame()).toEqual(initial);
    }
    // Adding more fields and scrolling to them must leave both actions in reach.
    await dialog.getByRole('button', { name: /^Ratio Bar/ }).click();
    await dialog.getByText('Description and theme').click();
    await dialog.getByRole('textbox', { name: /Description/ }).fill('New project');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: 'Create app' })).toBeInViewport({ ratio: 1 });
    expect(await frame()).toEqual(initial);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}

async function increment(page: Page, from: number, step = 1) {
  const value = () => textIn(page, '#value');
  await expect.poll(value, { timeout: 60_000 }).toBe(String(from));
  await expect(page.locator('.softn-runner-loading')).toBeHidden();
  await clickIn(page, '#increment');
  await expect.poll(value).toBe(String(from + step));
}

// Change the actual component handler and the stylesheet, using the same controls
// a creator uses. A build artifact or stale preview would still advance by one.
async function editStarter(page: Page, editor: string) {
  const studio = editor === 'studio';
  await page.getByRole('button', { name: 'Code', exact: true }).click();
  const script = page.getByRole('textbox', { name: 'Edit app.js', exact: true });
  const original = await script.inputValue();
  const source = original.replace(' + 1)', ' + 3)');
  expect(source).not.toBe(original);
  await script.fill(source);
  if (studio) {
    // The preview runs beside the code, and starts again with what was saved.
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => textIn(page, '#value')).toBe('0');
    // A file that was opened starts on the AI panel; its files are one press away on the rail.
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.getByRole('treeitem', { name: /^styles\.css,/ }).click();
  } else {
    await page.getByRole('tab', { name: /styles\.css/ }).click();
  }
  const styles = page.getByRole('textbox', { name: 'Edit styles.css', exact: true });
  const css = (await styles.inputValue()) + '\n#value { color: rgb(16, 123, 91); }\n';
  await styles.fill(css);
  await page.getByRole('button', { name: studio ? 'Save' : 'Preview', exact: true }).click();
  return { source, css };
}

for (const editor of ['studio', 'builder']) {
  for (const [framework, name] of [['Vanilla JS', 'Trail log'], ['React', 'Practice set'], ['Vue', 'Reading log']] as const) {
    test(`${editor} edits a ${framework} starter's source and previews the same app offline in Runtime`, async ({ page, browser, request, offlineSite }, testInfo) => {
      test.setTimeout(150_000);
      await keepShadowRoots(page);
      const scope = offlineSite.origin + '/' + editor + '/';
      const sw = await (await request.get(scope + 'sw.js')).text();
      const config = JSON.parse(/^self\.__SOFTN_SW__=(.+);$/m.exec(sw)![1]);
      const compilers = (Object.values(config.sourceCompilers).flat() as string[]).map(url => new URL(url, scope).pathname);
      await page.goto(scope);
      if (editor === 'studio') {
        await openSmallAppInAgent(page, framework);
      } else {
        await createSmallApp(page, framework);
      }
      await increment(page, 0);
      const { source, css } = await editStarter(page, editor);
      const color = (target: Page) => seeIn(target, '#value').then((el) => el?.color);
      await expect.poll(() => color(page)).toBe('rgb(16, 123, 91)');
      await increment(page, 0, 3);
      const exportButton = editor === 'studio' ? page.getByRole('button', { name: 'Download .softn', exact: true }) : await builderDownload(page);
      const [download] = await Promise.all([page.waitForEvent('download'), exportButton.click()]);
      const file = testInfo.outputPath('starter.softn');
      await download.saveAs(file);
      const archive = await readFile(file);
      const files = unzipSync(new Uint8Array(archive));
      expect(strFromU8(files['app.js'])).toBe(source);
      expect(strFromU8(files['styles.css'])).toBe(css);
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      expect(compilers.filter(path => offlineSite.requestedPaths.has(path))).toEqual([]);

      // Give the recipient a clean browser. An editor's installed service
      // worker, storage or precached vendor files cannot help this Runtime.
      const recipient = await browser.newContext({ baseURL: offlineSite.origin });
      try {
        const wasm = requestedWasm(recipient);
        const runtime = await recipient.newPage();
        await keepShadowRoots(runtime);
        await openBundle(runtime, download.suggestedFilename(), archive);
        await increment(runtime, 0, 3);
        await runtime.locator('.softn-frame-home').first().click();
        const card = savedApp(runtime, name);
        await expect(card.offline).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
        await expect(card.offline).toHaveAttribute('title', /Saved with it: .*Lite JavaScript/);
        const engines = (await cachedWasm(runtime)).filter(path => /\/zipp[-_]/.test(path));
        expect(engines).toEqual([expect.stringMatching(liteEngine)]);

        offlineSite.disconnect();
        await runtime.reload();
        await card.open.click();
        await expect.poll(() => color(runtime), { timeout: 60_000 }).toBe('rgb(16, 123, 91)');
        await increment(runtime, 3, 3);
        expect([...wasm].filter(path => fullEngine.test(path))).toEqual([]);
      } finally {
        await recipient.close();
      }
    });
  }
}
