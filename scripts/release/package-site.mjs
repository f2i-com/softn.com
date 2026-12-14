#!/usr/bin/env node
/**
 * Package `dist/` — the complete static release that `build:site` writes — as
 * one archive ready to upload to a web host, and prove the archive is right.
 *
 *   node scripts/release/package-site.mjs --tag v0.0.1 [--dist dist] [--out release] [--allow-dirty] [--development] [--with-extensions] [--with-editors]
 *
 * The archive is `softn-website-<tag>-zipp-<engine release>.zip`, the engine
 * release taken from BUILD-INFO.json so the name says what is inside. Every
 * file under dist/ is included, `.htaccess` and the other dotfiles among them
 * (a host upload that misses `.htaccess` serves brotli as text), with the
 * directory layout intact so the contents can be dropped into a document root.
 * The plain-language README.md from scripts/release/release-packages.mjs is written
 * into dist/ first, so it is the first thing a person sees after unzipping.
 *
 * dist/ is packaged only when BUILD-INFO.json says it was built from HEAD
 * (from a clean tree, unless --allow-dirty), and when nothing in it names a
 * path on the build machine (lib/build-info.mjs, lib/build-paths.mjs). A
 * development build, with source maps (`npm run build:site:dev`), is packaged
 * only with --development, as `softn-website-<tag>-zipp-<engine>-development.zip`;
 * a production deployment carries no maps.
 *
 * The writing itself — store the already-compressed files, deflate the rest,
 * refuse zip64, read the finished file back and compare every entry byte for
 * byte, write the `.sha256` sidecar — is scripts/lib/archive.mjs, shared with
 * the other package scripts so the release's archives are all made one way.
 * Written without dependencies so the release workflow and a laptop produce
 * the same bytes from the same dist/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { engineLabel } from './release-packages.mjs';
import { FRONT_DOOR, startHere } from './release-explainers.mjs';
import { writeArchive } from '../lib/archive.mjs';
import { buildInfoProblem, headRevision } from '../lib/build-info.mjs';
import { buildMachinePaths } from '../lib/build-paths.mjs';
import { pathToFileURL } from 'node:url';
import { repoRoot as root } from '../lib/paths.mjs';

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const allowDirty = args.includes('--allow-dirty');
const development = args.includes('--development');
const outDir = path.resolve(root, opt('--out') ?? 'release');
// Build and package a fresh directory while dist/ is serving installed updates.
if (args.includes('--dist') && (!opt('--dist') || opt('--dist').startsWith('--'))) fail('Expected a build directory after --dist.');
const distDir = path.resolve(root, opt('--dist') ?? 'dist');
if (distDir === root || outDir === distDir || outDir.startsWith(distDir + path.sep)) {
  fail('Choose a site build directory other than the repository root and put the archive outside that build.');
}
let tag = opt('--tag');
if (!tag) {
  // Without --tag, the archive is named for the tag on HEAD, and only that.
  try {
    tag = execFileSync('git', ['describe', '--tags', '--exact-match'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    fail('No --tag given and HEAD is not at a tag. Name the release: --tag v0.0.1');
  }
}
if (!/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag)) {
  fail(`The tag must look like v1.2.3 or v1.2.3-beta.1, not "${tag}".`);
}

function fail(message) {
  console.error(`package-site: ${message}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// What is being packaged
// ---------------------------------------------------------------------------
const infoPath = path.join(distDir, 'BUILD-INFO.json');
if (fs.lstatSync(distDir, { throwIfNoEntry: false })?.isSymbolicLink()) fail('Choose the actual site build directory.');
if (fs.lstatSync(path.join(distDir, FRONT_DOOR), { throwIfNoEntry: false })?.isSymbolicLink()) {
  fail('Refusing to replace a linked site README.');
}
if (!fs.existsSync(path.join(distDir, 'index.html')) || !fs.existsSync(infoPath)) {
  fail('dist/ is missing or incomplete. Run `npm run build:site` first.');
}
const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
// Built from this checkout's HEAD, which is what the tag names: a dist/
// left from an earlier build was packaged under whatever tag it was given.
let head;
try {
  head = headRevision(root);
} catch {
  fail('This is not a git checkout, so what dist/ was built from cannot be checked against it.');
}
const stale = buildInfoProblem(info, head, { allowDirty, development });
if (stale) fail(stale);
if (!fs.existsSync(path.join(distDir, '.htaccess'))) {
  fail('dist/.htaccess is missing; the archive would deploy without its server rules.');
}
// The engine's release tag, version or short commit, as release-packages.mjs
// spells it: it goes into the file name, and the explainers name that file.
const engine = engineLabel(info.zipp ?? {});
const archiveName = `softn-website-${tag}-zipp-${engine}${development ? '-development' : ''}.zip`;
// The plain-language explainer at the root of the archive, written into
// dist/ first so the archive and the directory it is verified against agree.
// Remove any stale precompressed twins beside README.md so hosts never serve
// an older compressed copy instead of the freshly generated explainer.
fs.rmSync(path.join(distDir, `${FRONT_DOOR}.br`), { force: true });
fs.rmSync(path.join(distDir, `${FRONT_DOOR}.gz`), { force: true });
fs.writeFileSync(path.join(distDir, FRONT_DOOR), startHere('site', { tag, engine }));

// Sorted, forward-slash, relative — the same order and names on every OS.
function walk(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}
// The directory API's state lives under data/ and is never part of a release:
// a dist/ that has been served locally holds a database, uploaded bundles and
// a config with the site's admin key, none of which belongs on another host.
// Only the rules that keep the directory unserved travel.
const DATA_KEEP = new Set(['data/.htaccess', 'data/README.txt']);
const explicitSiteExtensions = process.argv.includes('--with-extensions');
const includeEditors = args.includes('--with-editors');
const allowSiteExtensions =
  explicitSiteExtensions ||
  process.env.SOFTN_WITH_EXTENSIONS === '1' ||
  process.env.SOFTN_EXTENSIONS_PROFILE === 'extended';
const EXT_RUNTIME_PATH_RE = /(?:^|\/)container-runtime\/[0-9a-f]{12}\/extensions(?:\/|$)/;
const files = walk(distDir)
  .filter((name) => {
    if (!includeEditors && name.startsWith('editors/')) return false;
    // Never bundle operator-installed releases or private updater state.
    if (name.startsWith('zipp-updates/')) return allowSiteExtensions && ['zipp-updates/config.json', 'zipp-updates/catalogue.json'].includes(name);
    if (name === 'api/update-zipp.php' && !allowSiteExtensions) return false;
    if (name === 'data' || name.startsWith('data/')) return DATA_KEEP.has(name);
    if (name === '.softn-docs-build.json' || name.startsWith('.softn-docs-build.json.')) return false;
    if (name.startsWith('.vite/') || name.includes('/.vite/')) return false;
    if (!allowSiteExtensions && EXT_RUNTIME_PATH_RE.test(name)) return false;
    return true;
  })
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
if (includeEditors && (!files.includes('editors/catalogue.json') || !files.includes('editors/sdk.js'))) {
  fail('--with-editors requires a build with staged SoftN editors.');
}
if (allowSiteExtensions) {
  const stagedExtDirs = new Set();
  for (const name of files) {
    const m = /^((?:.*\/)?container-runtime\/[0-9a-f]{12}\/extensions)\//.exec(name);
    if (m) stagedExtDirs.add(m[1]);
  }
  if (explicitSiteExtensions && stagedExtDirs.size === 0) {
    fail('--with-extensions was passed, but dist/ contains no staged extension packs. Rebuild with SOFTN_WITH_EXTENSIONS=1 first.');
  }
  if (stagedExtDirs.size > 0) {
    for (const relExtDir of stagedExtDirs) {
      if (!files.includes(`${relExtDir}/LICENSE-RUNTIMES.txt`)) {
        fail(`Staged proprietary extension packs require LICENSE-RUNTIMES.txt inside ${relExtDir}/.`);
      }
    }
    const lockPath = path.join(root, 'extensions.lock.json');
    const syncModPath = path.join(root, 'packages/@softn/container/scripts/sync-extension-assets.mjs');
    if (fs.existsSync(lockPath) && fs.existsSync(syncModPath)) {
      const { checkStagedExtensions } = await import(pathToFileURL(syncModPath).href);
      for (const relExtDir of stagedExtDirs) {
        const res = checkStagedExtensions(path.join(distDir, relExtDir), lockPath, {
          allowPrecompressedTwins: true,
        });
        if (!res.ok) {
          fail(`Staged extension verification failed for ${relExtDir}:\n- ${res.errors.join('\n- ')}`);
        }
        const catalogue = JSON.parse(fs.readFileSync(path.join(distDir, relExtDir, 'catalogue.json'), 'utf8'));
        if (catalogue.updatePolicy) {
          const { deploymentUpdateFiles } = await import('../build/site-extensions.mjs');
          const expected = deploymentUpdateFiles(JSON.parse(fs.readFileSync(lockPath, 'utf8')), catalogue);
          for (const [name, data] of Object.entries(expected)) {
            const file = path.join(distDir, 'zipp-updates', name);
            if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== JSON.stringify(data, null, 2) + '\n') {
              fail('Rebuild the site before packaging. zipp-updates/' + name + ' is missing or has changed.');
            }
          }
        }
      }
    }
  }
}
if (files.length === 0) fail('dist/ has no files.');
for (const required of DATA_KEEP) {
  if (!files.includes(required)) fail(`dist/${required} is missing; the directory would deploy unprotected.`);
}
for (const name of files) {
  if (/\.sqlite$/.test(name) || name === 'data/config.json' || name === 'data/seeded') fail(`${name}: the directory's state must not ship`);
}
// A development build's source maps ship in a development package, for
// reading an error report against it; the build machine's paths never do
// (lib/build-paths.mjs).
const machine = buildMachinePaths(distDir, files, root);
if (machine.length > 0) {
  fail(`${machine.slice(0, 10).join('; ')}${machine.length > 10 ? `; and ${machine.length - 10} more` : ''}. Build the site again (npm run build:site), which leaves such maps out.`);
}

// ---------------------------------------------------------------------------
// Write, read back, compare
// ---------------------------------------------------------------------------
fs.mkdirSync(outDir, { recursive: true });
const archivePath = path.join(outDir, archiveName);
let result;
try {
  result = writeArchive(
    files.map((name) => [name, fs.readFileSync(path.join(distDir, name))]),
    archivePath,
    // Entry timestamps: the build's own time, so two archives of one build agree.
    { stamp: new Date(info.builtAt ?? Date.now()) }
  );
} catch (error) {
  fail(error.message);
}
if (!result.entries.some((e) => e.name === '.htaccess')) {
  fs.rmSync(archivePath, { force: true });
  fail('.htaccess is not in the archive');
}

const mb = (n) => (n / 1048576).toFixed(1);
console.log(`package-site: ${archiveName}`);
console.log(`  ${result.entries.length} files, ${mb(result.rawBytes)} MB in dist/ -> ${mb(result.size)} MB archived`);
console.log(`  ${result.entries.filter((e) => e.method === 0).length} stored (${mb(result.storedBytes)} MB), ${result.entries.filter((e) => e.method === 8).length} deflated (${mb(result.deflatedBytes)} MB)`);
console.log(`  softn ${String(info.softn?.revision ?? '').slice(0, 7)}${info.softn?.dirty ? ' (dirty)' : ''}, zipp ${engine}, built ${info.builtAt ?? 'unknown'}`);
console.log(`  read back and compared byte for byte with dist/: all ${result.entries.length} entries identical`);
console.log(`  sha256 ${result.sha256}`);
console.log(`  ${path.relative(root, archivePath)}`);
