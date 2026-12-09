import { normalizeManifest } from '@softn/core/web-host';
import { assembleContainerApplication } from '@softn/single-shell/assembleContainer';
import { fetchBytes, localUrl } from '@softn/single-shell/config';
import type { BundleManifest } from '@softn/runtime-shell/bundleFiles';
import type { RunnableApplication } from '@softn/single-shell/mount';
import { createServedAssetResolver, entryUrl } from './assets';
import { parsePack, type SourcePack } from './pack';

// Match server SOFTN_MAX_PACK (64 MB) plus JSON-envelope headroom.
const MAX_PACK_BYTES = 68 * 1024 * 1024;
const MAX_CONTAINER_BYTES = 128 * 1024 * 1024;
const ENTRIES_AT_ONCE = 6;

/**
 * Zero-React container loader for PHP-served private single-app deployments.
 * Runs BOTH v2 containers AND legacy v1 `.ui` bundles natively inside
 * `@softn/container` (using `crates/softn-wasm` for `.ui` compilation).
 */
export async function loadServedContainerApplication(
  endpoint: string,
  base: string,
  signal: AbortSignal,
  progress?: () => void
): Promise<RunnableApplication & { pack: SourcePack }> {
  const url = new URL(localUrl(endpoint, base));
  if (url.search || url.hash) throw Error('Invalid endpoint');
  const bytes = await fetchBytes(url.href + '?source', signal, MAX_PACK_BYTES, 'no-store', progress);
  const pack = parsePack(JSON.parse(new TextDecoder().decode(bytes)));
  const backendUrl = pack.backendUrl !== undefined ? localUrl(pack.backendUrl, base) : undefined;
  const textFiles = new Map(Object.entries(pack.text));
  const appId = 'served:' + url.pathname + ':' + pack.id;

  const { raw: _manifest, ...app } = await assembleContainerApplication({
    textFiles,
    hasBinary: (path) => Object.prototype.hasOwnProperty.call(pack.entries, path),
    binaryKeys: Object.keys(pack.entries),
    readManifest: () => {
      const rawM = pack.manifest as unknown as Record<string, unknown>;
      const feRoot =
        typeof rawM.frontendRoot === 'string'
          ? String(rawM.frontendRoot)
              .replace(/\\/g, '/')
              .replace(/^\/+|\/+$/g, '')
          : '';
      const isRemoteSsr =
        backendUrl !== undefined &&
        Boolean(rawM.backendRouting && typeof rawM.backendRouting === 'object' && (rawM.backendRouting as { mode?: unknown }).mode === 'ssr');
      return normalizeManifest<BundleManifest>(
        pack.manifest,
        (path) =>
          textFiles.has(path) ||
          Object.prototype.hasOwnProperty.call(pack.entries, path) ||
          (feRoot !== '' &&
            (textFiles.has(`${feRoot}/${path.replace(/^\/+/, '')}`) ||
              Object.prototype.hasOwnProperty.call(pack.entries, `${feRoot}/${path.replace(/^\/+/, '')}`))) ||
          (isRemoteSsr && path === pack.manifest.main)
      );
    },
    sidecar: pack.declared !== null ? () => Promise.resolve(pack.declared) : undefined,
    appId,
    grantScope: url.href + pack.digest,
    manifestHint: pack.manifest as unknown as Record<string, unknown>,
    signal,
  });

  const assets = createServedAssetResolver(
    url.pathname,
    new Set(Object.keys(pack.entries)),
    textFiles
  );

  const containerFiles: Record<string, string | Uint8Array> = Object.assign(
    Object.create(null) as Record<string, string | Uint8Array>,
    pack.text,
    { 'manifest.json': JSON.stringify(pack.manifest) }
  );
  const names = Object.keys(pack.entries);
  const total = names.reduce((sum, name) => sum + pack.entries[name], 0);
  if (total > MAX_CONTAINER_BYTES) {
    throw Error('This app’s files are larger than this host opens in the browser.');
  }
  const digestParam = pack.digest ? `&v=${encodeURIComponent(pack.digest.slice(0, 12))}` : '';
  for (let at = 0; at < names.length; at += ENTRIES_AT_ONCE) {
    const batch = names.slice(at, at + ENTRIES_AT_ONCE);
    const loaded = await Promise.all(
      batch.map((name) =>
        fetchBytes(new URL(entryUrl(url.pathname, name) + digestParam, url).href, signal, pack.entries[name], 'default', progress)
      )
    );
    batch.forEach((name, i) => {
      containerFiles[name] = loaded[i];
    });
  }

  return {
    config: {
      title: pack.title,
      theme: pack.theme,
      loadingText: pack.loadingText,
      permissionMode: pack.permissionMode,
      ...(backendUrl ? { backendUrl } : {}),
      ...(pack.entitlementToken ? { entitlementToken: pack.entitlementToken } : {}),
    },
    ...app,
    bundleDigest: pack.digest,
    containerFiles,
    assets,
    pack,
  };
}
