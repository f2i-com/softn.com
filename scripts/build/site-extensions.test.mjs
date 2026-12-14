import assert from 'node:assert/strict';
import test from 'node:test';
import { configureSiteExtensions } from './site-extensions.mjs';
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
