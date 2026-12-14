import assert from 'node:assert/strict';
import test from 'node:test';
import { configureSiteExtensions, deploymentUpdateFiles } from './site-extensions.mjs';
import { extensionsProfileEnabled } from './container-runtime-assets.mjs';

test('combined website enables signed packs and honours a runtime selection', () => {
  const env = { SOFTN_EXTENSIONS_RUNTIMES: 'zipp-dotnet,zipp-flash', SOFTN_EXTENSIONS_REQUIRE_SIG: '0' };
  assert.equal(extensionsProfileEnabled(env), false);
  assert.equal(configureSiteExtensions(env, []), true);
  assert.equal(extensionsProfileEnabled(env), true);
  assert.equal(env.SOFTN_EXTENSIONS_REQUIRE_SIG, '1');
  assert.equal(env.SOFTN_EXTENSIONS_RUNTIMES, 'zipp-dotnet,zipp-flash');
});

test('core-only website builds take precedence over inherited extension flags', () => {
  for (const [env, args] of [
    [{ SOFTN_WITH_EXTENSIONS: '1' }, ['--core-only']],
    [{ SOFTN_WITH_EXTENSIONS: '1', SOFTN_EXTENSIONS_PROFILE: 'core' }, []],
    [{ SOFTN_WITH_EXTENSIONS: '0', SOFTN_EXTENSIONS_PROFILE: 'extended' }, []],
  ]) {
    assert.equal(configureSiteExtensions(env, args), false);
    assert.equal(extensionsProfileEnabled(env), false);
  }
  assert.throws(() => configureSiteExtensions({ SOFTN_EXTENSIONS_PROFILE: 'invalid' }, []));
});

test('the PHP updater is bound to exactly the verified site selection and signing policy', () => {
  const pin = { version: '1.2.3', manifestSha256: 'a'.repeat(64), archiveSha256: 'b'.repeat(64) };
  const lock = {
    registry: { repository: 'https://github.com/f2i-com/zipp-extensions', minSequence: 9, registrySha256: 'c'.repeat(64) },
    trustedKeys: [{ status: 'active', purpose: 'release-signing' }], license: 'LicenseRef-ZIPP-Runtime-Proprietary',
    runtimes: { 'zipp-flash': pin, 'zipp-android': pin },
  };
  const entry = { ...pin, runtimeId: 'zipp-flash', signed: true };
  const catalogue = {
    repository: lock.registry.repository, runtimes: { 'zipp-flash': entry },
    updatePolicy: { minSequence: 9, trustedKeys: lock.trustedKeys },
  };
  const files = deploymentUpdateFiles(lock, catalogue);
  assert.deepEqual(files['config.json'].runtimes, { 'zipp-flash': { ...pin, enabled: true } });
  assert.deepEqual(files['catalogue.json'].runtimes, {});
  assert.equal(files['catalogue.json'].registrySequence, 9);
  assert.throws(() => deploymentUpdateFiles(lock, { ...catalogue, updatePolicy: undefined }), /policy/);
  entry.signed = false;
  assert.throws(() => deploymentUpdateFiles(lock, catalogue), /Mismatch/);
  entry.signed = true;
  entry.manifestSha256 = 'x'.repeat(64);
  assert.throws(() => deploymentUpdateFiles(lock, catalogue), /Mismatch/);
});
