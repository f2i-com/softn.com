/**
 * Tiered ZIPP WASM Engine Selector & Universal Module Loader.
 *
 * Selects the smallest ZIPP `.wasm` engine capable of running the container's scripts:
 * - `'lite'` (`zipp-javascript-lite.wasm`, ~778 KB Brotli) by default for JS apps
 * - `'javascript'` (`zipp-javascript.wasm`, ~1.25 MB Brotli) when `Intl` or `Temporal` is used
 * - `'typescript'` (`zipp-typescript.wasm`, ~1.32 MB Brotli) when `.ts` / `.tsx` scripts exist
 * - `'python'` / `'python-torch'` only when `.py` scripts exist
 *
 * Reads `zipp.glue` & `zipp.meta` directly from official ZIPP `.wasm` custom sections,
 * with automatic fallback to `@softn/core`'s `zipp_wasm.js` glue when loading stripped
 * modules during local Node/Vitest runs.
 */

import type { ZippEngineTier } from './types';
import { ENGINE_FILENAMES, engineFileFor, glueFileFor, selectEngineTier } from './engine-tier';

export { engineFileFor, glueFileFor, selectEngineTier };

const GLUE_SECTION = 'zipp.glue';
const META_SECTION = 'zipp.meta';

export type ZippHostBridge =
  | { call: (kind: string, args: string[]) => unknown }
  | Record<string, (...args: unknown[]) => unknown>;

export interface ZippPhpAppInstance {
  readonly disposed: boolean;
  setBaseDir(dir: string): void;
  setEnv(env: Record<string, string>): void;
  setInstructionBudget(steps: number): boolean;
  setSyncHostCapabilities(ops: string[]): void;
  setAppBridge(bridge: ZippHostBridge): void;
  addAppBridge(namespace: string, bridge: ZippHostBridge): void;
  mountFiles(files: Record<string, string | { base64: string }>): void;
  mountFile(path: string, content: string): void;
  mountFileBase64(path: string, base64: string): void;
  handleRequest(scriptPath: string, reqJson: string): { metaJson: string; bodyBase64: string; error: string | null };
  exportOverlayJson(): string;
  importOverlayJson(json: string): void;
  dispose(): void;
  free?(): void;
}

export interface ZippEngineInstance {
  setSyncHostCapabilities(ops: string[]): void;
  setInstructionBudget(steps: number): boolean;
  renewInstructionBudget(): boolean;
  setScriptOrigin(name: string, lineOffset: number, colOffset: number): void;
  setAppBridge(bridge: ZippHostBridge): void;
  addAppBridge?(namespace: string, bridge: ZippHostBridge): void;
  setDbBridge(bridge: Record<string, (...args: unknown[]) => unknown>): void;
  setLocalStorageBridge(bridge: Record<string, (...args: unknown[]) => unknown>): void;
  initScript(source: string): unknown;
  initSource(source: string, language: string): unknown;
  initPythonProject?(files: Record<string, unknown>, entry: string, argv?: string[]): unknown;
  initRustProject?(
    files: Record<string, string | { base64: string }>,
    entry: string,
    options?: Record<string, unknown>
  ): unknown;
  rustDispatchRequest?(reqJson: string): string;
  takeRustOutput?(): string;
  takeRustStderr?(): string;
  exportRustOverlayJson?(): string;
  initPhpProject?(
    files: Record<string, string | { base64: string }>,
    entry: string,
    options?: Record<string, unknown>
  ): unknown;
  phpDispatchRequest?(reqJson: string): { metaJson: string; bodyBase64: string };
  phpTakeResponse?(): string;
  takePhpOutput?(): string;
  takePhpOutputBase64?(): string;
  evalInContext(expr: string): unknown;
  callFunction?(name: string, args: unknown[]): unknown;
  pythonCall?(name: string, args: unknown[]): unknown;
  drainPendingHostCalls(): Array<{ id: number; kind: string; args: string[] }>;
  resolveHostCallback(id: number, result: unknown): unknown;
  /** The lines printed so far, each with the stream it was written to (the engine's own form). */
  takeConsole(): Array<{ stream?: 'stdout' | 'stderr'; text: string }>;
  takeFailedConsole(): Array<{ stream?: 'stdout' | 'stderr'; text: string }>;
  takeOutput(): string[];
  pump(): void;
  dispose(): void;
  free?(): void;
  readonly disposed?: boolean;
  lastErrorKind(): string;
}

export interface LoadedZippBindings {
  Engine: new () => ZippEngineInstance;
  PhpApp?: new () => ZippPhpAppInstance;
  hostStepsRemaining?: () => number;
  hostChargeSteps?: (steps: number) => void;
  meta: Record<string, unknown> | null;
  profile: Record<string, unknown>;
  module: WebAssembly.Module;
}

let glueInstanceCounter = 0;
const compiledModuleCache = new Map<string, Promise<LoadedZippBindings>>();
const compiledModuleByWasm = new WeakMap<WebAssembly.Module, Promise<LoadedZippBindings>>();

function isNodeRuntime(): boolean {
  return typeof process !== 'undefined' && typeof process.versions?.node === 'string';
}

function isWasmMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d;
}

function readCustomSection(mod: WebAssembly.Module, name: string): string | null {
  const sections = WebAssembly.Module.customSections(mod, name);
  if (sections.length === 0) return null;
  return new TextDecoder().decode(sections[0]);
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function importGlueText(glueSource: string): Promise<Record<string, unknown>> {
  const tagged = `${glueSource}\n// softn-container-zipp-${++glueInstanceCounter}\n`;
  if (!isNodeRuntime() && typeof Blob === 'function' && typeof URL.createObjectURL === 'function') {
    const blobUrl = URL.createObjectURL(new Blob([tagged], { type: 'text/javascript' }));
    try {
      return (await import(/* @vite-ignore */ blobUrl)) as Record<string, unknown>;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }
  const dataUrl = `data:text/javascript;base64,${utf8ToBase64(tagged)}`;
  return (await import(/* @vite-ignore */ dataUrl)) as Record<string, unknown>;
}

async function compileWasmSource(source: BufferSource | WebAssembly.Module | string): Promise<WebAssembly.Module> {
  if (source instanceof WebAssembly.Module) return source;
  if (typeof source === 'string') {
    if (isNodeRuntime() && (/^[a-zA-Z]:[\\/]/.test(source) || source.startsWith('/') || source.startsWith('.'))) {
      const fs = await import('node:fs/promises');
      const raw = new Uint8Array(await fs.readFile(source));
      if (!isWasmMagic(raw)) {
        const zlib = await import('node:zlib');
        return WebAssembly.compile(new Uint8Array(zlib.brotliDecompressSync(raw)));
      }
      return WebAssembly.compile(raw);
    }
    const base =
      typeof document !== 'undefined'
        ? document.baseURI
        : typeof self !== 'undefined' && self.location
          ? self.location.href
          : undefined;
    const url = base ? new URL(source, base) : new URL(source);
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Failed to fetch ZIPP engine (${url.pathname}): HTTP ${resp.status}`);
    }
    const ct = (resp.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (ct === 'application/wasm' && typeof WebAssembly.compileStreaming === 'function') {
      try {
        return await WebAssembly.compileStreaming(resp);
      } catch {
        // Fallback to buffered compile on a fresh response (avoiding resp.clone() RAM duplication on the hot path).
        const retry = await fetch(url);
        if (!retry.ok) {
          throw new Error(`Failed to fetch ZIPP engine (${url.pathname}): HTTP ${retry.status}`);
        }
        const retryBytes = new Uint8Array(await retry.arrayBuffer());
        if (!isWasmMagic(retryBytes)) {
          const retryCt = (retry.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
          throw new Error(`Failed to load ZIPP engine (${url.pathname}): expected WebAssembly binary, got ${retryCt || 'non-WASM response'}`);
        }
        return WebAssembly.compile(retryBytes);
      }
    }
    const bytes = new Uint8Array(await resp.arrayBuffer());
    if (!isWasmMagic(bytes)) {
      throw new Error(`Failed to load ZIPP engine (${url.pathname}): expected WebAssembly binary, got ${ct || 'non-WASM response'}`);
    }
    return WebAssembly.compile(bytes);
  }
  const view =
    source instanceof ArrayBuffer
      ? new Uint8Array(source)
      : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  return WebAssembly.compile(view);
}

async function resolveNodeContainerPkgRoot(): Promise<string | null> {
  const pathMod = await import('node:path');
  const fsMod = await import('node:fs');
  try {
    const moduleMod = await import('node:module');
    const req = moduleMod.createRequire(pathMod.join(process.cwd(), 'package.json'));
    return pathMod.dirname(req.resolve('@softn/container/package.json'));
  } catch {
    let dir = process.cwd();
    for (let i = 0; i < 6; i++) {
      const direct = pathMod.join(dir, 'packages', '@softn', 'container');
      if (fsMod.existsSync(pathMod.join(direct, 'package.json'))) return direct;
      if (fsMod.existsSync(pathMod.join(dir, 'package.json')) && pathMod.basename(dir) === 'container') return dir;
      const parent = pathMod.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    return null;
  }
}

/**
 * Load and instantiate a ZIPP WASM engine for `tier`.
 */
export async function loadZippEngine(options: {
  tier: ZippEngineTier;
  runtimeUrl?: string;
  explicitSource?: BufferSource | WebAssembly.Module | string;
  fallbackGlueFactory?: () => Promise<Record<string, unknown>>;
}): Promise<LoadedZippBindings> {
  const { tier, explicitSource, fallbackGlueFactory } = options;
  let runtimeUrl = options.runtimeUrl;
  if (
    !runtimeUrl ||
    (isNodeRuntime() && (runtimeUrl === '/runtime/' || runtimeUrl.endsWith('/assets/container-runtime/')))
  ) {
    if (isNodeRuntime()) {
      const pathMod = await import('node:path');
      const pkgRoot = await resolveNodeContainerPkgRoot();
      runtimeUrl = pkgRoot ? pathMod.join(pkgRoot, 'dist', 'runtime') : '/runtime/';
    } else {
      runtimeUrl = '/runtime/';
    }
  }

  const explicitModule = explicitSource instanceof WebAssembly.Module ? explicitSource : null;
  if (explicitModule) {
    const cachedMod = compiledModuleByWasm.get(explicitModule);
    if (cachedMod) return cachedMod;
  }
  const cacheKey = typeof explicitSource === 'string' ? `src:${explicitSource}` : explicitSource ? '' : `tier:${runtimeUrl}:${tier}`;
  if (cacheKey && compiledModuleCache.has(cacheKey)) {
    return compiledModuleCache.get(cacheKey)!;
  }

  const loadPromise = (async (): Promise<LoadedZippBindings> => {
    const normalizedBase = runtimeUrl.replace(/[\\/]?$/, '/');
    let targetSource: BufferSource | WebAssembly.Module | string =
      explicitSource ?? `${normalizedBase}engines/${ENGINE_FILENAMES[tier]}`;
    if (!explicitSource && isNodeRuntime() && typeof targetSource === 'string') {
      const fsMod = await import('node:fs');
      if (!fsMod.existsSync(targetSource)) {
        const pathMod = await import('node:path');
        if (tier === 'php' || tier === 'rust') {
          const devRepo = process.env.ZIPP_DEV_REPO;
          if (devRepo) {
            const embeddedDir = pathMod.join(devRepo, 'crates', 'zipp-wasm', 'dist', 'embedded');
            if (fsMod.existsSync(embeddedDir)) {
              const suffix = `-javascript-${tier}.wasm`;
              const match = fsMod.readdirSync(embeddedDir).find((f) => f.endsWith(suffix));
              if (match) targetSource = pathMod.join(embeddedDir, match);
            }
          }
        } else {
          const pkgRoot = await resolveNodeContainerPkgRoot();
          if (pkgRoot) {
            const fallbackPath = pathMod.resolve(pkgRoot, '..', 'core', 'wasm-zipp', 'zipp_wasm_bg.wasm');
            if (fsMod.existsSync(fallbackPath)) {
              targetSource = fallbackPath;
            }
          }
        }
      }
    }
    // Start fetching the deterministic `.glue.js` in parallel with WASM compile when possible.
    const baseHref =
      typeof document !== 'undefined'
        ? document.baseURI
        : typeof self !== 'undefined' && self.location
          ? self.location.href
          : undefined;
    const speculativeGlueFile =
      !isNodeRuntime() && !explicitSource && (tier === 'lite' || tier === 'typescript' || tier === 'php' || tier === 'rust')
        ? glueFileFor(tier, null)
        : null;
    const speculativeGluePromise: Promise<Record<string, unknown> | null> = speculativeGlueFile
      ? (() => {
          const glueUrl = baseHref
            ? new URL(`${normalizedBase}engines/${speculativeGlueFile}`, baseHref).href
            : `${normalizedBase}engines/${speculativeGlueFile}`;
          return (import(/* @vite-ignore */ glueUrl) as Promise<Record<string, unknown>>).catch(() => null);
        })()
      : Promise.resolve(null);

    const [module, speculativeBindings] = await Promise.all([
      compileWasmSource(targetSource),
      speculativeGluePromise,
    ]);
    const metaJson = readCustomSection(module, META_SECTION);
    const meta = metaJson ? (JSON.parse(metaJson) as Record<string, unknown>) : null;
    const glueText = readCustomSection(module, GLUE_SECTION);

    let bindings: Record<string, unknown> | null = null;
    // Prefer same-origin `.glue.js` in browser/Worker contexts so strict `script-src 'self'` CSPs succeed without `blob:` or `data:`
    if (!isNodeRuntime()) {
      const glueFile = glueFileFor(tier, meta);
      if (speculativeGlueFile === glueFile && speculativeBindings) {
        bindings = speculativeBindings;
      } else {
        try {
          const glueUrl = baseHref
            ? new URL(`${normalizedBase}engines/${glueFile}`, baseHref).href
            : `${normalizedBase}engines/${glueFile}`;
          bindings = (await import(/* @vite-ignore */ glueUrl)) as Record<string, unknown>;
        } catch {
          bindings = null;
        }
      }
    }
    if (!bindings) {
      if (glueText) {
        try {
          bindings = await importGlueText(glueText);
        } catch (err) {
          if (fallbackGlueFactory) {
            bindings = await fallbackGlueFactory();
          } else {
            throw err;
          }
        }
      } else if (fallbackGlueFactory) {
        bindings = await fallbackGlueFactory();
      } else {
        throw new Error('ZIPP .wasm module contains no zipp.glue section and no fallback glue was provided');
      }
    }

    const initFn = bindings.default as (arg: { module_or_path: WebAssembly.Module }) => Promise<unknown>;
    await initFn({ module_or_path: module });
    if (typeof bindings.zipp_install_panic_hook === 'function') {
      (bindings.zipp_install_panic_hook as () => void)();
    }

    const profile =
      typeof bindings.zippProfile === 'function'
        ? (JSON.parse((bindings.zippProfile as () => string)()) as Record<string, unknown>)
        : {};

    return {
      Engine: bindings.Engine as new () => ZippEngineInstance,
      PhpApp: typeof bindings.PhpApp === 'function' ? (bindings.PhpApp as new () => ZippPhpAppInstance) : undefined,
      hostStepsRemaining: typeof bindings.hostStepsRemaining === 'function' ? (bindings.hostStepsRemaining as () => number) : undefined,
      hostChargeSteps: typeof bindings.hostChargeSteps === 'function' ? (bindings.hostChargeSteps as (steps: number) => void) : undefined,
      meta,
      profile,
      module,
    };
  })();

  if (explicitModule) {
    compiledModuleByWasm.set(explicitModule, loadPromise);
    loadPromise.catch(() => compiledModuleByWasm.delete(explicitModule));
  } else if (cacheKey) {
    compiledModuleCache.set(cacheKey, loadPromise);
    loadPromise.catch(() => compiledModuleCache.delete(cacheKey));
  }
  return loadPromise;
}
