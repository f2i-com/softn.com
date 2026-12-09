// release/softn-app-private-vVERSION.zip: the built webroot/ and
// private/ of apps/softn-single-private with the licences, the third-party
// inventory, the deployment guide and the plain-language README.md beside
// them. Written and verified through scripts/lib/archive.mjs like every
// release archive.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { FRONT_DOOR, startHere } from './release-explainers.mjs';
import { writeArchive } from '../lib/archive.mjs';
import { releasePrivateFiles } from '../../apps/softn-single-private/scripts/shell.mjs';
import { repoRoot as root } from '../lib/paths.mjs';
import { extensionsProfileEnabled } from '../build/container-runtime-assets.mjs';
import { checkStagedExtensions } from '../../packages/@softn/container/scripts/sync-extension-assets.mjs';

const dist = path.join(root, 'apps/softn-single-private/dist');
for (const name of [
  'webroot/index.php',
  'webroot/softn-serve.php',
  'webroot/.htaccess',
  'private/shell.html',
  'private/serve.config.php',
  'private/app.softn',
  'private/.htaccess',
])
  if (!fs.existsSync(path.join(dist, name)))
    throw Error('Build the PHP-served runtime first: missing ' + name);
const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-single-private-notices-'));
try {
  execFileSync(
    process.execPath,
    [path.join(root, 'scripts/licenses/generate-third-party-notices.mjs'), '--out-dir', stagingDir],
    { cwd: root, stdio: 'inherit' }
  );
  for (const name of ['LICENSE', 'NOTICE'])
    fs.copyFileSync(path.join(root, name), path.join(stagingDir, name));
  fs.copyFileSync(path.join(root, 'docs/engineering/SINGLE_APP_PRIVATE.md'), path.join(stagingDir, 'DEPLOYMENT.md'));
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  // The plain-language explainer, first thing in the archive; DEPLOYMENT.md is the detailed guide it points to.
  fs.writeFileSync(path.join(stagingDir, FRONT_DOOR), startHere('private', { tag: 'v' + version }));
  const explicitExtensionsFlag = process.argv.includes('--with-extensions');
  const allowExtensions = explicitExtensionsFlag || extensionsProfileEnabled();
  const EXT_DIR_RE = /(?:^|\/)container-runtime\/[0-9a-f]{12}\/extensions\/?$/;
  const stagedExtDirs = new Set();
  const entries = {};
  const collect = (dir, relative = '') => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.name === '.vite') continue;
      const key = relative + item.name;
      if (item.isDirectory()) {
        if (EXT_DIR_RE.test(key)) {
          if (!allowExtensions) continue;
          stagedExtDirs.add(path.join(dir, item.name));
        }
        collect(path.join(dir, item.name), key + '/');
      } else if (item.isFile()) {
        if (key.endsWith('.map')) continue;
        entries[key] = fs.readFileSync(path.join(dir, item.name));
      }
    }
  };
  collect(stagingDir, '');
  // Explicitly collect only webroot/ from dist (private/ is assembled from releasePrivateFiles below,
  // and licences/guides are staged in stagingDir without mutating dist/ in place).
  collect(path.join(dist, 'webroot'), 'webroot/');
  const entryKeys = Object.keys(entries);
  const hasExtFiles = entryKeys.some((k) => /(?:^|\/)container-runtime\/[0-9a-f]{12}\/extensions\//.test(k));
  if (explicitExtensionsFlag && !hasExtFiles) {
    throw new Error('--with-extensions was requested, but apps/softn-single-private/dist/webroot contains no staged extension packs. Rebuild with SOFTN_WITH_EXTENSIONS=1 first.');
  }
  if (hasExtFiles) {
    if (!entryKeys.some((k) => /(?:^|\/)container-runtime\/[0-9a-f]{12}\/extensions\/LICENSE-RUNTIMES\.txt$/.test(k))) {
      throw new Error('Proprietary runtime extensions require extensions/LICENSE-RUNTIMES.txt in the packaged archive.');
    }
    const lockPath = path.join(root, 'extensions.lock.json');
    if (fs.existsSync(lockPath)) {
      for (const extDir of stagedExtDirs) {
        const res = checkStagedExtensions(extDir, lockPath, { allowPrecompressedTwins: true });
        if (!res.ok) {
          throw new Error(`Staged extension verification failed for ${extDir}:\n- ${res.errors.join('\n- ')}`);
        }
      }
    }
  }
  for (const [name, bytes] of Object.entries(
    releasePrivateFiles(fs.readFileSync(path.join(dist, 'private/shell.html')))
  ))
    entries['private/' + name] = Buffer.from(bytes);
  const output = path.join(root, 'release', 'softn-app-private-v' + version + '.zip');
  const result = writeArchive(entries, output);
  console.log(
    output + '\n' + result.size + ' bytes; ' + result.entries.length + ' files; SHA-256 ' + result.sha256
  );
} finally {
  fs.rmSync(stagingDir, { recursive: true, force: true });
}
