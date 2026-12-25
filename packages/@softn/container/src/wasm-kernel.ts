/**
 * Lazy loader for SoftN's Rust/WASM Container Kernel (`crates/softn-wasm`).
 *
 * Powers zero-React compilation of legacy SoftN v1 `.ui` + `.logic` + `.xdb`
 * bundles (and exposes Rust archive/CSS/JSX/ESM/.htaccess helpers) without
 * adding any bytes to `@softn/container/mount`'s static entry closure.
 *
 * Works across:
 * - Browsers & Dedicated Workers (`fetch` from `${runtimeUrl}pkg/softn_wasm_bg.wasm`)
 * - Opaque-origin sandboxed iframes (FormLogic hosted runtime, via `ArrayBuffer` fallback)
 * - Node / Vitest test runners (reads `wasm-kernel/softn_wasm_bg.wasm` synchronously)
 */

import type { ContainerArchive } from './archive';

export interface CompiledLegacyUiBundle {
  html: string;
  htmlPath: string;
  entryJsPath: string;
  entryJs: string;
  css: string;
  title: string;
  collections: string[];
  xdbFiles: string[];
  pythonFiles?: string[];
  diagnostics?: string[];
}

export interface SoftnWasmExports {
  runtimeVersion(): string;
  capabilitySchemaVersion?(): number;
  sha256Hex?(bytes: Uint8Array): string;
  compileLegacyUiJson(uiSource: string, uiPath: string): string;
  SoftNArchive: {
    fromZip?(bytes: Uint8Array): SoftnWasmArchiveHandle;
    fromFilesJson(filesJson: string, appId?: string): SoftnWasmArchiveHandle;
  };
}

export interface SoftnWasmArchiveHandle {
  compileLegacyUiBundleJson(pagePath?: string): string;
  summaryJson?(): string;
  free(): void;
}

const kernelPromises = new Map<string, Promise<SoftnWasmExports>>();

function isWasmMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x73 &&
    bytes[3] === 0x6d
  );
}

async function initInNode(): Promise<SoftnWasmExports> {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');

  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../wasm-kernel'),
    path.resolve(here, '../dist/runtime/pkg'),
    path.resolve(here, '../../wasm-kernel'),
    path.resolve(here, './pkg'),
  ];
  let kernelDir: string | null = null;
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'softn_wasm_bg.wasm')) && fs.existsSync(path.join(dir, 'softn_wasm.js'))) {
      kernelDir = dir;
      break;
    }
  }
  if (!kernelDir) {
    throw new Error('Could not locate softn_wasm_bg.wasm in @softn/container/wasm-kernel');
  }
  const wasmBytes = fs.readFileSync(path.join(kernelDir, 'softn_wasm_bg.wasm'));
  const glueUrl = pathToFileURL(path.join(kernelDir, 'softn_wasm.js')).href;
  const mod = (await import(/* @vite-ignore */ glueUrl)) as SoftnWasmExports & {
    initSync: (arg: { module: BufferSource | WebAssembly.Module }) => unknown;
  };
  mod.initSync({ module: wasmBytes });
  return mod;
}

function normalizeRuntimeBaseUrl(runtimeUrl: string): URL {
  const normalized = runtimeUrl.replace(/\/?$/, '/');
  const locHref =
    typeof globalThis.location?.href === 'string' && /^https?:/i.test(globalThis.location.href)
      ? globalThis.location.href
      : 'https://app.softn.local/';
  return new URL(normalized, locHref);
}

async function initInBrowser(runtimeUrl: string): Promise<SoftnWasmExports> {
  const base = normalizeRuntimeBaseUrl(runtimeUrl);
  const jsUrl = new URL('pkg/softn_wasm.js', base).href;
  const wasmUrl = new URL('pkg/softn_wasm_bg.wasm', base).href;

  const [mod, resp] = await Promise.all([
    import(/* @vite-ignore */ jsUrl) as Promise<
      SoftnWasmExports & {
        default: (arg: { module_or_path: BufferSource | WebAssembly.Module | Response | string }) => Promise<unknown>;
      }
    >,
    fetch(wasmUrl),
  ]);

  if (!resp.ok) {
    throw new Error(`Failed to fetch softn_wasm_bg.wasm (${wasmUrl}): HTTP ${resp.status}`);
  }
  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (!isWasmMagic(bytes)) {
    throw new Error(`Invalid WASM magic for softn_wasm_bg.wasm from ${wasmUrl}`);
  }
  await mod.default({ module_or_path: bytes });
  return mod;
}

function isNodeEnvironment(): boolean {
  return (
    typeof process !== 'undefined' &&
    typeof process.versions === 'object' &&
    typeof process.versions.node === 'string'
  );
}

/**
 * Load and initialize `softn_wasm` once per `runtimeUrl`.
 */
export function loadSoftnWasmKernel(runtimeUrl = '/runtime/'): Promise<SoftnWasmExports> {
  const isNode = isNodeEnvironment();
  const key = isNode ? '__node__' : normalizeRuntimeBaseUrl(runtimeUrl).href;
  const existing = kernelPromises.get(key);
  if (existing) return existing;

  const promise = (async () => {
    if (isNode) {
      return await initInNode();
    }
    return await initInBrowser(runtimeUrl);
  })().catch((err) => {
    kernelPromises.delete(key);
    throw err;
  });

  kernelPromises.set(key, promise);
  return promise;
}

const COMPILER_SOURCE_EXT_RE = /\.(?:ui|logic|js|mjs|css|xdb|py)$/i;

/**
 * Compile a legacy SoftN v1 `.ui` archive into standard HTML + CSS + ES module JS
 * using the Rust/WASM compiler (0 KB React!).
 */
export async function compileLegacyUiArchive(
  archive: ContainerArchive,
  runtimeUrl = '/runtime/',
  pagePath?: string
): Promise<CompiledLegacyUiBundle> {
  const filesObj: Record<string, string> = {};
  const mainEntry = archive.manifest.main;
  for (const relPath of archive.names()) {
    if (
      !COMPILER_SOURCE_EXT_RE.test(relPath) &&
      relPath !== 'manifest.json' &&
      relPath !== 'permission.json' &&
      relPath !== mainEntry
    ) {
      continue;
    }
    const text = archive.readText(relPath);
    if (typeof text === 'string') {
      filesObj[relPath] = text;
    }
  }
  return compileScreens(filesObj, archive.manifest.name || archive.digest, runtimeUrl, pagePath);
}

/**
 * The same for files that are no archive yet: the `.ui` page the manifest names (or `pagePath`),
 * with the logic, styles and components it brings along.
 */
export async function compileScreens(
  files: Record<string, string>,
  appId: string,
  runtimeUrl = '/runtime/',
  pagePath?: string
): Promise<CompiledLegacyUiBundle> {
  const kernel = await loadSoftnWasmKernel(runtimeUrl);
  const wasmArchive = kernel.SoftNArchive.fromFilesJson(JSON.stringify(files), appId);
  try {
    const raw = wasmArchive.compileLegacyUiBundleJson(pagePath);
    return JSON.parse(raw) as CompiledLegacyUiBundle;
  } catch (err) {
    if (err instanceof WebAssembly.RuntimeError) {
      // A WASM trap can leave wasm-bindgen's borrow/memory state poisoned; evict cached kernel
      // so future compiles recover cleanly on a fresh WASM instance.
      const key = isNodeEnvironment() ? '__node__' : normalizeRuntimeBaseUrl(runtimeUrl).href;
      kernelPromises.delete(key);
    }
    throw err;
  } finally {
    try {
      wasmArchive.free();
    } catch {
      // Never mask the primary error if a WASM trap left the handle borrowed.
    }
  }
}
