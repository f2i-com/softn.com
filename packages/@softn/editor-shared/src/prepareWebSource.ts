import { compiledSourcePath, isGeneratedSourceModule } from '@softn/bundle-format/source-modules';
import { withScreens } from './gameScreens';
import { isMissingChunk } from './missingChunk';

type WebEntry = string | Uint8Array;

/**
 * The compiler is not part of an editor's offline install: the first React, Vue or
 * TypeScript project fetches it. Until then this is what a preview says with no
 * connection, in place of the address of a file nobody can do anything about.
 */
async function loadCompiler() {
  try {
    return (await import('./webSourceCompiler')).prepareWebSourceFiles;
  } catch (cause) {
    if (!isMissingChunk(cause)) throw cause;
    throw new Error(navigator.onLine === false
      ? 'Go online once to download what this app needs.'
      : 'Part of the editor could not be loaded. Save your work, reload this page and try again.', { cause });
  }
}

function authoredEntries<T extends WebEntry>(entries: Record<string, T>): Record<string, T> {
  let authored = entries;
  for (const path of Object.keys(entries)) {
    if (!path.startsWith('__softn_generated__/')) continue;
    const file = entries[path];
    if (isGeneratedSourceModule(path, typeof file === 'string' ? file : new TextDecoder().decode(file))) {
      if (authored === entries) authored = { ...entries };
      delete authored[path];
    }
  }
  return authored;
}

/** Compile a snapshot. Keep every authored file, including byte-order marks and binary assets, as supplied. */
async function compiledModules(entries: Record<string, WebEntry>): Promise<Map<string, string>> {
  const decoder = new TextDecoder();
  const text = new Map<string, string>();
  for (const [path, file] of Object.entries(entries)) {
    // Pages and the manifest identify the project's framework imports. Other
    // paths establish references and output collisions without decoding large assets.
    const readsContent = compiledSourcePath(path) || /\.html?$/i.test(path) || path === 'manifest.json';
    const source = typeof file === 'string' ? file : readsContent ? decoder.decode(file) : '';
    text.set(path, source);
  }
  const prepareWebSourceFiles = await loadCompiler();
  const prepared = await prepareWebSourceFiles(text);
  return new Map([...prepared].filter(([path, source]) => isGeneratedSourceModule(path, source)));
}

export async function webPreviewEntries(files: Record<string, WebEntry>): Promise<Record<string, WebEntry>> {
  const entries = await withScreens(authoredEntries(files));
  if (!Object.keys(entries).some((path) => compiledSourcePath(path))) return entries;
  return { ...entries, ...Object.fromEntries(await compiledModules(entries)) };
}

export async function webArchiveEntries(files: Record<string, Uint8Array>): Promise<Record<string, Uint8Array>> {
  const encoder = new TextEncoder();
  const made = await withScreens<Record<string, WebEntry>>(authoredEntries(files));
  const entries = Object.fromEntries(Object.entries(made).map(([path, file]) => [path, typeof file === 'string' ? encoder.encode(file) : file]));
  if (!Object.keys(entries).some((path) => compiledSourcePath(path))) return entries;
  const output = { ...entries };
  for (const [path, source] of await compiledModules(entries)) output[path] = encoder.encode(source);
  return output;
}
