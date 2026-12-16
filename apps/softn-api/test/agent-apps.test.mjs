/** Temporary editing through the real browser HTTP API, using separate
 * owner and agent credentials against a disposable PHP directory. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { startServer, skip, PNG_1x1, pngDeclaring } from './helpers/harness.mjs';

const scopes = ['read', 'draft', 'create', 'publish', 'listing', 'unpublish'];
const target = ({ slug, version, revision }) => ({ slug, expectedVersion: version, revision });
const source = (text) => [{ path: 'ui/main.ui', text }];
const archive = (s, slug, v) => unzipSync(fs.readFileSync(path.join(s.dataDir, 'apps', slug, 'v' + v + '.softn')));
const proposed = (slug, digest, expectedVersion = 1) => ({ slug, expectedVersion, digest, notes: 'Release candidate' });

async function site(t, config = {}) {
  const password = randomBytes(24).toString('hex');
  const s = await startServer({ prefix: 'softn-delegated-', config, env: { SOFTN_AGENT_PASSWORD: password } });
  t.after(() => s.stop());
  async function request(action, body, headers = {}, status = 200) {
    const r = await s.api('POST', '/api/admin/agent/' + action, { headers: { origin: s.base, ...headers }, body });
    assert.equal(r.status, status, action + ' ' + r.text.slice(0, 400) + ' ' + s.log);
    return r.json;
  }
  const owner = (await request('login', { password })).token;
  const manage = (action, body) => request(action, body, { 'X-SoftN-Owner': owner });
  async function agent(apps, autonomous = false, permissions = scopes) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const { id, code } = await request('pair', { challenge });
    await manage('grant', { id, code, apps, scopes: permissions, minutes: 15, autonomous });
    const { session, token, tools } = await request('claim', { id, verifier });
    const headers = { 'X-SoftN-Session': token };
    const call = async (name, args, status = 200, requestId = randomUUID()) =>
      (await request('call', { name, arguments: args, requestId }, headers, status)).result;
    const approve = async (proposal) => {
      assert.equal(proposal.approvalRequired, true);
      const { sessions } = await manage('manage', {});
      const pending = sessions.find((item) => item.id === session.id).pending;
      const summary = pending.find((item) => item.digest === proposal.digest);
      assert.ok(summary?.diff);
      await manage('approve', { id: session.id, digest: proposal.digest });
      return summary;
    };
    return { call, token, tools, approve, close: () => request('stop', {}, headers), session };
  }
  const download = (id, digest, status) => request('download', { id, digest }, { 'X-SoftN-Owner': owner }, status);
  return { ...s, agent, download };
}

test('review binds exact draft, base and notes, preserves original bytes and commits once', skip, async (t) => {
  const s = await site(t);
  const { app: { slug }, editKey } = await s.publish('Shared', { extra: { 'drop.txt': Buffer.from('remove me'), 'keep.bin': randomBytes(2000) } });
  await s.publish('Neighbour');
  const a = await s.agent([slug]);
  const b = await s.agent([slug]);
  const apps = (await a.call('list_apps', {})).apps;
  assert.deepEqual(apps.map((app) => app.slug), [slug]);
  assert.ok(!JSON.stringify(apps).includes(editKey));
  await a.call('read_file', { slug: 'neighbour', path: 'manifest.json' }, 403);
  const args = { slug, expectedVersion: 1, files: [...source('new text\n'), { path: 'drop.txt', remove: true },
    { path: 'image.png', base64: PNG_1x1.toString('base64') }] };
  const draft = await a.call('edit_files', args);
  assert.match(draft.diff, /\+new text/);
  assert.match(draft.diff, /-remove me/);
  const file = { slug, path: 'ui/main.ui' };
  assert.match((await b.call('read_file', file)).text, /hello/);
  await b.call('read_file', { ...file, draft: true }, 404);
  assert.equal((await a.call('read_file', { ...file, draft: true })).text, 'new text\n');
  assert.equal((await a.call('review_changes', { slug })).digest, draft.digest);
  const publish = proposed(slug, draft.digest);
  const approval = await a.approve(await a.call('publish_version', publish));
  assert.match(approval.diff, /Release candidate/);
  assert.equal((await a.call('publish_version', { ...publish, notes: 'something else' })).approvalRequired, true);
  assert.equal((await a.call('list_apps', {})).apps[0].version, 1);
  const result = await a.call('publish_version', publish, 200, 'commit');
  assert.equal(result.app.version, 2);
  assert.equal((await a.call('publish_version', publish, 200, 'commit')).replayed, true);
  await a.call('publish_version', { ...publish, notes: '' }, 409, 'commit');
  const before = archive(s, slug, 1);
  const after = archive(s, slug, 2);
  assert.deepEqual(after['keep.bin'], before['keep.bin']);
  assert.equal(after['drop.txt'], undefined);
  assert.deepEqual(Buffer.from(after['image.png']), PNG_1x1);
  assert.equal((await s.api('GET', '/api/apps/' + slug)).json.app.versions.length, 2);
  await a.call('review_changes', { slug }, 404);
});

test('unsafe changes fail atomically, preserve the last draft and never reveal credentials', skip, async (t) => {
  const s = await site(t);
  const { app: { slug }, editKey } = await s.publish('Hardened');
  const a = await s.agent([slug], true);
  const edit = (files, status) => a.call('edit_files', { slug, expectedVersion: 1, files }, status);
  const draft = await edit(source('first draft'));
  for (const files of [
    [{ path: '../evil.js', text: '' }], [{ path: 'ui\\main.ui', text: '' }],
    [{ path: 'UI/main.ui', text: '' }], [{ path: '.git/config', text: '' }],
    [{ path: '.env', text: 'secret' }], [{ path: 'private/key', text: '' }],
    [{ path: 'ui', text: 'shadow' }], [{ path: 'ui/main.ui', text: 'first', base64: 'YQ==' }],
    [...source('duplicate 1'), ...source('duplicate 2')],
    [...source('second draft'), { path: 'nosuch.txt', remove: true }],
    [{ path: 'broken.png', base64: '%%%%' }],
    [{ path: 'manifest.json', text: 'invalid' }],
    [{ path: 'backup.txt', text: editKey }],
    [{ path: 'backup.txt', base64: Buffer.from(a.token).toString('base64') }],
  ]) await edit(files, 400);
  assert.equal((await a.call('review_changes', { slug })).digest, draft.digest);
  await a.call('read_file', { slug, path: '../app.json' }, 400);
  await a.call('edit_files', { slug, expectedVersion: '1', files: source('no') }, 400);
  const second = await edit([{ path: 'report.txt', text: 'more' }]);
  assert.match(second.diff, /first draft/);
  await a.call('publish_version', proposed(slug, draft.digest), 409);
  await a.call('publish_version', proposed(slug, second.digest, 2), 409);
  const dir = path.join(s.dataDir, 'agent-access', 'draft-' + a.session.id);
  assert.equal(fs.readdirSync(dir).length, 1);
  await a.close();
  assert.ok(!fs.existsSync(dir));
});

test('draft and approval expire on competing listing or version updates', skip, async (t) => {
  const s = await site(t);
  const { app: { slug } } = await s.publish('Race');
  const a = await s.agent([slug]);
  const b = await s.agent([slug], true);
  const edit = { slug, expectedVersion: 1, files: source('from A') };
  const draft = await a.call('edit_files', edit);
  const attempt = proposed(slug, draft.digest);
  await a.approve(await a.call('publish_version', attempt));
  const existing = (await b.call('list_apps', {})).apps[0];
  await b.call('update_listing', { ...target(existing), fields: { description: 'Changed by B' } });
  await a.call('publish_version', attempt, 409);
  await a.call('edit_files', edit, 409);
  const renewed = await a.call('edit_files', { ...edit, replaceDraft: true });
  assert.notEqual(renewed.digest, draft.digest);
  const competing = await b.call('edit_files', { ...edit, files: source('from B') });
  assert.equal((await b.call('publish_version', proposed(slug, competing.digest))).version, 2);
  await a.call('publish_version', proposed(slug, renewed.digest), 409);
  assert.equal(Buffer.from(archive(s, slug, 2)['ui/main.ui']).toString(), 'from B');
});

test('a delegated publisher cannot change a promised storage policy, even with review', skip, async (t) => {
  const s = await site(t);
  const permissions = { storage: { enabled: true, collections: { notes: 'private' } } };
  const { app: { slug } } = await s.publish('Notes', { permissions });
  const a = await s.agent([slug], true);
  permissions.storage.collections.notes = 'public';
  const fields = { slug, expectedVersion: 1, files: [{ path: 'permission.json', text: JSON.stringify({ permissions }) }] };
  const draft = await a.call('edit_files', fields);
  const attempt = proposed(slug, draft.digest);
  const pending = await a.call('publish_version', attempt);
  const proposal = await a.approve(pending);
  assert.match(proposal.warnings.join(' '), /permission/i);
  await a.call('publish_version', attempt, 400);
  assert.equal((await a.call('list_apps', {})).apps[0].version, 1);
});

test('protected apps are inaccessible and Git-managed apps retain the commit and tree', skip, async (t) => {
  const s = await site(t);
  const a = await s.agent('*', true);
  const git = { version: 1, commit: '1'.repeat(40), tree: '2'.repeat(40) };
  const appFile = (slug) => path.join(s.dataDir, 'apps', slug, 'app.json');
  for (const [slug, fields] of Object.entries({
    linked: { play_url: 'https://example.org/play' },
    trusted: { trusted: true },
    server: { hosting: 'server' },
    hybrid: { hosting: 'hybrid' },
    withheld: { hosting: 'server', withhold_backend: 1 },
    git: { pushed: git },
  })) {
    await s.publish(slug);
    const doc = JSON.parse(fs.readFileSync(appFile(slug)));
    if (slug === 'git') git.sha256 = doc.versions[0].sha256;
    Object.assign(doc.app, fields);
    fs.writeFileSync(appFile(slug), JSON.stringify(doc));
    if (slug === 'git') continue;
    await a.call('list_files', { slug }, 403);
    await a.call('edit_files', { slug, expectedVersion: 1, files: source('must reject') }, 403);
  }
  const apps = (await a.call('list_apps', {})).apps;
  assert.deepEqual(apps.map((app) => app.slug), ['git']);
  const draft = await a.call('edit_files', { slug: 'git', expectedVersion: 1, files: source('proposed patch') });
  assert.equal(draft.publishable, false);
  assert.match(draft.diff, /--- a\/ui\/main.ui/);
  await a.call('publish_version', proposed('git', draft.digest), 409);
  await a.call('update_listing', { ...target(apps[0]), fields: { author: 'Updated' } });
  assert.deepEqual(JSON.parse(fs.readFileSync(appFile('git'))).app.pushed, git);
});

test('bounded reads page binary data, and a draft grant alone cannot change a live app', skip, async (t) => {
  const s = await site(t);
  const bytes = randomBytes(96321);
  const text = 'a'.repeat(48 * 1024 - 1) + '🚀 next page';
  const { app: { slug } } = await s.publish('Paged', { extra: { 'pixels.bin': bytes, 'large.txt': Buffer.from(text) } });
  const a = await s.agent([slug], true, ['draft']);
  const files = await a.call('list_files', { slug });
  assert.ok(files.files.some((f) => f.path === 'pixels.bin' && f.size === bytes.length));
  const start = await a.call('read_file', { slug, path: 'pixels.bin' });
  assert.ok(start.nextOffset < bytes.length);
  const end = await a.call('read_file', { slug, path: 'pixels.bin', offset: start.nextOffset });
  assert.deepEqual(Buffer.concat([Buffer.from(start.base64, 'base64'), Buffer.from(end.base64, 'base64')]), bytes);
  const first = await a.call('read_file', { slug, path: 'large.txt' });
  const last = await a.call('read_file', { slug, path: 'large.txt', offset: first.nextOffset });
  assert.equal(first.text + last.text, text);
  const draft = await a.call('edit_files', { slug, expectedVersion: 1, files: source('only a draft') });
  await a.call('publish_version', proposed(slug, draft.digest), 403);
  await a.call('unpublish_app', target(files), 403);
  await a.call('set_thumbnail', { ...target(files), base64: PNG_1x1.toString('base64') }, 403);
  assert.equal((await s.api('GET', '/api/apps/' + slug)).json.app.versions.length, 1);
});

test('new apps use a free canonical slug, join only this grant and disclose no permanent key', skip, async (t) => {
  const s = await site(t);
  const a = await s.agent([]);
  const slug = 'new-game';
  const create = { slug, name: 'New game', category: 'games', files: [{ path: 'index.html', text: '<h1>New</h1>' }] };
  await a.call('create_app', { ...create, slug: 'new--game' }, 409);
  const draft = await a.call('create_app', create);
  assert.equal(draft.version, 0);
  assert.equal((await s.api('GET', '/api/apps/' + slug)).status, 404);
  const publish = proposed(slug, draft.digest, 0);
  await a.approve(await a.call('publish_version', publish));
  const result = await a.call('publish_version', publish);
  assert.equal(result.app.slug, slug);
  assert.doesNotMatch(JSON.stringify(result), /editKey|edit_key|adminKey/);
  assert.equal((await a.call('list_apps', {})).apps[0].slug, slug);
  assert.equal((await a.call('read_file', { slug, path: 'index.html' })).text, '<h1>New</h1>');
  await a.call('create_app', create, 409);
  const b = await s.agent([], true, ['create']);
  await b.call('create_app', create, 409);
  await b.call('publish_version', publish, 403);
});

test('metadata, image validation, hide and restore use the latest listing revision', skip, async (t) => {
  const s = await site(t);
  const { app: { slug } } = await s.publish('Listing');
  const a = await s.agent([slug]);
  const first = target((await a.call('list_apps', {})).apps[0]);
  const change = { ...first, fields: { description: 'An updated description', tags: ['tag'] } };
  await a.call('update_listing', { ...first, fields: { hidden: true } }, 400);
  await a.call('update_listing', { ...first, fields: { hosting: 'server' } }, 400);
  await a.approve(await a.call('update_listing', change));
  const result = await a.call('update_listing', change);
  assert.equal(result.app.description, change.fields.description);
  await a.call('unpublish_app', first, 409);
  const thumb = { ...target(result.app), base64: PNG_1x1.toString('base64') };
  await a.call('set_thumbnail', { ...thumb, base64: 'not base64' }, 400);
  await a.call('set_thumbnail', { ...thumb, base64: pngDeclaring(99999, 1).toString('base64') }, 422);
  const proposal = await a.approve(await a.call('set_thumbnail', thumb));
  assert.equal(proposal.thumbnail, 'data:image/png;base64,' + thumb.base64);
  const changed = await a.call('set_thumbnail', thumb);
  assert.deepEqual(fs.readFileSync(path.join(s.dataDir, 'apps', slug, 'thumb.png')), PNG_1x1);
  const hide = target(changed.app);
  await a.approve(await a.call('unpublish_app', hide));
  const hidden = await a.call('unpublish_app', hide);
  assert.equal(hidden.hidden, true);
  assert.equal((await s.api('GET', '/api/apps/' + slug)).status, 404);
  const restore = target(hidden.app);
  await a.approve(await a.call('restore_app', restore));
  assert.equal((await a.call('restore_app', restore)).hidden, false);
  assert.equal((await s.api('GET', '/api/apps/' + slug)).status, 200);
});

test('a version cannot use manifest artwork to bypass the listing grant', skip, async (t) => {
  const s = await site(t);
  const { app: { slug } } = await s.publish('Artwork');
  const a = await s.agent([slug], true, ['draft', 'publish']);
  const manifest = JSON.parse((await a.call('read_file', { slug, path: 'manifest.json' })).text);
  manifest.thumbnail = 'cover.png';
  const changes = { slug, expectedVersion: 1, files: [
    { path: 'manifest.json', text: JSON.stringify(manifest) },
    { path: manifest.thumbnail, base64: PNG_1x1.toString('base64') },
  ] };
  const refused = await a.call('edit_files', changes);
  await a.call('publish_version', proposed(slug, refused.digest), 403);
  assert.equal((await a.call('list_apps', {})).apps[0].version, 1);
  const b = await s.agent([slug], true, ['draft', 'publish', 'listing']);
  const draft = await b.call('edit_files', changes);
  assert.equal((await b.call('publish_version', proposed(slug, draft.digest))).version, 2);
  assert.deepEqual(fs.readFileSync(path.join(s.dataDir, 'apps', slug, 'thumb.png')), PNG_1x1);
});

test('browser backend additions require owner approval even on an autonomous grant', skip, async (t) => {
  const s = await site(t);
  const { app: { slug } } = await s.publish('Backend');
  const a = await s.agent([slug], true);
  const manifest = JSON.parse((await a.call('read_file', { slug, path: 'manifest.json' })).text);
  manifest.backend = { runtime: 'typescript', entry: 'server/main.ts' };
  const draft = await a.call('edit_files', { slug, expectedVersion: 1, files: [
    { path: 'manifest.json', text: JSON.stringify(manifest) },
    { path: 'server/main.ts', text: 'export const message = "hello";' },
  ] });
  const attempt = proposed(slug, draft.digest);
  const pending = await a.call('publish_version', attempt);
  assert.match(pending.reviewReasons.join(' '), /backend/i);
  assert.equal((await a.call('list_apps', {})).apps[0].version, 1);
  await a.approve(pending);
  assert.equal((await a.call('publish_version', attempt)).version, 2);
  const app = JSON.parse(fs.readFileSync(path.join(s.dataDir, 'apps', slug, 'app.json')));
  assert.equal(app.app.hosting, 'browser');
});

test('an owner cannot download a stale, replaced or cross-session draft', skip, async (t) => {
  const s = await site(t);
  const { app: { slug } } = await s.publish('Preview');
  const a = await s.agent([slug]);
  const b = await s.agent([slug], true);
  const edit = async (text) => {
    const draft = await a.call('edit_files', { slug, expectedVersion: 1, files: source(text) });
    return a.call('publish_version', proposed(slug, draft.digest));
  };
  const first = await edit('first');
  await s.download(b.session.id, first.digest, 409);
  const second = await edit('second');
  await s.download(a.session.id, first.digest, 409);
  const current = (await b.call('list_apps', {})).apps[0];
  await b.call('update_listing', { ...target(current), fields: { description: 'Changed after review' } });
  await s.download(a.session.id, second.digest, 409);
});
