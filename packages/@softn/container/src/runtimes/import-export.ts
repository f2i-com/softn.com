/**
 * Standalone application inspection and portable `.softn` bundle builder for
 * sibling ZIPP runtime extensions (`.exe`/`.dll`, `.swf`/`.zbc`, `.apk`/`.dex`/`.jar`,
 * authorised unencrypted `.ipa`/Mach-O, Office VBA/Access/Excel, and BI PBIP/`bi-native`).
 *
 * Preserves original application bytes and supporting dependencies with safe
 * default-deny `permission.json` (`{ "permissions": {} }`).
 */

import { zipSync } from 'fflate';
import { MAX_ZIP_FILE_BYTES, openBundleArchive, sha256Hex, validateBundleEntries, type BundleValidationResult } from '@softn/bundle-format';
import { formatExtensionLicensingNotice } from './licensing';
import { inspectGuestBinaryFormat, type BinarySignatureInspection } from './sniff';
import {
  ExtensionRuntimeError,
  PROPRIETARY_EXTENSION_LICENSE_ID,
  type ApplicationRuntimeConfig,
  type ExtensionDisplayConfig,
  type ExtensionRuntimeId,
} from './types';

function sanitizeFileName(raw: string): string {
  const base = raw.replace(/\\/g, '/').split('/').pop() ?? 'app.bin';
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '');
  return cleaned || 'app.bin';
}

function sanitizeRelativeDepPath(raw: string): string | null {
  const norm = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm || norm.includes(':') || norm.split('/').some((p) => !p || p === '.' || p === '..')) {
    return null;
  }
  return norm;
}

export interface StandaloneImportInspection extends BinarySignatureInspection {
  fileName: string;
  byteLength: number;
  licensingNotice: string | null;
}

export function inspectStandaloneApplication(
  bytes: Uint8Array,
  fileName: string
): StandaloneImportInspection {
  const sig = inspectGuestBinaryFormat(bytes, fileName);
  return {
    ...sig,
    fileName,
    byteLength: bytes.byteLength,
    licensingNotice: sig.runtimeId
      ? formatExtensionLicensingNotice(sig.runtimeId, undefined, sig.runtimeId === 'zipp-ios')
      : null,
  };
}

export interface ExportExtensionBundleOptions {
  /** Human-readable application display name (1..64 chars). */
  name: string;
  /** Application version string (default `'1.0.0'`). */
  version?: string;
  /** Optional description for SoftN cards. */
  description?: string;
  /** Entry binary filename (placed under `app/<filename>`). */
  fileName: string;
  /** Raw entry binary bytes. */
  bytes: Uint8Array;
  /** Optional supporting dependency files relative to `app/`. */
  dependencies?: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array>;
  /** Optional explicit runtime override (must agree with bounded signature inspection unless forced off). */
  runtimeId?: ExtensionRuntimeId;
  /** Optional exact tested runtime version recorded for reproducibility. */
  runtimeVersion?: string;
  /** Optional startup arguments. */
  args?: string[];
  /** Optional viewport sizing hint. */
  display?: ExtensionDisplayConfig;
  /** Required acknowledgement when exporting an experimental `zipp-ios` bundle. */
  acknowledgeExperimental?: boolean;
}

export interface ExportedExtensionBundle {
  bytes: Uint8Array;
  sha256: string;
  manifest: Record<string, unknown>;
  applicationRuntime: ApplicationRuntimeConfig;
  validation: BundleValidationResult;
  licensingNotice: string;
}

/**
 * Inspect and package an authorised binary into a portable, validated `.softn`
 * archive with safe default-deny permissions and proprietary runtime disclosure.
 */
export async function exportExtensionSoftnBundle(
  options: ExportExtensionBundleOptions
): Promise<ExportedExtensionBundle> {
  const inspection = inspectGuestBinaryFormat(options.bytes, options.fileName);
  if (inspection.encrypted) {
    throw new ExtensionRuntimeError('unsupported-format', inspection.summary, {
      runtimeId: inspection.runtimeId ?? options.runtimeId,
    });
  }
  const runtimeId = options.runtimeId ?? inspection.runtimeId;
  if (!runtimeId || !inspection.detected) {
    throw new ExtensionRuntimeError('unsupported-format', inspection.summary);
  }
  if (options.runtimeId && inspection.runtimeId && options.runtimeId !== inspection.runtimeId) {
    throw new ExtensionRuntimeError(
      'unsupported-format',
      `Requested runtime "${options.runtimeId}" disagrees with detected binary signature for "${inspection.runtimeId}" (${inspection.summary}).`,
      { runtimeId: options.runtimeId }
    );
  }
  if (runtimeId === 'zipp-ios' && options.acknowledgeExperimental !== true) {
    throw new ExtensionRuntimeError(
      'experimental-required',
      'Exporting a zipp-ios bundle requires acknowledgeExperimental: true.',
      { runtimeId: 'zipp-ios' }
    );
  }

  const safeEntryFile = sanitizeFileName(options.fileName);
  const entryPath = `app/${safeEntryFile}`;
  const cleanName = options.name.trim().slice(0, 64) || safeEntryFile.slice(0, 64);
  const version = (options.version ?? '1.0.0').trim() || '1.0.0';

  const applicationRuntime: ApplicationRuntimeConfig = {
    id: runtimeId,
    adapterApiVersion: 1,
    entry: entryPath,
    ...(inspection.format ? { format: inspection.format } : {}),
    ...(options.runtimeVersion ? { runtimeVersion: options.runtimeVersion } : {}),
    ...(inspection.optionalModules && inspection.optionalModules.length > 0
      ? { optionalModules: inspection.optionalModules }
      : {}),
    ...(options.args && options.args.length > 0 ? { args: options.args } : {}),
    ...(options.display ? { display: options.display } : {}),
    ...(runtimeId === 'zipp-ios' ? { experimentalAcknowledged: true } : {}),
  };

  const manifest: Record<string, unknown> = {
    engine: 2,
    name: cleanName,
    version,
    description:
      options.description?.trim() ||
      `Packaged ${runtimeId} application (requires ${PROPRIETARY_EXTENSION_LICENSE_ID} runtime extension).`,
    main: entryPath,
    applicationRuntime,
  };

  const encoder = new TextEncoder();
  const entries = new Map<string, Uint8Array>();
  entries.set('manifest.json', encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`));
  // Default-deny permissions: the user must explicitly approve any future capability.
  entries.set('permission.json', encoder.encode(`${JSON.stringify({ permissions: {} }, null, 2)}\n`));
  entries.set(entryPath, options.bytes);

  if (options.dependencies) {
    const depObj = options.dependencies as unknown;
    const isMapLike =
      typeof depObj === 'object' &&
      depObj !== null &&
      typeof (depObj as ReadonlyMap<string, Uint8Array>).entries === 'function' &&
      typeof (depObj as ReadonlyMap<string, Uint8Array>).get === 'function';
    const depEntries = isMapLike
      ? [...(depObj as ReadonlyMap<string, Uint8Array>).entries()]
      : Object.entries(options.dependencies as Record<string, Uint8Array>);
    for (const [rel, data] of depEntries) {
      const safeRel = sanitizeRelativeDepPath(rel);
      if (!safeRel) {
        throw new ExtensionRuntimeError('unsupported-format', `Unsafe dependency path "${rel}"`);
      }
      const target = safeRel.startsWith('app/') ? safeRel : `app/${safeRel}`;
      if (target === entryPath) continue;
      if (entries.has(target)) {
        throw new ExtensionRuntimeError(
          'unsupported-format',
          `Duplicate normalized dependency path "${target}" (from "${rel}").`
        );
      }
      entries.set(target, data);
    }
  }

  const validation = validateBundleEntries(entries);
  if (!validation.valid) {
    throw new ExtensionRuntimeError(
      'unsupported-format',
      `Exported .softn bundle failed validation: ${validation.errors.join('; ')}`,
      { runtimeId }
    );
  }

  for (const [key, data] of entries) {
    if (data.byteLength > MAX_ZIP_FILE_BYTES) {
      throw new ExtensionRuntimeError(
        'budget',
        `Bundle entry "${key}" (${data.byteLength} bytes) exceeds MAX_ZIP_FILE_BYTES (${MAX_ZIP_FILE_BYTES}).`,
        { runtimeId }
      );
    }
  }
  const zipInput: Record<string, Uint8Array> = {};
  for (const key of [...entries.keys()].sort()) {
    zipInput[key] = entries.get(key)!;
  }
  const bytes = zipSync(zipInput, { level: 6 });
  // Ensure the emitted .softn archive always passes the canonical reader contract.
  openBundleArchive(bytes);
  const sha256 = await sha256Hex(bytes);
  const licensingNotice = formatExtensionLicensingNotice(runtimeId, undefined, runtimeId === 'zipp-ios');
  return {
    bytes,
    sha256,
    manifest,
    applicationRuntime,
    validation,
    licensingNotice,
  };
}
