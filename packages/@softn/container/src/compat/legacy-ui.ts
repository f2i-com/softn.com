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
}

function buildXdbSeedPrelude(archive: ContainerArchive, xdbFiles: string[]): string {
  const seeds: Array<{ collection: string; records: unknown[] }> = [];
  for (const xdbPath of xdbFiles) {
    const raw = archive.readText(xdbPath);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as { collection?: unknown; records?: unknown };
      if (typeof parsed.collection === 'string' && parsed.collection && Array.isArray(parsed.records)) {
        seeds.push({ collection: parsed.collection, records: parsed.records });
      }
    } catch {
      // Skip malformed seed file rather than failing boot
    }
  }
  if (seeds.length === 0) return '';
  return `// Auto-seed bundled .xdb collections once per record id\n` +
    `(function () {\n` +
    `  if (typeof db === 'undefined' || !db || typeof db.query !== 'function' || typeof db.create !== 'function') return;\n` +
    `  var __seeds = ${JSON.stringify(seeds)};\n` +
    `  for (var si = 0; si < __seeds.length; si++) {\n` +
    `    var col = __seeds[si].collection;\n` +
    `    var recs = __seeds[si].records;\n` +
    `    var existing = db.query(col) || [];\n` +
    `    var existingIds = Object.create(null);\n` +
    `    for (var ei = 0; ei < existing.length; ei++) { if (existing[ei] && existing[ei].id != null) existingIds[String(existing[ei].id)] = 1; }\n` +
    `    for (var ri = 0; ri < recs.length; ri++) {\n` +
    `      var item = recs[ri];\n` +
    `      if (!item || typeof item !== 'object') continue;\n` +
    `      var rid = item.id != null ? String(item.id) : null;\n` +
    `      if (rid && existingIds[rid]) continue;\n` +
    `      var payload = item.data && typeof item.data === 'object' ? item.data : item;\n` +
    `      try { db.create(col, payload); } catch (_) {}\n` +
    `    }\n` +
    `  }\n` +
    `})();\n`;
}

/**
 * Compile a legacy SoftN v1 `.ui` archive via `softn-wasm` into a standard
 * v2 container file map ready to mount directly in `mountSoftNContainer()`.
 */
export async function compileLegacyUiToContainerSource(
  archive: ContainerArchive,
  runtimeUrl = '/runtime/',
  pagePath?: string
): Promise<CompiledLegacyContainerSource> {
  const compiled = await compileLegacyUiArchive(archive, runtimeUrl, pagePath);
  const source: Record<string, string | Uint8Array> = Object.create(null);

  for (const relPath of archive.names()) {
    if (relPath === 'manifest.json') continue;
    const bytes = archive.readBytes(relPath);
    if (bytes) {
      source[relPath] = bytes;
    }
  }

  const seedPrelude = buildXdbSeedPrelude(archive, compiled.xdbFiles);
  // Insert seed prelude right after the `import { db as __softnDb } from 'softn:db';` + `const db = __softnDb;` lines
  let entryJs = compiled.entryJs;
  if (seedPrelude) {
    const dbDeclIdx = entryJs.indexOf('const db = __softnDb;');
    if (dbDeclIdx >= 0) {
      const insertAt = dbDeclIdx + 'const db = __softnDb;'.length;
      entryJs = `${entryJs.slice(0, insertAt)}\n${seedPrelude}\n${entryJs.slice(insertAt)}`;
    } else {
      entryJs = `${seedPrelude}\n${entryJs}`;
    }
  }

  source[compiled.htmlPath] = compiled.html;
  source[compiled.entryJsPath] = entryJs;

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
