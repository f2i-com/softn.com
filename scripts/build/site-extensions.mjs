// Only the combined SoftN website opts in by default. Library builds and
// public release archives keep their separate core-only profiles.
import fs from 'node:fs';
import path from 'node:path';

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

/** Frozen bootstrap for the CLI. Never let a remote registry add runtimes to
 * a site built with SOFTN_EXTENSIONS_RUNTIMES, or supply its own trust keys. */
export function deploymentUpdateFiles(lock, catalogue) {
  const runtimes = {};
  const policy = catalogue.updatePolicy;
  if (catalogue.repository !== lock.registry.repository || !policy ||
      policy.minSequence !== lock.registry.minSequence ||
      !policy.trustedKeys.some(key => key.status === 'active' && key.purpose === 'release-signing')) {
    throw new Error('Missing signed extension update policy for this site.');
  }
  for (const [id, entry] of Object.entries(catalogue.runtimes)) {
    const pin = lock.runtimes[id];
    if (!Object.hasOwn(lock.runtimes, id) || entry.runtimeId !== id || !entry.signed ||
        entry.version !== pin.version || entry.archiveSha256 !== pin.archiveSha256 ||
        entry.manifestSha256 !== pin.manifestSha256) {
      throw new Error('Mismatch between signed release and deployment pins for ' + id);
    }
    runtimes[id] = { ...pin, enabled: true };
  }
  return {
    'config.json': {
      schemaVersion: 1, registry: lock.registry, trustedKeys: lock.trustedKeys,
      revokedKeyIds: lock.revokedKeyIds ?? [], license: lock.license,
      licenseVersion: lock.licenseVersion, licenseSha256: lock.licenseSha256, runtimes,
    },
    'catalogue.json': {
      catalogueSchemaVersion: 1, repository: lock.registry.repository, license: lock.license,
      registrySequence: lock.registry.minSequence, registrySha256: lock.registry.registrySha256, runtimes: {},
    },
  };
}

export function stageSiteUpdates(root, outDir, runtimeUrl) {
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const files = deploymentUpdateFiles(
    read(path.join(root, 'extensions.lock.json')),
    read(path.join(outDir, runtimeUrl, 'extensions/catalogue.json'))
  );
  const target = path.join(outDir, 'zipp-updates');
  fs.mkdirSync(target);
  for (const [name, data] of Object.entries(files)) {
    fs.writeFileSync(path.join(target, name), JSON.stringify(data, null, 2) + '\n');
  }
}
