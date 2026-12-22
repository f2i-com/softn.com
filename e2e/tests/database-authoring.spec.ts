import { readFile } from 'node:fs/promises';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { openSmallAppInAgent } from '../helpers/agentStart';
import { BUILDER_OPEN, builderDownload } from '../helpers/editors';
import { test } from '../helpers/offlineSite';
import { clickIn, keepShadowRoots, openBundle, textIn } from '../helpers/container';
import { cachedWasm, liteEngine } from '../helpers/engines';
import { savedApp } from '../helpers/library';

/** Choose from "+ Add", at the head of Agent's Files panel. */
async function addToProject(page: Page, item: string) {
  await page.getByRole('button', { name: 'Add to the project', exact: true }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

async function exportFiles(page: Page, info: TestInfo, editor: 'Agent' | 'Builder') {
  const button = editor === 'Agent' ? page.getByRole('button', { name: 'Download .softn', exact: true }) : await builderDownload(page);
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const path = info.outputPath(editor + '.softn');
  await download.saveAs(path);
  const files = unzipSync(new Uint8Array(await readFile(path)));
  return { path, read: (name: string) => strFromU8(files[name]), manifest: JSON.parse(strFromU8(files['manifest.json'])) };
}

for (const theme of ['dark', 'light'] as const) {
  test(`Agent database designer keeps a solid surface and visible actions in ${theme} mode`, async ({ page }) => {
    await page.setViewportSize(theme === 'light' ? { width: 390, height: 580 } : { width: 1280, height: 720 });
    await page.addInitScript((choice) => localStorage.setItem('softn.site.theme', choice), theme);
    await page.goto('/studio/');
    await openSmallAppInAgent(page, 'Vanilla JS');
    const files = page.getByRole('button', { name: 'Files', exact: true });
    await files.waitFor();
    const open = page.getByRole('button', { name: 'Add to the project', exact: true });
    if (!await open.isVisible()) await files.click();
    await addToProject(page, 'Table');
    const dialog = page.getByRole('dialog', { name: 'Add a table' });
    const create = dialog.getByRole('button', { name: 'Add list' });
    await expect(dialog).toHaveCSS('background-color', /^rgb\(/);
    await expect(create).toHaveCSS('color', /^rgb\(/);
    await expect(dialog.getByLabel('List name')).toBeFocused();
    // The first one is filled in, to be changed.
    await expect(dialog.getByLabel('Field 3 name')).toHaveValue('done');
    const add = dialog.getByRole('button', { name: 'Add field' });
    for (let i = 4; i <= 9; i++) {
      await add.click();
      await expect(dialog.getByLabel(`Field ${i} name`, { exact: true })).toBeFocused();
    }
    await expect(create).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('heading', { name: 'Add a table' })).toBeInViewport({ ratio: 1 });
    await dialog.getByRole('button', { name: 'Remove field 9' }).click();
    await expect(dialog.getByLabel('Field 8 name')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
  });
}

test('design local and shared data in Agent, then edit the same private API in Builder', async ({ page }, info) => {
  await page.goto('/studio/');
  await openSmallAppInAgent(page, 'Vanilla JS');
  const filesPanel = page.getByRole('button', { name: 'Files', exact: true });
  if (await filesPanel.getAttribute('aria-pressed') !== 'true') await filesPanel.click();
  for (const target of ['local', 'formlogic'] as const) {
    await addToProject(page, 'Table');
    const designer = page.getByRole('dialog', { name: 'Add a table' });
    await designer.getByLabel('Keep it').selectOption(target);
    await designer.getByLabel(target === 'local' ? 'List name' : 'Table name').fill('notes');
    await designer.getByLabel('Field 1 name').fill('title');
    await designer.getByLabel('Field 1 required').check();
    await designer.getByRole('button', { name: target === 'local' ? 'Add list' : 'Add table' }).click();
    await expect(designer).toHaveCount(0);
  }
  await addToProject(page, 'FormLogic tables and API');
  let api = page.getByRole('dialog', { name: 'FormLogic backend' });
  await api.getByRole('button', { name: 'Add route' }).click();
  await api.getByLabel('Path', { exact: true }).fill('/api/notes');
  await api.getByLabel('Handler', { exact: true }).fill('listNotes');
  await api.getByLabel('Handler', { exact: true }).press('Enter');
  await expect(api.getByRole('button', { name: 'Add route' })).toBeFocused();
  const source = api.getByRole('textbox', { name: /handler source/i });
  const handler = (await source.inputValue()).replace('status: 501, body: { error: "Handler not implemented" }', 'status: 200, body: { notes: softn.sql.query("SELECT id, title FROM notes", []) }');
  await source.fill(handler);
  await api.getByRole('button', { name: 'Save backend' }).click();
  const studio = await exportFiles(page, info, 'Agent');
  expect(studio.manifest.files.xdb).toContain('xdb/notes.xdb');
  expect(JSON.parse(studio.read('xdb/notes.xdb')).schema.fields[0]).toMatchObject({ name: 'title', required: true });
  const migration = studio.manifest.server.database.migrations[0];
  expect(studio.read(migration)).toContain('"title" TEXT NOT NULL');
  expect(studio.manifest.server.routes).toContainEqual(expect.objectContaining({ handler: 'listNotes', path: '/api/notes' }));

  await page.goto('/builder/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: BUILDER_OPEN }).click();
  await (await chooser).setFiles(studio.path);
  await page.getByRole('button', { name: 'Add to the project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'FormLogic tables and API', exact: true }).click();
  api = page.getByRole('dialog', { name: 'FormLogic backend' });
  const imported = api.getByRole('textbox', { name: /handler source/i });
  await expect(imported).toHaveValue(handler);
  const changed = handler.replace('SELECT id, title FROM notes', 'SELECT title FROM notes ORDER BY id');
  await imported.fill(changed);
  await api.getByRole('button', { name: 'Save backend' }).click();
  const builder = await exportFiles(page, info, 'Builder');
  expect(builder.read(builder.manifest.server.entry)).toBe(changed);
  expect(builder.read(migration)).toBe(studio.read(migration));
  expect(builder.read('xdb/notes.xdb')).toBe(studio.read('xdb/notes.xdb'));
});

test('an app with no data is given a list and a database from the Data tab, in the words Builder uses', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/studio/');
  await openSmallAppInAgent(page, 'Vanilla JS');
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'This app keeps no data yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Add a list', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Add a list' }).getByLabel('List name')).toHaveValue('tasks');
  await page.keyboard.press('Enter');
  const kinds = page.getByRole('group', { name: 'Kind of data' });
  await expect(kinds.getByRole('button')).toHaveText(['Lists (1)', 'Database']);
  await kinds.getByRole('button', { name: 'Database' }).click();
  await page.getByRole('button', { name: 'Add a database', exact: true }).click();
  await expect(page.getByLabel('New table name')).toHaveValue('tasks', { timeout: 60_000 });
  await expect(page.getByLabel('New table name')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Browse' })).toHaveAttribute('aria-selected', 'true');
  await expect(kinds.getByRole('button')).toHaveText(['Lists (1)', 'Database (1)']);

  await page.goto('/builder/?open=%2Fexamples%2FFieldnotes.softn');
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(kinds.getByRole('button')).toHaveText(['Lists (1)', 'Database']);
});

for (const [framework, app] of [['Vanilla JS', 'Trail log'], ['React', 'Practice set'], ['Vue', 'Reading log']] as const) {
  test(`${framework} reads and updates its local database in a reopened offline Runtime`, async ({ browser, page, offlineSite }, info) => {
    test.setTimeout(120_000);
    await page.goto(offlineSite.origin + '/studio/');
    await openSmallAppInAgent(page, framework);
    await page.getByRole('button', { name: 'Code', exact: true }).click();
    const script = page.getByRole('textbox', { name: 'Edit app.js', exact: true });
    const original = await script.inputValue();
    // Keep each starter's own layout and framework rendering. Store its counter as one XDB row.
    const client = original.replace(/localStorage\.getItem\('[a-z]+'\)/, "db.get('stats', 'counter')?.data.value")
      .replace(/localStorage\.setItem\('[a-z]+', String\((\w+)\)\)/, 'saveCounter($1)');
    expect(client).not.toContain('localStorage.');
    await script.fill(`import { db } from 'softn:db';
function saveCounter(value) {
  if (db.get('stats', 'counter')) db.update('counter', { value });
  else db.create('stats', { id: 'counter', value });
}
${client}`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const owner = await exportFiles(page, info, 'Agent');
    const recipient = await browser.newContext({ baseURL: offlineSite.origin });
    try {
      const runtime = await recipient.newPage();
      await keepShadowRoots(runtime);
      await openBundle(runtime, app + '.softn', await readFile(owner.path));
      const value = () => textIn(runtime, '#value');
      const home = runtime.locator('.softn-frame-home').first();
      const card = savedApp(runtime, app);
      await expect.poll(value, { timeout: 60_000 }).toBe('0');
      await clickIn(runtime, '#increment');
      await expect.poll(value).toBe('1');
      await home.click();
      await expect(card.offline).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
      await expect(card.offline).toHaveAttribute('title', /Saved with it: .*Lite JavaScript/);
      offlineSite.disconnect();
      await runtime.reload();
      await card.open.click();
      await expect.poll(value).toBe('1');
      await clickIn(runtime, '#increment');
      await expect.poll(value).toBe('2');
      await home.click();
      await runtime.reload();
      await card.open.click();
      await expect.poll(value).toBe('2');
      expect((await cachedWasm(runtime)).filter(path => /\/zipp[-_]/.test(path))).toEqual([expect.stringMatching(liteEngine)]);
    } finally { await recipient.close(); }
  });
}
