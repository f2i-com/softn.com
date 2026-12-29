#!/usr/bin/env node
/**
 * Which engines a release ships, taken from their bytes, and whether they are the ones the
 * release before it shipped.
 *
 *   node scripts/release/release-engines.mjs --tag vX.Y.Z --out release [--site dist]
 *
 * Writes `softn-engines-<tag>.json` (and its .sha256) into --out: ZIPP's and XDB's release, the
 * digest of each release's SHA256SUMS, and the digest of every engine file the container serves.
 * Both are read from what was installed and staged, each file held to its release's checksums, and
 * every engine found in the built site has to be one of them. The record goes on the release, so
 * the next one has something to be compared with.
 *
 * Then compares it with the record on the newest release before this one and writes to
 * GITHUB_OUTPUT: `changed` (true or false), `why`, and `previous` (that release's tag). A release
 * whose engines changed has to pass the compatibility suite, whatever else is skipped
 * (.github/workflows/release.yml). What cannot be compared counts as changed: a release without a
 * record, an answer that did not come, a record that is not the one published.
 *
 * Runs after the packages and the site are built. Exits 1 only when this build's own engines are
 * wrong; not finding the release before is an answer, not a failure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkZippProvenance } from '../lib/zipp-provenance.mjs';
import { isZippEngineWasm, isZippTorchPackageWasm } from '../lib/zipp-engine-copy.mjs';
import { isXdbEngineWasm } from '../lib/xdb-engine-copy.mjs';
import { XDB_ENGINES_DIR, readSums, readXdbSource } from '../../packages/@softn/container/scripts/xdb-release.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const REPOSITORY = 'f2i-com/softn.com';
const VERSION = /^v(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;
const HEX = /^[0-9a-f]{64}$/;

export const RECORD_FORMAT = 1;
export const recordName = (tag) => `softn-engines-${tag}.json`;

/** ZIPP's release file behind each engine the container serves. */
const zippFile = (name, version) => {
  const tier = /^zipp-(.+)\.wasm$/.exec(name)?.[1];
  if (tier === 'torch') return `zipp-${version}-torch-package.wasm`;
  return `zipp-${version}-${tier.startsWith('javascript') ? tier : `javascript-${tier}`}.wasm`;
};

/** The engines of this build. Throws where one is not the file its release names. */
export function readEngines({ tag, wasmDir = path.join(root, 'packages/@softn/core/wasm-zipp'), enginesDir = XDB_ENGINES_DIR, xdbSourceFile } = {}) {
  const zipp = JSON.parse(fs.readFileSync(path.join(wasmDir, 'SOURCE.json'), 'utf8'));
  checkZippProvenance(zipp, wasmDir, { check: true });
  const sumsText = fs.readFileSync(path.join(wasmDir, 'RELEASE-SHA256SUMS'));
  if (sha256(sumsText) !== zipp.sumsSha256) throw new Error(`RELEASE-SHA256SUMS beside ZIPP is not the ${zipp.sumsSha256} its SOURCE.json records`);
  const sums = readSums(sumsText);
  const files = {};
  for (const name of fs.readdirSync(enginesDir).filter((file) => /^zipp-.*\.wasm$/.test(file)).sort()) {
    const digest = sha256(fs.readFileSync(path.join(enginesDir, name)));
    const published = zippFile(name, zipp.version);
    if (sums.get(published) !== digest) throw new Error(`the staged ${name} is not ${published} of ZIPP ${zipp.release}`);
    files[name] = digest;
  }
  if (!Object.keys(files).length) throw new Error(`${enginesDir} has no ZIPP engines (npm run build -w @softn/container)`);
  const xdb = readXdbSource({ ...(xdbSourceFile ? { file: xdbSourceFile } : {}), enginesDir, release: true });
  return {
    formatVersion: RECORD_FORMAT,
    tag,
    zipp: { release: zipp.release, revision: zipp.revision, sumsSha256: zipp.sumsSha256, files: { [zipp.artifact]: zipp.sha256, ...files } },
    xdb: { release: xdb.release, sumsSha256: xdb.sumsSha256, files: { [xdb.artifact]: xdb.sha256 } },
  };
}

/** Every engine in a built site, whatever it is called there, has to be one of the record's. Returns how many there are and what is wrong. */
export function siteEngineProblems(dir, record) {
  const known = new Set([...Object.values(record.zipp.files), ...Object.values(record.xdb.files)]);
  const problems = [];
  const found = { zipp: 0, xdb: 0 };
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.wasm')) continue;
    const file = path.join(entry.parentPath, entry.name);
    const bytes = fs.readFileSync(file);
    const kind = isXdbEngineWasm(bytes) ? 'xdb' : isZippEngineWasm(bytes) || isZippTorchPackageWasm(bytes) ? 'zipp' : null;
    if (!kind) continue;
    found[kind]++;
    if (!known.has(sha256(bytes))) problems.push(`${path.relative(dir, file).replaceAll('\\', '/')} is ${kind === 'xdb' ? 'XDB' : 'ZIPP'}, and not a file of ${kind === 'xdb' ? record.xdb.release : record.zipp.release}`);
  }
  for (const [kind, name] of [['zipp', 'ZIPP'], ['xdb', 'XDB']]) if (!found[kind]) problems.push(`the site carries no ${name}`);
  return { found, problems };
}

/** Whether `current` has other engines than `previous`, and what says so. */
export function compareEngines(current, previous) {
  if (!previous?.record) return { changed: true, why: previous?.why ?? 'the release before has no record of its engines' };
  const before = previous.record;
  const why = [];
  for (const [id, name] of [['zipp', 'ZIPP'], ['xdb', 'XDB']]) {
    const [was, is] = [before[id], current[id]];
    if (was.release !== is.release) why.push(`${name} ${was.release} became ${is.release}`);
    else if (was.sumsSha256 !== is.sumsSha256) why.push(`${name} ${is.release} is not the one ${before.tag} shipped (its checksums differ)`);
    else {
      const names = [...new Set([...Object.keys(was.files), ...Object.keys(is.files)])].sort().filter((file) => was.files[file] !== is.files[file]);
      if (names.length) why.push(`${name} ${is.release} is shipped with other files than in ${before.tag} (${names.join(', ')})`);
    }
  }
  return why.length ? { changed: true, why: why.join('; ') } : { changed: false, why: `the same files as in ${before.tag}: ZIPP ${current.zipp.release}, XDB ${current.xdb.release}` };
}

/** Newest first; a pre-release comes before the release of the same number. */
function order(a, b) {
  const [x, y] = [VERSION.exec(a), VERSION.exec(b)];
  for (const n of [1, 2, 3]) if (Number(x[n]) !== Number(y[n])) return Number(y[n]) - Number(x[n]);
  if (x[4] === y[4]) return 0;
  return !x[4] ? -1 : !y[4] ? 1 : y[4].localeCompare(x[4], 'en', { numeric: true });
}

/** A record as it was published, or why it cannot be used. */
export function checkRecord(record, tag) {
  if (record?.formatVersion !== RECORD_FORMAT) return `the record of ${tag} is of a form this script does not read`;
  if (record.tag !== tag) return `the record on ${tag} says it is of ${record.tag}`;
  for (const id of ['zipp', 'xdb']) {
    const engine = record[id];
    if (!engine?.release || !HEX.test(engine.sumsSha256 ?? '') || !engine.files || !Object.keys(engine.files).length || !Object.values(engine.files).every((digest) => HEX.test(digest))) return `the record of ${tag} does not say which ${id.toUpperCase()} it was`;
  }
  return null;
}

/** The record on the newest published release before `tag`: { tag, record }, or { tag?, why } where there is none to be had. */
export async function previousEngines({ tag, repository = REPOSITORY, token, fetch: fetchImpl = globalThis.fetch } = {}) {
  const api = `https://api.github.com/repos/${repository}`;
  const headers = (accept) => ({ Accept: accept, 'User-Agent': 'softn-release-engines', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) });
  try {
    const listed = await fetchImpl(`${api}/releases?per_page=100`, { headers: headers('application/vnd.github+json'), signal: AbortSignal.timeout(30_000) });
    if (!listed.ok) return { why: `the releases could not be read (${listed.status})` };
    const release = (await listed.json())
      .filter((one) => !one.draft && !one.prerelease && VERSION.test(one.tag_name) && order(tag, one.tag_name) < 0)
      .sort((a, b) => order(a.tag_name, b.tag_name))[0];
    if (!release) return { why: `there is no release before ${tag}` };
    const before = release.tag_name;
    const asset = release.assets?.find((one) => one.name === recordName(before));
    if (!asset) return { tag: before, why: `${before} was released without a record of its engines` };
    const answer = await fetchImpl(`${api}/releases/assets/${asset.id}`, { headers: headers('application/octet-stream'), signal: AbortSignal.timeout(30_000) });
    if (!answer.ok) return { tag: before, why: `the record of ${before} could not be read (${answer.status})` };
    const bytes = Buffer.from(await answer.arrayBuffer());
    if (asset.digest && asset.digest !== `sha256:${sha256(bytes)}`) return { tag: before, why: `the record of ${before} is not the file GitHub has the digest of` };
    const record = JSON.parse(bytes.toString('utf8'));
    const wrong = checkRecord(record, before);
    return wrong ? { tag: before, why: wrong } : { tag: before, record };
  } catch (error) {
    return { why: `the release before could not be asked for (${error.message})` };
  }
}

async function main(args, env = process.env) {
  const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const tag = opt('--tag');
  if (!VERSION.test(tag ?? '')) throw new Error('pass --tag vX.Y.Z');
  const out = path.resolve(root, opt('--out') ?? 'release');
  const record = readEngines({ tag });
  const { found, problems } = siteEngineProblems(path.resolve(root, opt('--site') ?? 'dist'), record);
  if (problems.length) throw new Error(`the built site's engines:\n  - ${problems.join('\n  - ')}`);
  const bytes = Buffer.from(JSON.stringify(record, null, 2) + '\n');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, recordName(tag)), bytes);
  fs.writeFileSync(path.join(out, `${recordName(tag)}.sha256`), `${sha256(bytes)}  ${recordName(tag)}\n`);
  console.log(`${recordName(tag)}: ZIPP ${record.zipp.release} (${found.zipp} copies in the site), XDB ${record.xdb.release} (${found.xdb})`);
  const previous = await previousEngines({ tag, repository: env.GITHUB_REPOSITORY || REPOSITORY, token: env.GITHUB_TOKEN });
  const { changed, why } = compareEngines(record, previous);
  const line = changed ? `Engines changed, or cannot be compared: ${why}. The compatibility suite has to pass.` : `Engines unchanged: ${why}.`;
  console.log(line);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `changed=${changed}\nwhy=${why.replace(/[\r\n]+/g, ' ')}\nprevious=${previous.tag ?? ''}\n`);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`release-engines: ${error.message}`);
    process.exitCode = 1;
  });
}
