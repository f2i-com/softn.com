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
}

export interface SoftnWasmExports {
  runtimeVersion(): string;
  capabilitySchemaVersion(): number;
  sha256Hex(bytes: Uint8Array): string;
  compileLegacyUiJson(uiSource: string, uiPath: string): string;
  SoftNArchive: {
    fromZip(bytes: Uint8Array): SoftnWasmArchiveHandle;
    fromFilesJson(filesJson: string, appId?: string): SoftnWasmArchiveHandle;
  };
}

export interface SoftnWasmArchiveHandle {
  compileLegacyUiBundleJson(pagePath?: string): string;
  summaryJson(): string;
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
  const { fileURLToPath } = await import('node:url');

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
  const glueUrl = new URL(`file:///${path.join(kernelDir, 'softn_wasm.js').replace(/\\/g, '/')}`).href;
  const mod = (await import(/* @vite-ignore */ glueUrl)) as SoftnWasmExports & {
    initSync: (arg: { module: BufferSource | WebAssembly.Module }) => unknown;
  };
  mod.initSync({ module: wasmBytes });
  return mod;
}

async function initInBrowser(runtimeUrl: string): Promise<SoftnWasmExports> {
  const base = new URL(runtimeUrl.replace(/\/?$/, '/'), globalThis.location?.href ?? 'https://app.softn.local/');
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

/**
 * Load and initialize `softn_wasm` once per `runtimeUrl`.
 */
export function loadSoftnWasmKernel(runtimeUrl = '/runtime/'): Promise<SoftnWasmExports> {
  const isNode =
    typeof process !== 'undefined' &&
    typeof process.versions === 'object' &&
    typeof process.versions.node === 'string';
  const key = isNode ? '__node__' : runtimeUrl;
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

const TEXT_EXT_RE = /\.(?:ui|logic|js|mjs|cjs|ts|tsx|jsx|css|html?|json|xdb|svg|md|txt|py|php|sql|xml|yaml|yml|toml)$/i;

/**
 * Compile a legacy SoftN v1 `.ui` archive into standard HTML + CSS + ES module JS
 * using the Rust/WASM compiler (0 KB React!).
 */
export async function compileLegacyUiArchive(
  archive: ContainerArchive,
  runtimeUrl = '/runtime/',
  pagePath?: string
): Promise<CompiledLegacyUiBundle> {
  const kernel = await loadSoftnWasmKernel(runtimeUrl);
  const filesObj: Record<string, string> = {};
  for (const relPath of archive.names()) {
    if (!TEXT_EXT_RE.test(relPath) && relPath !== 'manifest.json' && relPath !== 'permission.json') {
      continue;
    }
    const text = archive.readText(relPath);
    if (typeof text === 'string') {
      filesObj[relPath] = text;
    }
  }
  const wasmArchive = kernel.SoftNArchive.fromFilesJson(
    JSON.stringify(filesObj),
    archive.manifest.name || archive.digest
  );
  try {
    const raw = wasmArchive.compileLegacyUiBundleJson(pagePath);
    return JSON.parse(raw) as CompiledLegacyUiBundle;
  } finally {
    wasmArchive.free();
  }
}
