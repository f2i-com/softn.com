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
import type { RunnableApplication } from './mountSingleApp';

/**
 * Where the configuration comes from. A standalone deployment reads the
 * `runtime.config.json` beside its entry. A directory serving this shell for
 * one of its apps writes the configuration into the page instead.
 */
export interface ConfigSource {
  configUrl: string;
  /** The page's inline configuration, as the JSON text it was written as. */
  inline?: string;
}

/** Where a page-mode app lives, and which scripts belong to the runtime rather than the app. */
export interface PageSource {
  /** The page's address. Its files resolve against the folder it is in. */
  pageUrl: string;
  /** The page's text, when the caller has it already. */
  text?: string;
  /** The addresses of the scripts that load the runtime: on the page, but no part of the app. */
  runtimeScripts?: readonly string[];
  /** Document URL used to resolve relative paths when another page boots this one (`data-page`). */
  documentUrl?: string;
}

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
    64 * 1024 * 1024,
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
    hasBinary: (path) => binaryFiles.has(path),
    binaryKeys: binaryFiles.keys(),
    fallbackName: config.title,
    readManifest: () => {
      let feRoot = '';
      let rawObj: Record<string, unknown> | null = null;
      try {
        const rawText = textFiles.get('manifest.json');
        if (rawText) {
          const parsed = JSON.parse(rawText.replace(/^\uFEFF/, '')) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            rawObj = parsed as Record<string, unknown>;
            if (typeof rawObj.frontendRoot === 'string') {
              feRoot = rawObj.frontendRoot.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
            }
          }
        }
      } catch {
        // Invalid JSON surfaces through readManifest.
      }
      const hasPath = (path: string) =>
        textFiles.has(path) ||
        binaryFiles.has(path) ||
        (feRoot !== '' &&
          (textFiles.has(`${feRoot}/${path.replace(/^\/+/, '')}`) ||
            binaryFiles.has(`${feRoot}/${path.replace(/^\/+/, '')}`)));
      if (rawObj && (typeof rawObj.main !== 'string' || !rawObj.main.trim())) {
        const backendEntry =
          rawObj.backend &&
          typeof rawObj.backend === 'object' &&
          typeof (rawObj.backend as { entry?: unknown }).entry === 'string'
            ? String((rawObj.backend as { entry: string }).entry).trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '')
            : '';
        const appRtEntry =
          rawObj.applicationRuntime &&
          typeof rawObj.applicationRuntime === 'object' &&
          typeof (rawObj.applicationRuntime as { entry?: unknown }).entry === 'string'
            ? String((rawObj.applicationRuntime as { entry: string }).entry).trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '')
            : '';
        const fallbackMain =
          (appRtEntry && hasPath(appRtEntry) && appRtEntry) ||
          (feRoot && hasPath(`${feRoot}/index.html`) && `${feRoot}/index.html`) ||
          (hasPath('index.html') && 'index.html') ||
          (backendEntry && hasPath(backendEntry) && backendEntry) ||
          '';
        if (fallbackMain) {
          const patched = new Map(textFiles);
          patched.set('manifest.json', JSON.stringify({ ...rawObj, main: fallbackMain }));
          return readManifest<BundleManifest>(patched, { has: hasPath });
        }
      }
      return readManifest<BundleManifest>(textFiles, { has: hasPath });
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
  const binaryFiles = new Map<string, Uint8Array>();
  textFiles.set(mainName, cleanMain);

  let totalBytes = encoder.encode(cleanMain).byteLength;
  const visited = new Set<string>([mainName]);
  const queue: Array<{ path: string; text: string }> = [{ path: mainName, text: cleanMain }];

  const fetchSiblingBytes = async (
    rel: string,
    failClosed: boolean
  ): Promise<Uint8Array | null> => {
    if (visited.has(rel) || textFiles.size + binaryFiles.size >= MAX_PAGE_FILES) {
      return binaryFiles.get(rel) ?? null;
    }
    const targetUrl = new URL(rel, folderUrl);
    if (targetUrl.origin !== folderUrl.origin || !targetUrl.pathname.startsWith(folderUrl.pathname)) {
      return null;
    }
    visited.add(rel);
    try {
      const resp = await fetch(targetUrl.href, {
        signal,
        cache: 'no-cache',
        credentials: 'same-origin',
        redirect: 'error',
      });
      progress?.();
      if (resp.status === 404) return null;
      if (!resp.ok) {
        if (failClosed) throw Error(`Failed to fetch ${rel} (HTTP ${resp.status})`);
        return null;
      }
      if (!/\.html?$/i.test(rel) && /text\/html/i.test(resp.headers.get('content-type') ?? '')) {
        return null;
      }
      const bytes = await readBoundedBody(resp, MAX_PAGE_FILE_BYTES, { onChunk: () => progress?.() });
      if (bytes === null) {
        if (failClosed) throw Error(`${rel} is larger than this page may load`);
        return null;
      }
      if (totalBytes + bytes.byteLength > MAX_PAGE_TOTAL_BYTES) {
        if (failClosed) throw Error('The files this page names are larger than it may load');
        return null;
      }
      totalBytes += bytes.byteLength;
      return bytes;
    } catch (err) {
      if (failClosed) throw err;
      return null;
    }
  };

  const fetchSibling = async (rel: string, failClosed: boolean): Promise<string | null> => {
    if (visited.has(rel) || textFiles.size + binaryFiles.size >= MAX_PAGE_FILES) return textFiles.get(rel) ?? null;
    const bytes = await fetchSiblingBytes(rel, failClosed);
    if (bytes === null) return null;
    const text = new TextDecoder().decode(bytes);
    textFiles.set(rel, text);
    return text;
  };

  const BINARY_ASSET_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|mp3|wav|ogg|m4a|mp4|webm|woff2?|ttf|otf|glb|gltf|hdr|wasm)$/i;
  const extractAssetRefs = (text: string): string[] => {
    const out: string[] = [];
    for (const m of text.matchAll(/<(?:img|source|video|audio)\b[^>]*(?:src|poster)\s*=\s*["']([^"']+)["']/gi)) {
      out.push(m[1]);
    }
    for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
      out.push(m[1]);
    }
    return out;
  };

  // Sibling permission.json MUST fail closed on HTTP 500/network/size errors (only 404 means absent).
  await fetchSibling('permission.json', true);
  const manifestText = await fetchSibling('manifest.json', false);
  if (manifestText !== null) {
    try {
      const parsed = JSON.parse(manifestText) as { files?: { logic?: unknown; xdb?: unknown; assets?: unknown } };
      const extraText = [
        ...(Array.isArray(parsed.files?.logic) ? parsed.files.logic : []),
        ...(Array.isArray(parsed.files?.xdb) ? parsed.files.xdb : []),
      ];
      for (const item of extraText) {
        if (typeof item !== 'string') continue;
        const clean = safeDecodeRelativePath(item.replace(/^\.\//, ''));
        if (!clean) continue;
        const content = await fetchSibling(clean, false);
        if (content !== null && /\.(?:ui|logic|m?js|ts|jsx|tsx|css)$/i.test(clean)) {
          queue.push({ path: clean, text: content });
        }
      }
      if (Array.isArray(parsed.files?.assets)) {
        for (const item of parsed.files.assets) {
          if (typeof item !== 'string') continue;
          const clean = safeDecodeRelativePath(item.replace(/^\.\//, ''));
          if (!clean) continue;
          if (BINARY_ASSET_EXT_RE.test(clean)) {
            const bytes = await fetchSiblingBytes(clean, false);
            if (bytes) binaryFiles.set(clean, bytes);
          } else {
            await fetchSibling(clean, false);
          }
        }
      }
    } catch {
      // Invalid manifest JSON surfaces through readManifest below.
    }
  }

  while (queue.length > 0 && textFiles.size + binaryFiles.size < MAX_PAGE_FILES) {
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
    // Fetch undeclared `<data><collection name="..." />` `.xdb` seed files referenced in markup
    for (const m of current.text.matchAll(/<collection\b[^>]*\bname\s*=\s*["']([A-Za-z0-9_-]+)["']/gi)) {
      const colName = m[1];
      const xdbRel = safeDecodeRelativePath(`xdb/${colName}.xdb`);
      if (xdbRel && !visited.has(xdbRel)) {
        await fetchSibling(xdbRel, false);
      }
    }
    // Fetch same-folder referenced binary/SVG images and media so `@softn/container` VFS resolves them
    for (const ref of extractAssetRefs(current.text)) {
      if (!ref || /^(?:https?:|data:|blob:|#|\/\/)/i.test(ref.trim())) continue;
      let targetUrl: URL;
      try {
        targetUrl = new URL(ref.trim(), currentUrl);
      } catch {
        continue;
      }
      if (targetUrl.origin !== folderUrl.origin || !targetUrl.pathname.startsWith(folderUrl.pathname)) continue;
      const rel = safeDecodeRelativePath(targetUrl.pathname.slice(folderUrl.pathname.length));
      if (!rel || visited.has(rel)) continue;
      if (BINARY_ASSET_EXT_RE.test(rel)) {
        const bytes = await fetchSiblingBytes(rel, false);
        if (bytes) binaryFiles.set(rel, bytes);
      } else if (/\.svg$/i.test(rel)) {
        await fetchSibling(rel, false);
      }
    }
  }

  const titleMatch = cleanMain.match(/<title[^>]*>([^<]+)<\/title>/i);
  const decodeHtmlEntities = (s: string) =>
    s.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi, (m, hex, dec, named) => {
      if (hex) {
        const cp = parseInt(hex, 16);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
      }
      if (dec) {
        const cp = parseInt(dec, 10);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
      }
      switch (String(named).toLowerCase()) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
        case 'nbsp': return ' ';
        default: return m;
      }
    });
  const pageTitle = titleMatch ? decodeHtmlEntities(titleMatch[1].trim()) : 'SoftN App';
  const isUiMain =
    /\.ui$/i.test(mainName) ||
    /<(?:App|logic)\b|<data\b[^>]*>\s*<collection\b|<import\s+[A-Za-z_$][\w$]*\s+from\s*=|^\s*#(?:if|each)\b/im.test(
      cleanMain
    );
  const syntheticManifest: BundleManifest = {
    name: pageTitle,
    version: '1.0.0',
    main: mainName,
    ...(isUiMain ? {} : { engine: 2 }),
  } as BundleManifest;

  // Hash ALL fetched files (main + scripts + styles + binary bytes + manifest + permission)
  // so changing any sibling file (even same-length binary edits) invalidates saved permission grants.
  const binaryHashes = await Promise.all(
    [...binaryFiles.entries()].map(async ([k, b]) => `${k}\0bin:${await digest(b)}`)
  );
  const sortedFilePayload = [
    ...[...textFiles.entries()].map(([k, v]) => `${k}\0${v}`),
    ...binaryHashes,
  ]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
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
    hasBinary: (path) => binaryFiles.has(path),
    binaryKeys: binaryFiles.keys(),
    readManifest: () => {
      if (!textFiles.has('manifest.json')) return syntheticManifest;
      // Patch `main: mainName` before normalizing so secondary pages (e.g. `about.html` when
      // sibling `manifest.json` declares `main: "index.html"`) do not fail missing-main checks.
      const patchedFiles = new Map(textFiles);
      try {
        const parsedObj = JSON.parse(textFiles.get('manifest.json')!) as Record<string, unknown>;
        if (parsedObj && typeof parsedObj === 'object' && !Array.isArray(parsedObj)) {
          patchedFiles.set('manifest.json', JSON.stringify({ ...parsedObj, main: mainName }));
        }
      } catch {
        // Leave invalid manifest text intact so readManifest reports the syntax error cleanly.
      }
      const parsed = readManifest<BundleManifest>(patchedFiles, {
        has: (p) => patchedFiles.has(p) || binaryFiles.has(p),
      });
      return { ...parsed, main: mainName };
    },
    appId,
    grantScope: folderUrl.href + pageHash,
    manifestHint: syntheticManifest as unknown as Record<string, unknown>,
    signal,
  });

  const containerFiles: Record<string, string | Uint8Array> = Object.create(null);
  for (const [k, v] of textFiles) containerFiles[k] = v;
  for (const [k, b] of binaryFiles) containerFiles[k] = b;
  const manifestObj: Record<string, unknown> = {
    ...raw,
    main: mainName,
  };
  if (!isUiMain && manifestObj.engine === undefined && !manifestText) {
    manifestObj.engine = 2;
  }
  containerFiles['manifest.json'] = JSON.stringify(manifestObj);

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
    {
      has: (k: string) => binaryFiles.has(k),
      get: (k: string) => binaryFiles.get(k),
      keys: () => binaryFiles.keys(),
      declaredSize: (k: string) => binaryFiles.get(k)?.byteLength,
    } as never,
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
