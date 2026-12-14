import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const script = fileURLToPath(new URL('../update-zipp.php', import.meta.url));
const hasPhp = spawnSync('php', ['-r', 'exit(extension_loaded("zip") && extension_loaded("sodium") ? 0 : 1);']).status === 0;
const opts = { skip: !hasPhp && 'Needs PHP CLI with ZIP and sodium' };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const key = { keyId: 'test-only', purpose: 'release-signing', algorithm: 'Ed25519', status: 'active',
  publicKeyBase64Url: publicKey.export({ format: 'jwk' }).x };
const signature = bytes => JSON.stringify({ formatVersion: 1, algorithm: 'Ed25519', encoding: 'base64url-nopad',
  keyId: key.keyId, payloadSha256: hash(bytes), signature: sign(null, Buffer.from(bytes), privateKey).toString('base64url') });
const repository = 'https://github.com/f2i-com/zipp-extensions';
const terms = { license: 'LicenseRef-ZIPP-Runtime-Proprietary', licenseVersion: '1.1', licenseSha256: hash('terms'),
  licensing: { commercialLicenseRequired: true, publicHostingRequiresLicense: true, sourceAvailable: false } };
const entry = 'adapters/softn-adapter.js';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-php-updater-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  const dir = path.join(root, 'zipp-updates');
  const repo = path.join(root, 'repo');
  const live = path.join(dir, 'catalogue.json');
  const store = path.join(root, 'data', '.zipp-updater');
  for (const target of [dir, repo, path.dirname(store)]) fs.mkdirSync(target, { recursive: true });
  const config = { ...terms, schemaVersion: 1, registry: { repository, minSequence: 8, registrySha256: hash('original') },
    runtimes: {}, trustedKeys: [key] };
  const reg = { ...terms, schemaVersion: 1, sequence: 9, repository, revokedReleases: [], runtimes: {} };
  fs.writeFileSync(live, JSON.stringify({ registrySequence: 8, registrySha256: hash('original'), runtimes: {} }));
  const publish = () => {
    const raw = JSON.stringify(reg, null, 2) + '\n';
    fs.writeFileSync(path.join(repo, 'registry.json'), raw);
    fs.writeFileSync(path.join(repo, 'registry.sig'), signature(raw));
    return raw;
  };
  const pack = (id = 'zipp-flash', v = '1.0.1', change = {}) => {
    const tag = id.slice(5) + '-v' + v;
    const archiveFile = id + '-' + v + '.zip';
    const folder = path.join(repo, tag);
    fs.mkdirSync(folder, { recursive: true });
    const content = { 'LICENSE.txt': 'terms', 'THIRD-PARTY-NOTICES.txt': 'notices', [entry]: 'export default "' + v + '"',
      'pkg/worker.wasm.d.ts': 'types', ...change.assets };
    const files = Object.entries(content).map(([name, value]) => ({ path: name, bytes: value.length, sha256: hash(value) }));
    const raw = JSON.stringify({ ...terms, runtimeId: id, runtimeVersion: v, entry, adapterApiVersion: 1, displayName: id,
      manifestSchemaVersion: 1, files, experimental: false, executionModel: 'dedicated-worker',
      capabilities: { defaultGranted: [] }, supportedInputKinds: ['swf'], ...change.manifest });
    const sig = change.badSignature ? signature('different manifest') : signature(raw);
    const zip = zipSync(Object.fromEntries(Object.entries({ ...content, 'runtime-manifest.json': raw, ...change.extra })
      .map(([name, value]) => [name, Buffer.from(value)])));
    const sums = [hash(zip) + '  ' + archiveFile, hash(raw) + '  runtime-manifest.json', hash(sig) + '  runtime-manifest.sig'].join('\n');
    fs.writeFileSync(path.join(folder, 'runtime-manifest.sig'), sig);
    fs.writeFileSync(path.join(folder, 'SHA256SUMS'), sums);
    fs.writeFileSync(path.join(folder, archiveFile), zip);
    const record = reg.runtimes[id] = { ...terms, tag, archiveFile, formats: ['swf'], version: v, archiveBytes: zip.length, archiveSha256: hash(zip),
      manifestSha256: hash(raw), sumsSha256: hash(sums), signatureKeyId: key.keyId, adapterApiVersion: 1, experimental: false };
    config.runtimes[id] ??= { ...record, version: '1.0.0', enabled: true, archiveSha256: hash('pinned'), manifestSha256: hash('pinned manifest') };
    return folder;
  };
  const run = (mode = 'apply', expectError = null, umask = 0o077) => {
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
    const result = spawnSync('php', ['-r', `
      require $argv[1];
      $root = $argv[2];
      umask((int)$argv[4]);
      $original = umask();
      if ($argv[3] === 'lock') {
          if (!is_dir("$root/data/.zipp-updater")) mkdir("$root/data/.zipp-updater", 0700);
          $lock = fopen("$root/data/.zipp-updater/update.lock", 'cb');
          flock($lock, LOCK_EX);
      }
      $transport = static function($url) use ($root) {
          $f = str_starts_with($url, "https://raw.githubusercontent.com/") ? '' : basename(dirname($url)) . '/';
          $name = basename(parse_url($url, PHP_URL_PATH));
          if ($name === 'registry.sig' && !str_contains($url, '?refresh=') && is_file("$root/repo/previous.sig")) {
              $name = 'previous.sig';
          }
          return file_get_contents("$root/repo/" . $f . $name);
      };
      try {
          echo json_encode((new ZippUpdater($root, $transport))->run($argv[3] !== 'check'));
          if (umask() !== $original) exit(2);
      } catch (Throwable $e) {
          if (umask() !== $original) exit(2);
          fwrite(STDERR, $e->getMessage());
          exit(1);
      }
    `, script, root, mode, String(umask)], { encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, expectError ? 1 : 0, result.stderr + result.stdout);
    if (expectError) return assert.match(result.stderr, expectError);
    return JSON.parse(result.stdout);
  };
  return { live, reg, repo, dir, store, config, publish, pack, run };
}

test('PHP keeps public files readable and private state restricted under a cron mask', {
  skip: opts.skip || (process.platform === 'win32' && 'Requires POSIX filesystem permissions'),
}, t => {
  const { live, dir, store, reg, publish, pack, run } = fixture(t);
  const mode = file => fs.statSync(file).mode & 0o777;
  for (const [id, mask] of [['zipp-flash', 0o077], ['zipp-dotnet', 0o027]]) {
    pack(id);
    ++reg.sequence;
    publish();
    run('apply', null, mask);
    const version = path.join(dir, id, '1.0.1');
    for (const folder of [path.dirname(version), version, path.join(version, 'adapters')]) assert.equal(mode(folder), 0o755);
    for (const file of [live, path.join(version, 'runtime-manifest.json'), path.join(version, entry)]) assert.equal(mode(file), 0o644);
    assert.equal(mode(store), 0o700);
    for (const f of ['update.lock', 'accepted.json']) assert.equal(mode(path.join(store, f)), 0o600);
  }
});

test('PHP allows a legacy header only on the pinned digest and compares licence objects independently of key order', opts, t => {
  const { reg, config, publish, pack, run } = fixture(t);
  pack();
  reg.licenseVersion = '1.0';
  reg.licenseSha256 = hash('old terms');
  const pinned = publish();
  run('apply', /Registry licence changed/);
  config.registry.minSequence = reg.sequence;
  config.registry.registrySha256 = hash(pinned);
  config.runtimes['zipp-flash'] = { ...reg.runtimes['zipp-flash'], enabled: true };
  assert.deepEqual(run().versions, []);
  ++reg.sequence;
  pack('zipp-flash', '1.0.2');
  reg.licenseVersion = terms.licenseVersion;
  publish();
  run('apply', /Registry licence changed/);
  reg.licenseSha256 = terms.licenseSha256;
  const current = reg.runtimes['zipp-flash'];
  current.licensing = { ...terms.licensing, sourceAvailable: 0 };
  publish();
  run('apply', /incompatible|licensing/);
  current.licensing = Object.fromEntries(Object.entries(terms.licensing).reverse());
  publish();
  assert.deepEqual(run().versions, ['zipp-flash 1.0.2']);
});

test('PHP installs only selected runtime updates, keeps immutable versions and verifies subsequent runs', opts, t => {
  const { live, reg, dir, config, publish, pack, run } = fixture(t);
  const folder = pack();
  pack('zipp-dotnet');
  delete config.runtimes['zipp-dotnet'];
  const raw = publish();
  const before = fs.readFileSync(live, 'utf8');
  assert.deepEqual(run('check').versions, ['zipp-flash 1.0.1']);
  assert.equal(fs.readFileSync(live, 'utf8'), before);
  assert.deepEqual(run().versions, ['zipp-flash 1.0.1']);
  const cat = JSON.parse(fs.readFileSync(live));
  assert.equal(cat.registryPayload, raw);
  assert.equal(cat.registrySignature.payloadSha256, hash(raw));
  assert.deepEqual(Object.keys(cat.runtimes), ['zipp-flash']);
  assert.equal(cat.runtimes['zipp-flash'].basePath, 'zipp-flash/1.0.1/');
  assert.equal(cat.runtimes['zipp-flash'].signed, true);
  assert.equal(fs.existsSync(path.join(dir, 'zipp-dotnet')), false);
  fs.rmSync(folder, { recursive: true });
  assert.deepEqual(run().versions, []);
  const old = path.join(dir, 'zipp-flash/1.0.1', entry);
  pack('zipp-flash', '1.0.2');
  ++reg.sequence;
  publish();
  assert.deepEqual(run().versions, ['zipp-flash 1.0.2']);
  assert.match(fs.readFileSync(old, 'utf8'), /1\.0\.1/);
  fs.writeFileSync(path.join(dir, 'zipp-flash/1.0.2', entry), 'changed');
  run('apply', /damaged/);
});

test('PHP refreshes a mismatched registry pair before accepting the new signed release', opts, t => {
  const { live, reg, repo, publish, pack, run } = fixture(t);
  pack();
  const previous = publish();
  fs.writeFileSync(path.join(repo, 'previous.sig'), signature(previous));
  ++reg.sequence;
  const next = publish();
  assert.deepEqual(run().versions, ['zipp-flash 1.0.1']);
  assert.equal(JSON.parse(fs.readFileSync(live)).registryPayload, next);
});

test('PHP rejects untrusted signatures, revocations, older versions and a lower sequence after a site restore', opts, t => {
  const { live, reg, repo, config, publish, pack, run } = fixture(t);
  pack();
  const before = fs.readFileSync(live);
  publish();
  fs.writeFileSync(path.join(repo, 'registry.sig'), signature('forged'));
  run('apply', /Signature/);
  publish();
  config.revokedKeyIds = [key.keyId];
  run('apply', /Signature/);
  config.revokedKeyIds = [];
  reg.revokedReleases = [{ runtimeId: 'zipp-flash', version: '1.0.1' }];
  publish();
  run('apply', /revoked/);
  reg.revokedReleases = [];
  publish();
  run();
  fs.writeFileSync(live, before);
  reg.sequence = 8;
  publish();
  run('apply', /rollback/);
  reg.sequence = 9;
  reg.updatedAt = 'changed';
  publish();
  run('apply', /same sequence/);
  reg.sequence = 10;
  pack('zipp-flash', '1.0.0');
  publish();
  run('apply', /rollback/);
  assert.deepEqual(fs.readFileSync(live), before);
});

test('PHP aborts the whole batch on corrupt packs or unsafe entries and serialises cron jobs', opts, t => {
  const { live, dir, publish, pack, run } = fixture(t);
  const before = fs.readFileSync(live);
  pack();
  run('lock', /already|running/);
  const folder = pack('zipp-dotnet');
  publish();
  fs.writeFileSync(path.join(folder, 'zipp-dotnet-1.0.1.zip'), 'damaged');
  run('apply', /archive size or digest/);
  for (const [change, error] of [
    [{ badSignature: true }, /Signature/],
    [{ extra: { '../escape.js': 'file' } }, /unsafe ZIP/],
    [{ assets: { 'drop.php.js': 'file' } }, /unsafe ZIP/],
    [{ extra: { 'undeclared.js': 'file' } }, /unexpected archive/],
    [{ manifest: { capabilities: { defaultGranted: ['network'] } } }, /policy/],
  ]) {
    pack('zipp-dotnet', '1.0.1', change);
    publish();
    run('apply', error);
  }
  assert.equal(fs.existsSync(path.join(dir, 'zipp-flash')), false);
  assert.deepEqual(fs.readFileSync(live), before);
});
