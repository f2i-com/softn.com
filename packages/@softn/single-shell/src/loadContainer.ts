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
  const addRef = (raw: string) => {
    const ref = raw.trim().split(/[?#]/)[0];
    if (ref && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) refs.add(ref);
  };
  for (const m of text.matchAll(/<(?:script|logic|import)\b[^>]*?\b(?:src|from)\s*=\s*(["'])([^"']+)\1/gi)) {
    addRef(m[2]);
  }
  // Only fetch `<link>` stylesheets — never icons, manifests, or binary preloads
  for (const m of text.matchAll(/<link\b([^>]*?)>/gi)) {
    const attrs = m[1];
    const rel = attrs.match(/\brel\s*=\s*(["'])([^"']+)\1/i)?.[2] ?? '';
    if (!/\bstylesheet\b/i.test(rel)) continue;
    const href = attrs.match(/\bhref\s*=\s*(["'])([^"']+)\1/i)?.[2];
    if (href) addRef(href);
  }
  for (const m of text.matchAll(/\bimport\s+(?:[^'"]+\s+from\s+)?(["'])(\.\.?\/[^"']+)\1/g)) {
    addRef(m[2]);
  }
  return [...refs];
}

function safeDecodeRelativePath(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw).replace(/^\/+/, '');
    if (!decoded || decoded.includes('\0') || decoded.includes('\\')) return null;
    if (decoded.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return null;
    return decoded;
  } catch {
    return null;
  }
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
  const originBase = page.documentUrl ?? page.pageUrl;
  const safePageHref = localUrl(page.pageUrl.split('#')[0], originBase);
  const pageUrl = new URL(safePageHref);
  const folderUrl = new URL('./', pageUrl);
  const rawMainRel = pageUrl.pathname.slice(folderUrl.pathname.length);
  const mainName = safeDecodeRelativePath(rawMainRel) || 'index.html';
  const encoder = new TextEncoder();

  const fetchText = async (
    url: URL,
    relPath: string,
    options?: { allowHtmlFallback?: boolean }
  ): Promise<{ text: string; byteLength: number } | null> => {
    const resp = await fetch(url.href, {
      signal,
      cache: 'no-cache',
      credentials: 'same-origin',
      redirect: 'error',
    });
    progress?.();
    if (resp.status === 404) return null;
    if (!resp.ok) throw Error(`Failed to fetch ${relPath} (HTTP ${resp.status})`);
    // On SPA hosts (Netlify, Vercel, nginx), missing non-HTML files often return 200 text/html.
    if (
      !options?.allowHtmlFallback &&
      !/\.html?$/i.test(relPath) &&
      /text\/html/i.test(resp.headers.get('content-type') ?? '')
    ) {
      return null;
    }
    const bytes = await readBoundedBody(resp, MAX_PAGE_FILE_BYTES, { onChunk: () => progress?.() });
    if (bytes === null) throw Error(`${relPath} is larger than this page may load`);
    return { text: new TextDecoder().decode(bytes), byteLength: bytes.byteLength };
  };

  let rawMain: string;
  if (page.text !== undefined) {
    rawMain = page.text;
  } else {
    const fetchedMain = await fetchText(pageUrl, mainName, { allowHtmlFallback: true });
    if (fetchedMain === null) throw Error(`Could not load page ${pageUrl.pathname}`);
    rawMain = fetchedMain.text;
  }
  const cleanMain = stripRuntimeScripts(rawMain, pageUrl.href, page.runtimeScripts ?? []);
  adoptHeadMetas(pageHeadMetas(cleanMain));

  const textFiles = new Map<string, string>();
  textFiles.set(mainName, cleanMain);

  let totalBytes = encoder.encode(cleanMain).byteLength;
  const visited = new Set<string>([mainName]);
  const queue: Array<{ path: string; text: string }> = [{ path: mainName, text: cleanMain }];

  const fetchSibling = async (rel: string, failClosed: boolean): Promise<string | null> => {
    if (visited.has(rel) || textFiles.size >= MAX_PAGE_FILES) return textFiles.get(rel) ?? null;
    const targetUrl = new URL(rel, folderUrl);
    if (targetUrl.origin !== folderUrl.origin || !targetUrl.pathname.startsWith(folderUrl.pathname)) {
      return null;
    }
    visited.add(rel);
    let loaded: { text: string; byteLength: number } | null;
    try {
      loaded = await fetchText(targetUrl, rel);
    } catch (err) {
      if (failClosed) throw err;
      return null;
    }
    if (loaded === null) return null;
    if (totalBytes + loaded.byteLength > MAX_PAGE_TOTAL_BYTES) {
      if (failClosed) throw Error('The files this page names are larger than it may load');
      return null;
    }
    totalBytes += loaded.byteLength;
    textFiles.set(rel, loaded.text);
    return loaded.text;
  };

  // Sibling permission.json MUST fail closed on HTTP 500/network/size errors (only 404 means absent).
  await fetchSibling('permission.json', true);
  const manifestText = await fetchSibling('manifest.json', false);
  if (manifestText !== null) {
    try {
      const parsed = JSON.parse(manifestText) as { files?: { logic?: unknown; xdb?: unknown } };
      const extraFiles = [
        ...(Array.isArray(parsed.files?.logic) ? parsed.files.logic : []),
        ...(Array.isArray(parsed.files?.xdb) ? parsed.files.xdb : []),
      ];
      for (const item of extraFiles) {
        if (typeof item !== 'string') continue;
        const clean = safeDecodeRelativePath(item.replace(/^\.\//, ''));
        if (!clean) continue;
        const content = await fetchSibling(clean, false);
        if (content !== null && /\.(?:ui|logic|m?js|ts|jsx|tsx|css)$/i.test(clean)) {
          queue.push({ path: clean, text: content });
        }
      }
    } catch {
      // Invalid manifest JSON surfaces through readManifest below.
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
      const rel = safeDecodeRelativePath(targetUrl.pathname.slice(folderUrl.pathname.length));
      if (!rel || visited.has(rel)) continue;
      const content = await fetchSibling(rel, false);
      if (content !== null && /\.(?:html?|ui|logic|m?js|ts|jsx|tsx|css)$/i.test(rel)) {
        queue.push({ path: rel, text: content });
      }
    }
  }

  const titleMatch = cleanMain.match(/<title[^>]*>([^<]+)<\/title>/i);
  const pageTitle = titleMatch ? titleMatch[1].trim() : 'SoftN App';
  const isUiMain =
    /\.ui$/i.test(mainName) ||
    (/<(?:App|logic)\b/.test(cleanMain) || /<data\b[^>]*>\s*<collection\b/i.test(cleanMain));
  const syntheticManifest: BundleManifest = {
    name: pageTitle,
    version: '1.0.0',
    main: mainName,
    ...(isUiMain ? {} : { engine: 2 }),
  } as BundleManifest;

  // Hash ALL fetched files (main + scripts + styles + manifest + permission) so changing any
  // external script or stylesheet invalidates saved permission grants.
  const sortedFilePayload = [...textFiles.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}\0${v}`)
    .join('\0');
  const pageHash = await digest(encoder.encode(sortedFilePayload));

  // Folder-scoped appId so sibling pages in the same site share storage
  let siteId = 'page';
  if (manifestText) {
    try {
      const m = JSON.parse(manifestText) as { id?: unknown; name?: unknown };
      if (typeof m.id === 'string' && m.id.trim()) siteId = m.id.trim();
      else if (typeof m.name === 'string' && m.name.trim()) siteId = m.name.trim();
    } catch {
      // Ignore
    }
  }
  const appId = `page:${folderUrl.pathname}:${siteId}`;

  const { raw, ...app } = await assembleContainerApplication({
    textFiles,
    readManifest: () => {
      if (!textFiles.has('manifest.json')) return syntheticManifest;
      const parsed = readManifest<BundleManifest>(textFiles, { has: (p) => textFiles.has(p) });
      return { ...parsed, main: mainName };
    },
    appId,
    grantScope: folderUrl.href + pageHash,
    manifestHint: syntheticManifest as unknown as Record<string, unknown>,
    signal,
  });

  const containerFiles: Record<string, string | Uint8Array> = Object.create(null);
  for (const [k, v] of textFiles) containerFiles[k] = v;
  containerFiles['manifest.json'] = JSON.stringify({
    ...raw,
    main: mainName,
    ...(isUiMain ? {} : { engine: 2 }),
  });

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
