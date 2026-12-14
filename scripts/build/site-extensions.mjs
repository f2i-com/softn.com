// Only the combined SoftN website opts in by default. Library builds and
// public release archives keep their separate core-only profiles.
export function configureSiteExtensions(env, args) {
  const profile = env.SOFTN_EXTENSIONS_PROFILE;
  if (profile && !['core', 'extended'].includes(profile)) {
    throw new Error('SOFTN_EXTENSIONS_PROFILE must be core or extended.');
  }
  const enabled = !args.includes('--core-only') && profile !== 'core' && env.SOFTN_WITH_EXTENSIONS !== '0';
  env.SOFTN_EXTENSIONS_PROFILE = enabled ? 'extended' : 'core';
  env.SOFTN_WITH_EXTENSIONS = enabled ? '1' : '0';
  if (enabled) env.SOFTN_EXTENSIONS_REQUIRE_SIG = '1';
  return enabled;
}
