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
  const { textFiles, sidecar, appId, grantScope, manifestHint, signal } = input;
  const checkFiles =
    manifestHint && !textFiles.has('manifest.json')
      ? new Map([...textFiles, ['manifest.json', JSON.stringify(manifestHint)]])
      : textFiles;
  const containerCheck = detectWebContainer(checkFiles);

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

  const declared = sidecar
    ? parsePermissions(await sidecar())
    : textFiles.has('permission.json')
      ? parsePermissions(JSON.parse(textFiles.get('permission.json')!))
      : parsePermissions(extractPermissions(textFiles, raw) ?? { permissions: {} });

  // Kick off container chunk preload immediately so it overlaps with digest computation.
  if (typeof window !== 'undefined' && (import.meta as unknown as { env?: { MODE?: string } }).env?.MODE !== 'test') {
    void import('@softn/container/mount').catch(() => undefined);
  }
  if (manifestHint && !textFiles.has('manifest.json')) {
    textFiles.set('manifest.json', JSON.stringify(manifestHint));
  }

  signal.throwIfAborted();
  const grantKey =
    'single-grant:' + (await digest(new TextEncoder().encode(grantScope + JSON.stringify(declared))));
  signal.throwIfAborted();

  const theme: unknown = (raw.config as { theme?: unknown } | null | undefined)?.theme;
  const themeMode: unknown = theme && typeof theme === 'object' ? (theme as { mode?: unknown }).mode : undefined;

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
