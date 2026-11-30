/**
 * Zero-React loaders for standalone `.softn` deployments and page-mode sites.
 *
 * Loads BOTH v2 containers AND legacy v1 `.ui` bundles into `@softn/container`
 * without importing React, `@softn/components`, or `@softn/core`'s React renderer.
 */
import {
  readZip,
  createAssetResolver,
  extractIconDataUrl,
  type BundleManifest,
} from '@softn/runtime-shell/bundleFiles';
import type { FirstScreenWarmup } from '@softn/runtime-shell/zipWarmup';
import { unwrapContainerZipEntries } from '@softn/runtime-shell/containerBundle';
import { readBoundedBody } from '@softn/runtime-shell/net';
import { readManifest } from '@softn/core/web-host';
import { assembleContainerApplication, mark } from './assembleContainer';
import { digest, fetchBytes, localUrl, parseConfig, type SingleConfig } from './config';
import { adoptHeadMetas, pageHeadMetas } from './headMetas';
import type { ConfigSource } from './load';
import type { PageSource } from './page';
import type { RunnableApplication } from './mountSingleApp';

export type LoadedContainerPage = RunnableApplication & { config: SingleConfig };

export async function loadContainerApplication(
  from: string | ConfigSource,
  signal: AbortSignal,
  progress?: () => void
): Promise<LoadedContainerPage> {
  const { configUrl, inline } = typeof from === 'string' ? { configUrl: from } : from;
  const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  const config = parseConfig(
    inline !== undefined
      ? (JSON.parse(inline) as unknown)
      : decode(await fetchBytes(configUrl, signal, 16384, 'no-store', progress)),
    configUrl
  );

  const identityPath = config.basePath ?? new URL(configUrl).pathname;
  const grantOriginUrl = config.basePath ? new URL(config.basePath, configUrl).href : configUrl;
  const appId = 'single:' + identityPath + ':' + config.id;

  mark('softn:bundle-fetch:start');
  const bytes = await fetchBytes(
    config.bundle,
    signal,
    32 * 1024 * 1024,
    inline !== undefined ? 'default' : 'no-store',
    progress,
    { id: 'bundle:' + config.bundle, name: config.title }
  );
  mark('softn:bundle-fetch:end');

  mark('softn:digest:start');
  const hash = await digest(bytes);
  mark('softn:digest:end');
  if (config.sha256 && hash !== config.sha256) throw Error('Application integrity check failed');

  mark('softn:zip:start');
  const rawZip = readZip(bytes);
  mark('softn:zip:end');
  const { textFiles, binaryFiles } = unwrapContainerZipEntries(rawZip.textFiles, rawZip.binaryFiles);

  const sidecar = config.permissions;
  const { raw, ...app } = await assembleContainerApplication({
    textFiles,
    readManifest: () => {
      let feRoot = '';
      try {
        const rawManifest = JSON.parse(textFiles.get('manifest.json') ?? '{}') as Record<string, unknown>;
        if (typeof rawManifest.frontendRoot === 'string') {
          feRoot = rawManifest.frontendRoot.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        }
      } catch {
        // Invalid JSON surfaces through readManifest.
      }
      return readManifest<BundleManifest>(textFiles, {
        has: (path) =>
          textFiles.has(path) ||
          binaryFiles.has(path) ||
          (feRoot !== '' &&
            (textFiles.has(`${feRoot}/${path.replace(/^\/+/, '')}`) ||
              binaryFiles.has(`${feRoot}/${path.replace(/^\/+/, '')}`))),
      });
    },
    sidecar: sidecar ? async () => decode(await fetchBytes(sidecar, signal, 65536, 'no-store', progress)) : undefined,
    appId,
    grantScope: grantOriginUrl + hash,
    signal,
  });

  const icon =
    typeof raw.icon === 'string' && (binaryFiles.declaredSize(raw.icon) ?? Infinity) <= 256 * 1024
      ? extractIconDataUrl(binaryFiles, raw)
      : undefined;
  const assets = createAssetResolver(binaryFiles, textFiles);
  const warmup: FirstScreenWarmup = { done: Promise.resolve(), abort: () => {} };

  return { config, ...app, bundleData: bytes, bundleDigest: hash, icon, assets, warmup };
}

const MAX_PAGE_FILES = 128;
const MAX_PAGE_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PAGE_TOTAL_BYTES = 16 * 1024 * 1024;

function stripRuntimeScripts(text: string, pageUrl: string, runtimeScripts: readonly string[]): string {
  if (runtimeScripts.length === 0) return text;
  const runtime = new Set(runtimeScripts.map((src) => new URL(src, pageUrl).href));
  return text.replace(/<script\b([^>]*)>\s*<\/script\s*>|<script\b([^>]*)\/\s*>/gi, (tag, open?: string, closed?: string) => {
    const src = (open ?? closed ?? '').match(/\bsrc\s*=\s*(["'])([^"']+)\1/i)?.[2];
    if (!src) return tag;
    try {
      return runtime.has(new URL(src, pageUrl).href) ? '' : tag;
    } catch {
      return tag;
    }
  });
}

function extractRelativeRefs(text: string): string[] {
  const refs = new Set<string>();
  for (const m of text.matchAll(/<(?:script|link|logic|import)\b[^>]*?\b(?:src|href|from)\s*=\s*(["'])([^"']+)\1/gi)) {
    const ref = m[2].trim();
    if (ref && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) refs.add(ref);
  }
  for (const m of text.matchAll(/\bimport\s+(?:[^'"]+\s+from\s+)?(["'])(\.\.?\/[^"']+)\1/g)) {
    refs.add(m[2].trim());
  }
  return [...refs];
}

/**
 * Zero-React page-mode loader (`softn-page.js`): fetches the served HTML/SoftN
 * document and its referenced same-folder scripts/styles/imports into a virtual
 * `@softn/container` file map.
 */
export async function loadPageContainerApplication(
  page: PageSource,
  signal: AbortSignal,
  progress?: () => void
): Promise<LoadedContainerPage> {
  const pageUrl = new URL(page.pageUrl);
  const folderUrl = new URL('./', pageUrl);
  const mainName = decodeURIComponent(pageUrl.pathname.slice(folderUrl.pathname.length)) || 'index.html';

  const fetchText = async (url: URL): Promise<string | null> => {
    const resp = await fetch(url.href, { signal, cache: 'no-store' });
    if (resp.status === 404) return null;
    if (!resp.ok) throw Error(`Failed to fetch ${url.pathname} (HTTP ${resp.status})`);
    const bytes = await readBoundedBody(resp, MAX_PAGE_FILE_BYTES, { onChunk: progress });
    return bytes ? new TextDecoder().decode(bytes) : null;
  };

  const rawMain = page.text ?? (await fetchText(pageUrl));
  if (rawMain === null) throw Error(`Could not load page ${pageUrl.pathname}`);
  const cleanMain = stripRuntimeScripts(rawMain, pageUrl.href, page.runtimeScripts ?? []);
  adoptHeadMetas(pageHeadMetas(cleanMain));

  const textFiles = new Map<string, string>();
  textFiles.set(mainName, cleanMain);

  let totalBytes = cleanMain.length;
  const visited = new Set<string>([mainName]);
  const queue: Array<{ path: string; text: string }> = [{ path: mainName, text: cleanMain }];

  // Optional sibling manifest.json and permission.json
  for (const metaFile of ['manifest.json', 'permission.json']) {
    const content = await fetchText(new URL(metaFile, folderUrl)).catch(() => null);
    if (content !== null && totalBytes + content.length <= MAX_PAGE_TOTAL_BYTES) {
      textFiles.set(metaFile, content);
      visited.add(metaFile);
      totalBytes += content.length;
    }
  }

  while (queue.length > 0 && textFiles.size < MAX_PAGE_FILES) {
    const current = queue.shift()!;
    const currentUrl = new URL(current.path, folderUrl);
    for (const ref of extractRelativeRefs(current.text)) {
      let targetUrl: URL;
      try {
        targetUrl = new URL(ref, currentUrl);
      } catch {
        continue;
      }
      if (targetUrl.origin !== folderUrl.origin || !targetUrl.pathname.startsWith(folderUrl.pathname)) continue;
      const rel = decodeURIComponent(targetUrl.pathname.slice(folderUrl.pathname.length));
      if (!rel || visited.has(rel)) continue;
      visited.add(rel);
      const content = await fetchText(targetUrl).catch(() => null);
      if (content === null) continue;
      if (totalBytes + content.length > MAX_PAGE_TOTAL_BYTES) break;
      totalBytes += content.length;
      textFiles.set(rel, content);
      if (/\.(?:html?|ui|logic|m?js|ts|jsx|tsx|css)$/i.test(rel)) {
        queue.push({ path: rel, text: content });
      }
    }
  }

  const titleMatch = cleanMain.match(/<title[^>]*>([^<]+)<\/title>/i);
  const pageTitle = titleMatch ? titleMatch[1].trim() : 'SoftN App';
  const isUiMain = /\.ui$/i.test(mainName) || /<(?:App|data|logic)\b/.test(cleanMain);
  const syntheticManifest: BundleManifest = {
    name: pageTitle,
    version: '1.0.0',
    main: mainName,
    ...(isUiMain ? {} : { engine: 2 }),
  } as BundleManifest;

  const pageHash = await digest(new TextEncoder().encode(cleanMain));
  const appId = `page:${pageUrl.pathname}`;
  const { raw, ...app } = await assembleContainerApplication({
    textFiles,
    readManifest: () =>
      textFiles.has('manifest.json')
        ? readManifest<BundleManifest>(textFiles, { has: (p) => textFiles.has(p) })
        : syntheticManifest,
    appId,
    grantScope: pageUrl.href + pageHash,
    manifestHint: syntheticManifest as unknown as Record<string, unknown>,
    signal,
  });

  const containerFiles: Record<string, string | Uint8Array> = Object.create(null);
  for (const [k, v] of textFiles) containerFiles[k] = v;
  if (!containerFiles['manifest.json']) {
    containerFiles['manifest.json'] = JSON.stringify(raw);
  }

  const config: SingleConfig = {
    version: 1,
    id: 'page',
    title: raw.name || pageTitle,
    bundle: localUrl(mainName, pageUrl.href),
    theme: 'light',
    loadingText: 'Loading…',
    permissionMode: 'prompt',
    layout: 'page',
  };

  const assets = createAssetResolver(
    { has: () => false, get: () => undefined, keys: () => [][Symbol.iterator](), declaredSize: () => undefined } as never,
    textFiles
  );

  return {
    config,
    ...app,
    containerFiles,
    followsLinks: false,
    assets,
    warmup: { abort: () => {} },
  };
}
