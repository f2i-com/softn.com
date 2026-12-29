import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { openBriefFold } from '../helpers/agentStart';
import { clickButtonIn, keepShadowRoots, placesIn, seeIn, textIn } from '../helpers/container';
import { BUILDER_OPEN, openCreateDialog } from '../helpers/editors';

// The combined site must include both visual designers and signed player packs.
test.skip(process.env.SOFTN_E2E_EDITORS !== '1', 'Requires Flash Studio and .NET Visual Studio with their ZIPP packs');

const compileTimeout = 180_000;
const script = 'trace("Edited in SoftN Builder");';

async function openTab(page: Page, link: Locator) {
  await expect(link).toBeVisible({ timeout: compileTimeout });
  const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
  await tab.waitForLoadState('domcontentloaded');
  expect(await tab.evaluate(() => window.opener === null)).toBe(true);
  return tab;
}

async function exportBundle(page: Page, button: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: compileTimeout }), button.click()]);
  expect(file.suggestedFilename()).toMatch(/\.softn$/);
  return unzipSync(await readFile(await file.path()));
}

async function verifyPlayer(page: Page, flash: boolean, counterButton = 'Increment (+1)') {
  await expect(page).toHaveURL(/\/web\//);
  const selector = flash ? 'canvas' : '.wf-label';
  await expect.poll(async () => (await seeIn(page, selector))?.width ?? 0, { timeout: 60_000 }).toBeGreaterThan(0);
  await expect(page.locator('.softn-runner-boot')).toHaveCount(0);
  if (!flash) {
    await expect.poll(() => textIn(page, '.wf-label')).toBe('Count: 0');
    await clickButtonIn(page, counterButton);
    await expect.poll(() => textIn(page, '.wf-label')).toBe('Count: 1');
  }
  await page.close();
}

test('a program runs at its own size in .NET Visual Studio', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.goto('/editors/mqvb/');
  await page.getByRole('button', { name: 'Launch Analytics Studio' }).click();
  await page.getByTitle(/^Build & Run/).click();
  await expect(page.locator('.wf-window')).toBeVisible({ timeout: 60_000 });
  // The preview and the window in it made each other smaller, to half the size.
  await expect.poll(async () => (await placesIn(page, '.wf-window')).length).toBe(1);
  expect((await page.locator('.wf-window').boundingBox())?.width).toBe(642);
});

test('Builder restores a local draft and reopens editable files without dropping other assets', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/builder/');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await openCreateDialog(page);
  await page.getByText('Older formats: Flash and .NET', { exact: true }).click();
  await click('New Flash Studio ActionScript 3');
  const dialog = page.getByRole('dialog', { name: 'Flash Studio', exact: true });
  const download = dialog.getByRole('button', { name: 'Download .softn' });
  await expect(download).toBeEnabled({ timeout: 45_000 });
  const frame = dialog.frameLocator('iframe');
  const actions = frame.getByText('Actions (F9)', { exact: true }).first();
  await actions.click();
  const code = frame.locator('textarea').first();
  await code.fill(script);
  await expect(dialog.getByRole('status')).toHaveText('Draft saved');
  await page.reload();
  await openCreateDialog(page);
  await page.getByText('Older formats: Flash and .NET', { exact: true }).click();
  await page.getByText('Designer drafts (1)').click();
  await page.getByRole('button', { name: /My animation · ActionScript 3/ }).click();
  await expect(download).toBeEnabled({ timeout: 45_000 });
  await actions.click();
  await expect(code).toHaveValue(script);
  const entries = await exportBundle(page, download);
  entries['assets/note.txt'] = strToU8('Keep this file');
  await dialog.getByRole('button', { name: /Builder$/ }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: BUILDER_OPEN }).click();
  await (await chooser).setFiles({ name: 'Test.softn', mimeType: 'application/zip', buffer: Buffer.from(zipSync(entries)) });
  await expect(download).toBeEnabled({ timeout: 45_000 });
  await actions.click();
  await expect(code).toHaveValue(script);
  const reopened = await exportBundle(page, download);
  expect(strFromU8(reopened['assets/note.txt'])).toBe('Keep this file');
});

// Only the provider is scripted. Agent must read the starter, call the installed
// compilers, commit source and executable together, and prepare the real player.
for (const [editor, language, label] of [
  ['flash', 'as2', 'Flash Studio'],
  ['mqvb', 'vb', '.NET Visual Studio'],
]) {
  test(`scripted Agent creates, inspects, edits and runs a ${label} ${language} app`, async ({ page, context }) => {
    test.setTimeout(300_000);
    await keepShadowRoots(context);
    const flash = editor === 'flash';
    const endpoint = 'http://127.0.0.1:18001';
    const model = 'designer-test';
    const name = flash ? 'Flash Demo' : 'Counter Demo';
    const revised = flash ? 'trace("Agent timeline");' : 'Increase total';
    const path = flash ? '/scenes/0/layers/0/keyframes/0/script' : '/forms/0/controls/1/text';
    const starter = ['manifest.json', 'permission.json', 'assets/icon.svg', 'styles.css', 'index.html', 'main.js'];
    const calls = [
      ...starter.map(path => ['read_file', { path }] as const),
      ['create_designer_project', { editor, language, name }],
      ['inspect_designer_project', {}],
      ['edit_designer_project', { changes: [{ path, valueJson: JSON.stringify(revised) }] }],
      ['inspect_designer_project', {}],
      ['finish', { summary: 'Ready to run.', preparePlayer: true }],
    ] as const;
    const results: string[] = [];
    let turn = 0;
    await page.route(endpoint + '/**', async route => {
      const request = route.request();
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (request.url().endsWith('/models')) return route.fulfill({ headers, json: { data: [{ id: model }] } });
      const latest = request.postDataJSON().messages.at(-1);
      if (latest.role === 'tool') results.push(latest.content);
      const call = calls[turn++];
      if (!call) return route.fulfill({ status: 400, headers, json: { error: 'Unexpected extra model turn' } });
      const tool = { index: 0, id: 'call_' + turn, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } };
      const chunks = [
        { index: 0, delta: { role: 'assistant', tool_calls: [tool] }, finish_reason: null },
        { index: 0, delta: {}, finish_reason: 'tool_calls' },
      ];
      await route.fulfill({ headers, contentType: 'text/event-stream',
        body: chunks.map(choice => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n').join('') + 'data: [DONE]\n\n' });
    });
    const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
    await page.goto('/studio/');
    // Pressed with no AI connected: the build waits for one, and begins when it is saved.
    await page.getByRole('textbox', { name: 'What do you want to make?', exact: true }).fill(`Build an app with ${label} using ${language}.`);
    await click('More choices');
    await openBriefFold(page);
    await page.locator('#brief-app-name').fill(name);
    await click('Connect AI and build');
    await page.getByText('Local model', { exact: true }).first().click();
    await page.getByText('LM Studio', { exact: true }).first().click();
    await page.getByLabel('Server address', { exact: true }).fill(endpoint);
    await click('Connect');
    await page.getByText(model, { exact: true }).first().click();
    await click('Save and build');
    await expect.poll(() => turn, { timeout: compileTimeout }).toBeGreaterThanOrEqual(calls.length);
    const [created, inspected, edited, checked] = results.slice(starter.length);
    expect(created).toContain('saved the editable source');
    expect(inspected).toContain('"language":"' + language + '"');
    expect(edited).toContain('saved the editable source');
    expect(checked).toContain(flash ? 'Agent timeline' : revised);
    await expect(page.locator('.st-run').last()).toHaveAttribute('data-state', 'finished', { timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Open ' + label, exact: true })).toBeVisible();
    const link = page.getByRole('link', { name: 'Play in Runtime' });
    await expect(link).toBeVisible();
    await verifyPlayer(await openTab(page, link), flash, revised);
  });
}

for (const [label, language, runtime, sourcePath] of [
  ['Flash Studio', 'ActionScript 3', 'zipp-flash', 'app/source/movie.zfla'],
  ['.NET Visual Studio', 'C#', 'zipp-dotnet', 'app/source/project.mqvb'],
]) {
  test(`${label} exports an editable app in Builder, reopens in Agent and runs in the player`, async ({ page, context }) => {
    test.setTimeout(360_000);
    const flash = label === 'Flash Studio';
    await keepShadowRoots(context);
    await page.goto('/builder/');
    await openCreateDialog(page);
    const create = page.getByRole('dialog', { name: 'Create a new app' });
    await create.getByText('Older formats: Flash and .NET', { exact: true }).click();
    await create.getByRole('button', { name: `New ${label} ${language}`, exact: true }).click();
    const designer = page.getByRole('dialog', { name: label, exact: true });
    await expect(designer.locator('iframe')).toHaveAttribute('title', label + ' editor');
    const download = designer.getByRole('button', { name: 'Download .softn' });
    await expect(download).toBeEnabled({ timeout: 60_000 });
    await expect(designer.getByRole('checkbox', { name: 'Include the source' })).toBeChecked();
    if (flash) {
      const frame = designer.frameLocator('iframe');
      await frame.getByText('Actions (F9)', { exact: true }).first().click();
      await frame.locator('textarea').first().fill(script);
    } else {
      await expect(designer.frameLocator('iframe').locator('.menubar-brand')).toHaveText(label);
    }
    await expect(designer.getByRole('status')).toHaveText('Draft saved');

    const files = await exportBundle(page, download);
    const { applicationRuntime } = JSON.parse(strFromU8(files['manifest.json']));
    expect(applicationRuntime).toMatchObject({ id: runtime, format: flash ? 'swf' : 'pe-managed' });
    const binary = files[applicationRuntime.entry];
    const source = JSON.parse(strFromU8(files[sourcePath]));
    if (flash) {
      expect(strFromU8(binary.subarray(0, 3))).toMatch(/^[FC]WS$/);
      expect(source.asVersion).toBe(3);
      expect(source.scenes[0].layers[0].keyframes[0].script).toBe(script);
      // The public export can omit source while our private handoff stays editable.
      await designer.getByRole('checkbox', { name: 'Include the source' }).uncheck();
      const published = await exportBundle(page, download);
      expect(published[sourcePath]).toBeUndefined();
      expect(published[applicationRuntime.entry]?.length).toBeGreaterThan(0);
    } else {
      expect(strFromU8(binary.subarray(0, 2))).toBe('MZ');
      expect(source.language).toBe('csharp');
      expect(source.forms[0].controls).toContainEqual(expect.objectContaining({ name: 'btnIncrement' }));
      expect(Object.values(source.userSources).join('\n')).toContain('void BtnIncrement_Click');
    }

    await designer.getByRole('button', { name: /Run$/ }).click();
    await verifyPlayer(await openTab(page, designer.getByRole('link', { name: /Open in Runtime/ })), flash);
    await designer.getByRole('button', { name: 'Send to Agent' }).click();
    const agent = await openTab(page, designer.getByRole('link', { name: /Open in Agent/ }));
    await expect(agent).toHaveURL(/\/studio\//);
    const edit = agent.getByRole('button', { name: `Open ${label}`, exact: true });
    await edit.click({ timeout: 60_000 });
    const reopened = agent.getByRole('dialog', { name: label, exact: true });
    const apply = reopened.getByRole('button', { name: 'Apply changes' });
    await expect(apply).toBeEnabled({ timeout: 60_000 });
    const frame = reopened.frameLocator('iframe');
    if (flash) {
      const code = frame.locator('textarea').first();
      const actions = frame.getByText('Actions (F9)', { exact: true }).first();
      await actions.click();
      await expect(code).toHaveValue(script);
      const revised = 'trace("Edited in Agent");';
      await code.fill(revised);
      await expect(reopened.getByRole('status')).toHaveText('Draft saved');
      await apply.click();
      await expect(reopened).toBeHidden({ timeout: compileTimeout });
      await edit.click();
      await expect(apply).toBeEnabled({ timeout: 60_000 });
      await actions.click();
      await expect(code).toHaveValue(revised);
    } else {
      await expect(frame.getByText('Increment (+1)', { exact: true }).first()).toBeVisible();
    }
    await reopened.getByRole('button', { name: /Agent$/ }).click();
    await agent.getByRole('button', { name: 'Run', exact: true }).click();
    await verifyPlayer(await openTab(agent, agent.getByRole('link', { name: 'Open in a new tab' })), flash);
  });
}
