/**
 * On-Demand Zero-React Legacy v1 `.ui` Bundle Compatibility Compiler & Loader.
 *
 * Loaded ONLY when `<softn-app>` encounters a v1 `.softn` archive whose entry point
 * ends in `.ui` (e.g. `ui/main.ui`). Modern HTML/JS/TS containers never fetch this chunk,
 * keeping `softn.js` and `@softn/container/mount` 100% React-free and slim.
 *
 * Compiles `.ui` + `.logic` + `.xdb` bundles natively in Rust/WASM (`crates/softn-wasm`)
 * into standard HTML + CSS + ES module JavaScript that runs inside `@softn/container`'s
 * own Shadow DOM + ZIPP Worker sandbox with ZERO React dependency!
 */

import type { ContainerArchive } from '../archive';
import { compileLegacyUiArchive } from '../wasm-kernel';

export interface LegacyMountHandle {
  dispose(): void;
}

export interface CompiledLegacyContainerSource {
  source: Record<string, string | Uint8Array>;
  htmlPath: string;
  entryJsPath: string;
  originalMain: string;
  title: string;
  pythonFiles: string[];
  diagnostics: string[];
}

/**
 * Compile a legacy SoftN v1 `.ui` archive via `softn-wasm` into a standard
 * v2 container file map ready to mount directly in `mountSoftNContainer()`.
 *
 * Note: `.xdb` files are preserved verbatim in `source` so `worker-runtime.ts`'s
 * `seedDatabase()` seeds them once while honoring persisted deletions/tombstones
 * without duplicating or resurrecting records across reloads.
 */
export async function compileLegacyUiToContainerSource(
  archive: ContainerArchive,
  runtimeUrl = '/runtime/',
  pagePath?: string
): Promise<CompiledLegacyContainerSource> {
  const compiled = await compileLegacyUiArchive(archive, runtimeUrl, pagePath);
  const pythonFiles = Array.isArray(compiled.pythonFiles) ? compiled.pythonFiles : [];
  const diagnostics = Array.isArray(compiled.diagnostics) ? compiled.diagnostics : [];
  if (pythonFiles.length > 0) {
    throw new Error(
      `This legacy .ui app declares Python logic (${pythonFiles.join(', ')}), which is not supported by the zero-React .ui compiler yet.`
    );
  }
  const source: Record<string, string | Uint8Array> = Object.create(null);

  for (const relPath of archive.names()) {
    if (relPath === 'manifest.json') continue;
    const bytes = archive.readBytes(relPath);
    if (bytes) {
      source[relPath] = bytes;
    }
  }

  source[compiled.htmlPath] = compiled.html;
  source[compiled.entryJsPath] = compiled.entryJs;

  // Synthesize v2 container manifest preserving original metadata, icon, theme, backend, databases
  let origManifest: Record<string, unknown> = {};
  const rawManifest = archive.readText('manifest.json');
  if (rawManifest) {
    try {
      const parsed = JSON.parse(rawManifest);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        origManifest = parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore invalid raw manifest
    }
  }

  const v2Manifest: Record<string, unknown> = {
    ...origManifest,
    name: archive.manifest.name || compiled.title || 'SoftN App',
    version: archive.manifest.version || '1.0.0',
    engine: 2,
    main: compiled.htmlPath,
  };
  source['manifest.json'] = JSON.stringify(v2Manifest);

  return {
    source,
    htmlPath: compiled.htmlPath,
    entryJsPath: compiled.entryJsPath,
    originalMain: archive.manifest.main,
    title: compiled.title || archive.manifest.name,
    pythonFiles,
    diagnostics,
  };
}

/**
 * Mount a custom host-provided legacy v1 `.ui` bridge when explicitly supplied
 * via `options.legacyUiBridge`.
 */
export async function mountLegacyUiBundle(
  mountTarget: HTMLElement,
  archive: ContainerArchive,
  _runtimeUrl = '/runtime/',
  customBridge?: (mountTarget: HTMLElement, archive: ContainerArchive) => Promise<LegacyMountHandle>
): Promise<LegacyMountHandle> {
  if (customBridge) {
    return await customBridge(mountTarget, archive);
  }
  const notice = document.createElement('div');
  notice.style.cssText =
    'padding:1.25rem;font-family:system-ui,sans-serif;font-size:0.875rem;color:#cbd5e1;background:#0f172a;border-radius:8px';
  notice.textContent = `Legacy SoftN v1 bundle "${archive.manifest.name}" (${archive.manifest.main}) could not be compiled.`;
  mountTarget.replaceChildren(notice);
  return {
    dispose() {
      mountTarget.replaceChildren();
    },
  };
}
