import type { BundleManifest } from '@softn/runtime-shell/bundleFiles';

/**
 * What `index.php?source` answers: the deployment's settings, the manifest
 * with only the fields the runtime reads, the text entries the compiler and
 * import resolver need, and the names and sizes of every other entry.
 */
export interface SourcePack {
  version: 1;
  id: string;
  title: string;
  theme: 'light' | 'dark';
  loadingText: string;
  permissionMode: 'prompt' | 'preapproved';
  /** SHA-256 of the archive the server opened, hex. */
  digest: string;
  manifest: BundleManifest;
  /** The operator's sidecar declaration, when one is configured. */
  declared: unknown;
  text: Record<string, string>;
  entries: Record<string, number>;
  /** Optional same-origin remote backend URL for multi-user v2 container deployments. */
  backendUrl?: string;
}

function entryName(name: string): boolean {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 1024 &&
    !name.includes('\0') &&
    !name.includes('\\') &&
    !/^[a-zA-Z]:/.test(name) &&
    name.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

export function parsePack(input: unknown): SourcePack {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Invalid source pack');
  const p = input as Record<string, unknown>;
  const keys = [
    'version',
    'id',
    'title',
    'theme',
    'loadingText',
    'permissionMode',
    'digest',
    'manifest',
    'declared',
    'text',
    'entries',
    'backendUrl',
  ];
  if (Object.keys(p).some((k) => !keys.includes(k)) || p.version !== 1)
    throw Error('Invalid source pack');
  if (typeof p.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(p.id))
    throw Error('Invalid application id');
  if (typeof p.title !== 'string' || !p.title.trim() || p.title.length > 120)
    throw Error('Invalid application title');
  if (p.theme !== 'light' && p.theme !== 'dark') throw Error('Invalid theme');
  if (typeof p.loadingText !== 'string' || p.loadingText.length > 160)
    throw Error('Invalid loading text');
  if (p.permissionMode !== 'prompt' && p.permissionMode !== 'preapproved')
    throw Error('Invalid permission mode');
  if (typeof p.digest !== 'string' || !/^[a-f0-9]{64}$/.test(p.digest))
    throw Error('Invalid digest');
  const manifest = p.manifest as BundleManifest | null;
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    Array.isArray(manifest) ||
    typeof manifest.name !== 'string' ||
    typeof manifest.main !== 'string'
  )
    throw Error('Invalid application manifest');
  if (!p.text || typeof p.text !== 'object' || Array.isArray(p.text))
    throw Error('Invalid source pack');
  if (!p.entries || typeof p.entries !== 'object' || Array.isArray(p.entries))
    throw Error('Invalid source pack');
  const text = p.text as Record<string, unknown>;
  const entries = p.entries as Record<string, unknown>;
  for (const [name, value] of Object.entries(text))
    if (!entryName(name) || typeof value !== 'string') throw Error('Invalid source pack');
  for (const [name, size] of Object.entries(entries))
    if (!entryName(name) || Object.prototype.hasOwnProperty.call(text, name) || !Number.isInteger(size) || (size as number) < 0)
      throw Error('Invalid source pack');
  if (
    p.backendUrl !== undefined &&
    p.backendUrl !== null &&
    (typeof p.backendUrl !== 'string' || !p.backendUrl.trim() || p.backendUrl.length > 512)
  )
    throw Error('Invalid backendUrl');
  return {
    version: 1,
    id: p.id,
    title: p.title,
    theme: p.theme,
    loadingText: p.loadingText,
    permissionMode: p.permissionMode,
    digest: p.digest,
    manifest,
    declared: p.declared ?? null,
    text: text as Record<string, string>,
    entries: entries as Record<string, number>,
    ...(typeof p.backendUrl === 'string' ? { backendUrl: p.backendUrl } : {}),
  };
}
