/**
 * Zero-React single-app bundle assembly.
 *
 * Prepares BOTH modern HTML/JS/TS/React/Vue/PHP/Rust/Python v2 containers AND
 * legacy SoftN v1 `.ui` + `.logic` + `.xdb` bundles for direct execution inside
 * `@softn/container` (using `crates/softn-wasm` for `.ui` compilation) with ZERO
 * React, ZERO `@softn/components`, and ZERO `@softn/core` renderer imports.
 */
import type { PermissionConfig } from '@softn/core';
import { ManifestError } from '@softn/core/web-host';
import { extractPermissions, type BundleManifest } from '@softn/runtime-shell/bundleFiles';
import { WEB_CONTAINER_SOURCE_SENTINEL, detectWebContainer } from '@softn/runtime-shell/containerBundle';
import { digest, parsePermissions } from './config';

export function mark(name: string): void {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark(name);
  }
}

export interface AssembleContainerInput {
  textFiles: Map<string, string>;
  hasBinary?: (path: string) => boolean;
  binaryKeys?: Iterable<string>;
  fallbackName?: string;
  readManifest: () => BundleManifest;
  sidecar?: () => Promise<unknown>;
  appId: string;
  grantScope: string;
  manifestHint?: Record<string, unknown>;
  signal: AbortSignal;
}

export interface AssembledContainerApplication {
  raw: BundleManifest;
  declared: PermissionConfig;
  grantKey: string;
  appId: string;
  textFiles: Map<string, string>;
  execution: 'worker';
  themeMode: unknown;
  webContainer: true;
  source: string;
  logicBasePath?: string;
  preIncludedLogicPaths: string[];
  languages: string[];
}

export async function assembleContainerApplication(
  input: AssembleContainerInput
): Promise<AssembledContainerApplication> {
  const { textFiles, hasBinary, binaryKeys, fallbackName, sidecar, appId, grantScope, manifestHint, signal } = input;
  const manifestHintJson = manifestHint && !textFiles.has('manifest.json') ? JSON.stringify(manifestHint) : null;
  const checkFiles = (manifestHintJson !== null
    ? {
        get size() { return textFiles.size + 1; },
        has: (k: string) => k === 'manifest.json' || textFiles.has(k),
        get: (k: string) => (k === 'manifest.json' ? manifestHintJson : textFiles.get(k)),
        keys: () => (function* () { yield* textFiles.keys(); yield 'manifest.json'; })(),
        values: () => (function* () { yield* textFiles.values(); yield manifestHintJson; })(),
        entries: () => (function* () { yield* textFiles.entries(); yield ['manifest.json', manifestHintJson] as [string, string]; })(),
        forEach: (cb: (v: string, k: string, m: ReadonlyMap<string, string>) => void, thisArg?: unknown) => {
          textFiles.forEach((v, k) => cb.call(thisArg, v, k, checkFiles));
          cb.call(thisArg, manifestHintJson, 'manifest.json', checkFiles);
        },
        [Symbol.iterator]() { return this.entries(); },
      }
    : textFiles) as ReadonlyMap<string, string>;
  const containerCheck = detectWebContainer(checkFiles, hasBinary, fallbackName, binaryKeys);

  let raw: BundleManifest;
  if (containerCheck.inferredManifest) {
    raw = containerCheck.inferredManifest;
  } else {
    try {
      raw = input.readManifest();
    } catch (e) {
      throw Error(`Invalid application manifest: ${e instanceof ManifestError ? e.message : String(e)}`);
    }
  }

  let declared: PermissionConfig;
  if (sidecar) {
    declared = parsePermissions(await sidecar());
  } else if (textFiles.has('permission.json')) {
    let parsedPerm: unknown;
    try {
      parsedPerm = JSON.parse(textFiles.get('permission.json')!);
    } catch (e) {
      throw Error(`Invalid permission declaration in permission.json: ${e instanceof Error ? e.message : String(e)}`);
    }
    declared = parsePermissions(parsedPerm);
  } else {
    declared = parsePermissions(extractPermissions(textFiles, raw) ?? { permissions: {} });
  }

  if (manifestHint && !textFiles.has('manifest.json')) {
    textFiles.set('manifest.json', JSON.stringify(manifestHint));
  }

  signal.throwIfAborted();
  const grantKey =
    'single-grant:' + (await digest(new TextEncoder().encode(grantScope + JSON.stringify(declared))));
  signal.throwIfAborted();

  const theme: unknown = (raw.config as { theme?: unknown } | null | undefined)?.theme;
  const nestedThemeMode: unknown =
    theme && typeof theme === 'object' ? (theme as { mode?: unknown }).mode : undefined;
  const topTheme: unknown = (raw as unknown as { theme?: unknown }).theme;
  const themeMode: unknown = nestedThemeMode ?? (typeof topTheme === 'string' ? topTheme : undefined);

  return {
    raw,
    declared,
    grantKey,
    appId,
    textFiles,
    execution: 'worker',
    themeMode,
    webContainer: true,
    source: WEB_CONTAINER_SOURCE_SENTINEL,
    logicBasePath: undefined,
    preIncludedLogicPaths: [],
    languages: [],
  };
}
