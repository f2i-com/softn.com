// Run directly for Vite, or add --production after npm run build -w @softn/site.
// Both profiles connect only to a disposable copy of the PHP directory.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cp, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { createServer } from 'vite';
import { PNG_1x1, skip, startServer } from '../../softn-api/test/helpers/harness.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const production = process.argv.includes('--production');
const button = (page, name) => page.getByRole('button', {name, exact: true});
const toolNames = page => page.evaluate(async () => (await document.modelContext.getTools()).map(t => t.name).sort());

async function pairedProfiles(t, webmcp) {
  const password = randomBytes(24).toString('hex');
  const server = await startServer({env: {
    SOFTN_AGENT_PASSWORD: password, SOFTN_AGENT_PASSWORD_HASH: '', SOFTN_AGENT_ORIGIN: '', SOFTN_AGENT_ENV_FILE: '',
  }});
  t.after(() => server.stop());
  await server.publish('Trial App');
  await server.publish('Other App');
  let base = server.base;
  if (production) {
    // The full site build mounts the same Vite output under /shared/assets.
    // Keep its real URLs and CSP when serving this disposable directory.
    const output = path.join(root, 'dist');
    const index = await readFile(path.join(output, 'index.html'), 'utf8');
    const assets = index.includes('src="/shared/assets/') ? 'shared/assets' : 'assets';
    await cp(path.join(output, 'assets'), path.join(server.root, assets), { recursive: true });
    for (const file of ['index.html', 'favicon.svg']) await cp(path.join(output, file), path.join(server.root, file));
  } else {
    const vite = await createServer({root, server: {
      // The dev server also regenerates documentation. Its hot reload can
      // replace the page in the middle of a pairing or approval.
      hmr: false, watch: null,
      host: '127.0.0.1', port: 0, strictPort: false, proxy: {'/api': {target: server.base, changeOrigin: false}},
    }});
    t.after(() => vite.close());
    await vite.listen();
    base = new URL(vite.resolvedUrls.local[0]).origin;
  }
  const browser = await chromium.launch({args: ['--disable-gpu',
    (webmcp ? '--enable-' : '--disable-') + 'blink-features=WebMCP,WebMCPTesting']});
  t.after(() => browser.close());
  t.diagnostic('Chromium ' + browser.version() + (production ? ' production' : ' Vite'));
  const owner = await browser.newPage({viewport: {width: 390, height: 844}});
  const agent = await browser.newPage();
  let errors = 0;
  t.after(() => assert.equal(errors, 0));
  for (const page of [owner, agent]) {
    page.setDefaultTimeout(12_000);
    page.on('pageerror', () => errors++);
    await page.addInitScript(() => {
      window.addEventListener('securitypolicyviolation', () => { throw Error('CSP violation'); });
    });
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === base) return route.continue();
      return route.abort();
    });
  }
  const response = await owner.goto(base + '/agent');
  if (production) {
    assert.match(response.headers()['content-security-policy'], /frame-ancestors 'none'/);
    assert.match(response.headers()['cache-control'], /no-store/);
  }
  await agent.goto(base + '/agent?connect=1');
  await owner.getByLabel('Owner password').fill(password);
  await button(owner, 'Sign in').click();
  await button(agent, 'Request access').click();
  const code = await agent.locator('.ea-code').innerText();
  assert.match(code, /^[A-F0-9]{8}$/);
  if (webmcp) assert.deepEqual(await toolNames(agent), []);
  await owner.getByLabel('Pairing code').fill(code.toLowerCase());
  await button(owner, 'Refresh').click();
  await owner.getByLabel(/I checked this client/).check();
  assert.equal(await button(owner, 'Grant access').isDisabled(), true);
  return {owner, agent};
}

test('pair two browser profiles, review a WebMCP edit, publish locally and revoke', skip, async t => {
  const {owner, agent} = await pairedProfiles(t, true);
  await owner.getByLabel(/Trial App/).check();
  await owner.getByLabel('Publish versions').check();
  await owner.getByLabel('Change listings and artwork').check();
  assert.equal(await owner.getByLabel('I review and approve each change').isChecked(), true);
  await button(owner, 'Grant access').click();
  await agent.getByText('WebMCP connected').waitFor();
  assert.deepEqual(await toolNames(owner), []);
  assert.deepEqual(await toolNames(agent), [
    'softn_edit_files', 'softn_list_apps', 'softn_list_files', 'softn_publish_version', 'softn_read_file', 'softn_review_changes',
    'softn_set_thumbnail', 'softn_update_listing',
  ]);
  const call = (name, args = {}) => agent.evaluate(async ({name, args}) => {
    const api = document.modelContext;
    const tool = (await api.getTools()).find(t => t.name === 'softn_' + name);
    const result = await api.executeTool(tool, JSON.stringify(args));
    return typeof result === 'string' ? JSON.parse(result) : result;
  }, {name, args});
  const slug = 'trial-app';
  assert.deepEqual((await call('list_apps')).apps.map(app => app.slug), [slug]);
  await agent.getByRole('combobox', {name: 'Tool'}).selectOption('softn_list_files');
  await button(agent, 'Run tool').click();
  await agent.locator('pre').filter({hasText: 'ui/main.ui'}).waitFor();
  const draft = await call('edit_files', {
    slug, expectedVersion: 1, files: [{path: 'ui/main.ui', text: '<App><Text>Reviewed</Text></App>\n'}],
  });
  assert.match(draft.digest, /^[\da-f]{64}$/);
  const args = {slug, expectedVersion: 1, digest: draft.digest};
  const proposal = await call('publish_version', args);
  assert.equal(proposal.approvalRequired, true);
  assert.equal((await call('list_apps')).apps[0].version, 1);
  await button(owner, 'Refresh').click();
  await owner.locator('.ea-review summary').click();
  await owner.locator('.ea-review pre').filter({hasText: 'Reviewed'}).waitFor();
  assert.equal(await owner.locator('.ea-review code').textContent(), proposal.digest);
  const downloading = owner.waitForEvent('download');
  await button(owner, 'Download exact draft').click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), 'trial-app.softn');
  const contents = await (await download.createReadStream()).toArray();
  assert.match(strFromU8(unzipSync(Buffer.concat(contents))['ui/main.ui']), /Reviewed/);
  assert.equal(await button(owner, 'Approve this change').isDisabled(), true);
  await owner.getByLabel(/I reviewed this exact change/).check();
  await button(owner, 'Approve this change').click();
  await owner.getByText(/Change approved/).waitFor();
  assert.equal((await call('publish_version', args)).published, true);
  const current = (await call('list_apps')).apps[0];
  assert.equal(current.version, 2);
  const file = await call('read_file', {slug, path: 'ui/main.ui'});
  assert.match(file.text, /Reviewed/);
  const art = {slug, expectedVersion: 2, revision: current.revision, base64: PNG_1x1.toString('base64')};
  assert.equal((await call('set_thumbnail', art)).approvalRequired, true);
  await button(owner, 'Refresh').click();
  await owner.locator('.ea-review summary').click();
  await owner.getByAltText('Proposed artwork for ' + slug).waitFor();
  await button(owner, 'Reject change').click();
  await owner.getByText(/Change rejected/).waitFor();
  assert.equal((await call('set_thumbnail', art)).ok, false);
  for (const page of [owner, agent]) {
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), true);
    assert.equal(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('token')), false);
  }
  await button(owner, 'Revoke access').click();
  await owner.getByText('Access revoked.').waitFor();
  await agent.getByText(/session expired or was revoked/).waitFor();
  assert.deepEqual(await toolNames(agent), []);
  await owner.getByText('Ended sessions (1)').click();
  await owner.locator('.ea-log').filter({hasText: 'rejected'}).waitFor();
  await owner.locator('.ea-log li').filter({hasText: 'publish_version trial-app from v1 · approved'}).waitFor();
  assert.equal(await owner.locator('.ea-log li').filter({hasText: 'publish_version trial-app v2 · completed'}).count(), 1);
  await button(owner, 'Sign out').click();
  await owner.getByText(/Signed out/).waitFor();
});

test('manual controls without WebMCP, explicit all-app grant and cleanup on exit', skip, async t => {
  const {owner, agent} = await pairedProfiles(t, false);
  await owner.getByLabel('All apps', {exact: true}).check();
  assert.equal(await button(owner, 'Grant access').isDisabled(), true);
  await owner.getByLabel(/I understand this grants/).check();
  await owner.getByLabel('Edit temporary drafts').uncheck();
  await owner.getByRole('combobox', {name: 'Duration'}).selectOption('60');
  await button(owner, 'Grant access').click();
  await agent.getByText(/WebMCP unavailable/).waitFor();
  assert.equal(await agent.getByRole('option').count(), 3);
  await agent.getByText('Idle cutoff').waitFor();
  await button(agent, 'Run tool').click();
  await agent.locator('pre').filter({hasText: 'trial-app'}).filter({hasText: 'other-app'}).waitFor();
  await button(owner, 'Refresh').click();
  await button(owner, 'Revoke access').waitFor();
  await agent.goto('about:blank');
  await owner.getByText('Ended sessions (1)').waitFor();
});
