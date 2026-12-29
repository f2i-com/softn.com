/**
 * Is this file a copy of XDB, and is every copy in an archive the one the build recorded?
 * Decided by what the module exports, as zipp-engine-copy.mjs decides it for ZIPP.
 */
import { createHash } from 'node:crypto';
import { wasmExportNames } from './zipp-engine-copy.mjs';

/** Exports XDB's web build has and no other module in a SoftN build does. */
export const XDB_ENGINE_EXPORTS = ['wasmconnection_open', 'wasmconnection_export_bytes', 'wasmdatabase_open'];

export function isXdbEngineWasm(bytes) {
  const names = wasmExportNames(bytes);
  return names !== null && XDB_ENGINE_EXPORTS.every((name) => names.includes(name));
}

/** Where FormLogic's page runs an app's own database from; there must be one. */
export const KNOWN_XDB_COPIES = [/^hosted-runtime\/assets\/container-runtime\/[0-9a-f]{12}\/engines\/xdb-wasm\.wasm$/];

/**
 * Every copy of XDB in an archive's entries (name to bytes, or to {data, mode}) against `source`
 * (xdb-release.mjs `xdbSource`): the module, and the bindings beside it. Returns the copies and
 * what is wrong, as sentences.
 */
export function archiveXdbProblems(entries, source, { known = KNOWN_XDB_COPIES } = {}) {
  const bytesOf = (name) => {
    const value = entries.get(name);
    return value === undefined || value instanceof Uint8Array ? value : value.data;
  };
  const digest = (name) => createHash('sha256').update(bytesOf(name)).digest('hex');
  const what = source.release ? `XDB ${source.release}` : 'the XDB this build staged';
  const problems = [];
  const copies = [...entries.keys()].filter((name) => isXdbEngineWasm(bytesOf(name)));
  for (const name of copies) {
    if (digest(name) !== source.sha256) problems.push(`${name} is XDB, but not ${what} (${source.sha256.slice(0, 12)})`);
    const glue = name.replace(/\.wasm$/, '.glue.js');
    if (!entries.has(glue)) problems.push(`${name} has no bindings beside it (${glue.slice(glue.lastIndexOf('/') + 1)})`);
    else if (digest(glue) !== source.glue.sha256) problems.push(`${glue} is not the bindings of ${what} (${source.glue.sha256.slice(0, 12)})`);
  }
  for (const pattern of known) if (!copies.some((name) => pattern.test(name))) problems.push(`no XDB matches ${pattern}; an app's own database runs from there`);
  return { copies, problems };
}

/**
 * What an archive says of its XDB, for whoever reads one: `release` is its softn-release.json.
 * Archives through v0.0.67 say nothing, and are as good as they were; one that says which XDB it
 * has must have that one.
 */
export function recordedXdb(release, entries) {
  if (release.xdb === undefined) return { recorded: false, problems: [] };
  const { sha256, glue } = release.xdb ?? {};
  const digest = /^[0-9a-f]{64}$/;
  if (!digest.test(sha256) || !digest.test(glue?.sha256)) return { recorded: true, problems: ['the archive names an XDB without its digests'] };
  return { recorded: true, problems: archiveXdbProblems(entries, release.xdb).problems };
}
