#!/usr/bin/env node
/** A two-step, local client for the existing directory API. See README.md. */
import fs from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { gitCommands, thumbnailUrl } from '@softn/bundle-format/publish';
import { prepare, check, publicText, digest, PublishError } from './source.mjs';

const fields = { name: 64, description: 600, author: 40, category: 80, subcategory: 40, tags: 600, primary: 7 };
const usage = 'publish:app -- --site <origin> [--source <file.softn|directory>] [--slug <existing>] [--thumbnail <image>] [--notes <text>] [--approve <approvalId>]';
const completed = [];
const outcome = { completed };
const keyPattern = /^[a-f0-9]{40}$/;
const home = path.resolve(process.env.SOFTN_PUBLISH_HOME || path.join(homedir(), '.softn', 'publish'));

function parse() {
  const strings = ['site', 'source', 'slug', 'thumbnail', 'approve', 'notes', ...Object.keys(fields)];
  const { values: args, tokens } = parseArgs({
    tokens: true,
    options: {
      ...Object.fromEntries(strings.map(name => [name, { type: 'string' }])),
      'dry-run': { type: 'boolean' }, help: { type: 'boolean' },
    },
  });
  check(tokens.length === new Set(tokens.map(t => t.name)).size, 'DUPLICATE_ARGUMENT');
  if (args.help) return args;
  check(!('approve' in args) || (!args['dry-run'] && /^[a-f0-9]{32}$/.test(args.approve)), 'INVALID_APPROVAL');
  check(!('slug' in args) || /^[a-z0-9][a-z0-9-]{0,63}$/.test(args.slug), 'INVALID_SLUG');
  check(args.site && /^https?:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(args.site), 'INVALID_SITE');
  const { origin } = new URL(args.site);
  check(gitCommands(args.slug || 'app', origin) && args.site.replace(/\/$/, '') === origin, 'INVALID_SITE');
  check(!origin.startsWith('https:') || process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0', 'TLS_VERIFICATION_REQUIRED');
  args.site = publicText(origin);
  if (args.slug) publicText(args.slug);
  check(args.source || args.slug, 'SOURCE_OR_SLUG_REQUIRED');
  check(!('source' in args) || args.source, 'EMPTY_SOURCE');
  check(!('thumbnail' in args) || args.thumbnail, 'EMPTY_THUMBNAIL');
  check(!('notes' in args) || (args.source && publicText(args.notes).length <= 400), 'INVALID_VERSION_NOTES');
  const metadata = {};
  for (const [field, max] of Object.entries(fields)) {
    if (!(field in args)) continue;
    check(publicText(args[field]).length <= max, 'METADATA_TOO_LONG');
    metadata[field] = args[field];
  }
  check(!('name' in args) || args.name.trim(), 'EMPTY_NAME');
  check(!args.primary || /^#[0-9a-f]{6}$/i.test(args.primary), 'INVALID_PRIMARY_COLOR');
  check(args.source || args.thumbnail || Object.keys(metadata).length, 'NOTHING_TO_UPDATE');
  return { ...args, metadata };
}

function privatePath(file, directory = false) {
  const stat = fs.lstatSync(file);
  check(directory ? stat.isDirectory() : stat.isFile() && stat.size <= 1024, 'UNSAFE_PRIVATE_STORAGE');
  if (process.platform !== 'win32') {
    check(stat.uid === process.getuid() && !(stat.mode & 0o077), 'UNSAFE_PRIVATE_STORAGE');
  }
  return file;
}

function initializeStorage(source) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const location = fs.realpathSync(privatePath(home, true));
  const sourcePath = source && fs.realpathSync(source);
  for (let dir = location; ; dir = path.dirname(dir)) {
    check(!fs.existsSync(path.join(dir, '.git')) && dir !== sourcePath, 'UNSAFE_PRIVATE_STORAGE');
    if (dir === path.dirname(dir)) break;
  }
}

function checkApproval(plan, { source, thumbnail, approve }) {
  const fingerprint = digest(JSON.stringify([plan, source && path.resolve(source), thumbnail && path.resolve(thumbnail)]));
  const approvalId = approve || randomBytes(16).toString('hex');
  const receipt = path.join(home, approvalId + '.plan');
  if (!approve) {
    const expires = Date.now() + 15 * 60 * 1000;
    fs.writeFileSync(receipt, JSON.stringify({ fingerprint, expires }), { flag: 'wx', mode: 0o600 });
    return { ok: true, dryRun: true, ...plan, approvalId, expires: new Date(expires).toISOString() };
  }
  check(fs.existsSync(receipt), 'APPROVAL_MISSING_OR_USED');
  const prior = JSON.parse(fs.readFileSync(privatePath(receipt), 'utf8'));
  check(prior.expires > Date.now(), 'APPROVAL_EXPIRED');
  check(prior.fingerprint === fingerprint, 'PLAN_CHANGED');
  // The successful unlink claims the approval. Concurrent callers cannot
  // both proceed. Never retry automatically, even after a lost response.
  try { fs.unlinkSync(receipt); } catch { throw new PublishError('APPROVAL_MISSING_OR_USED'); }
}

const keyFile = (site, slug) => path.join(home, digest(site) + '-' + slug + '.key');
function editKey(site, slug) {
  let value = process.env.SOFTN_EDIT_KEY;
  if (value) {
    check(process.env.SOFTN_EDIT_SITE === site && process.env.SOFTN_EDIT_SLUG === slug, 'KEY_TARGET_MISMATCH');
  } else {
    const file = keyFile(site, slug);
    check(fs.existsSync(file), 'EDIT_KEY_REQUIRED');
    value = fs.readFileSync(privatePath(file), 'utf8').trim();
  }
  check(keyPattern.test(value), 'INVALID_EDIT_KEY');
  return value;
}

async function request(url, body, key, patch = false) {
  const headers = key ? { 'X-Edit-Key': key } : {};
  if (patch) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, {
    method: patch ? 'PATCH' : 'POST', body, headers,
    redirect: 'manual', signal: AbortSignal.timeout(120_000),
  });
  outcome.httpStatus = response.status;
  check(response.ok, 'API_REFUSED');
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    check(length <= 1024 * 1024, 'INVALID_RECEIPT');
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  check(data?.ok === true && typeof data.app?.slug === 'string', 'INVALID_RECEIPT');
  if (data.warning) outcome.warning = 'CHECK_THUMBNAIL';
  return data;
}

async function main() {
  const args = parse();
  if (args.help) return { ok: true, usage, metadata: Object.keys(fields), guide: 'scripts/publish/README.md' };
  const { site, slug, source, metadata, notes, approve } = args;
  const { bundleBytes, imageBytes, bundle, picture, effectiveListing } = prepare(args);
  initializeStorage(source);
  const steps = [];
  if (!slug) steps.push('create');
  else {
    if (source) steps.push('version');
    else if (imageBytes) steps.push('thumbnail');
    if (Object.keys(metadata).length) steps.push('metadata');
  }
  const review = checkApproval({ site, slug, steps, bundle, thumbnail: picture, metadata, effectiveListing, notes }, args);
  if (review) return review;
  const key = slug ? editKey(site, slug) : undefined;
  const endpoint = site + '/api/apps' + (slug ? '/' + slug : '');
  const pending = path.join(home, approve + '.key');
  // Reserve a private recovery file before risking a one-time credential.
  if (!slug) fs.writeFileSync(pending, '', { flag: 'wx', mode: 0o600 });
  let app;
  for (const step of steps) {
    const form = new FormData();
    if (step !== 'metadata') {
      if (bundleBytes) form.set('bundle', new Blob([bundleBytes], { type: 'application/zip' }), 'app.softn');
      if (imageBytes) form.set('thumbnail', new Blob([imageBytes], { type: picture.type }), 'cover.' + picture.type.slice(6));
      if (notes) form.set('notes', notes);
      if (!slug) for (const [name, value] of Object.entries(metadata)) form.set(name, value);
    }
    outcome.stage = step;
    delete outcome.httpStatus;
    const suffix = step === 'version' ? '/versions' : step === 'thumbnail' ? '/thumbnail' : '';
    const response = step === 'metadata'
      ? await request(endpoint, JSON.stringify(metadata), key, true)
      : await request(endpoint + suffix, form, key);
    app = response.app;
    check((!slug || slug === app.slug) && gitCommands(publicText(app.slug), site), 'INVALID_RECEIPT');
    completed.push(step);
    if (!slug) {
      check(typeof response.editKey === 'string' && keyPattern.test(response.editKey), 'INVALID_RECEIPT');
      outcome.stage = 'save-key';
      outcome.recoveryFile = path.basename(pending);
      fs.writeFileSync(privatePath(pending), response.editKey, { flush: true });
      const file = keyFile(site, app.slug);
      // Never replace an existing credential, even if the server reuses a slug.
      fs.linkSync(pending, file);
      fs.unlinkSync(pending);
      delete outcome.recoveryFile;
      outcome.savedKeyFile = path.basename(file);
    }
  }
  delete outcome.stage;
  const id = publicText(app.slug);
  return {
    ok: true, dryRun: false, ...outcome, slug: id,
    version: Number.isSafeInteger(app.version) ? app.version : undefined,
    listing: site + '/app/' + id, play: site + '/play/' + id,
    thumbnail: thumbnailUrl(site, id, app.thumbnail),
    git: { commands: gitCommands(id, site).split('\n'), password: 'Enter the edit key only at the Git credential prompt.' },
  };
}

try {
  console.log(JSON.stringify(await main()));
} catch (error) {
  // No raw parser exceptions, environment variables, response bodies, URLs
  // or server-provided diagnostics are safe to echo into a CI or agent log.
  const code = error instanceof PublishError ? error.message
    : outcome.stage === 'save-key' ? 'CHECK_PRIVATE_STORAGE'
      : outcome.stage ? 'CHECK_LISTING_BEFORE_RETRY' : 'INVALID_ARGUMENTS_OR_LOCAL_FILES';
  console.log(JSON.stringify({ ok: false, code, ...outcome }));
  process.exitCode = 1;
}
