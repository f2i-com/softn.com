/**
 * Lightweight ZIPP WASM engine tier selector and filename helpers.
 *
 * Kept separate from `zipp-loader.ts` so `@softn/container/mount` and
 * `@softn/container/runtime-needs` don't pull the full WASM instantiation loader.
 */

import type { ExtractedScript, ZippEngineTier } from './types';

export const ENGINE_FILENAMES: Readonly<Record<ZippEngineTier, string>> = {
  lite: 'zipp-javascript-lite.wasm',
  javascript: 'zipp-javascript.wasm',
  typescript: 'zipp-typescript.wasm',
  python: 'zipp-python-base.wasm',
  'python-torch': 'zipp-python-base.wasm',
  php: 'zipp-php.wasm',
  rust: 'zipp-rust.wasm',
};

export const GLUE_FILE_BY_VARIANT: Readonly<Record<string, string>> = {
  lite: 'zipp-javascript-lite.glue.js',
  javascript: 'zipp-javascript.glue.js',
  'javascript-typescript': 'zipp-typescript.glue.js',
  'javascript-python-base': 'zipp-python-base.glue.js',
  'javascript-php': 'zipp-php.glue.js',
  'javascript-rust': 'zipp-rust.glue.js',
};

/** A tier's engine file in `engines/`, where the host does not supply the tier's engine itself. */
export function engineFileFor(tier: ZippEngineTier): string {
  return ENGINE_FILENAMES[tier];
}

/**
 * Whether an app's pages may run on the engine its backend here already runs on: that one has
 * all of JavaScript, and is neither downloaded nor compiled a second time.
 */
export function engineCovers(backend: ZippEngineTier, page: ZippEngineTier): boolean {
  return (
    backend === page ||
    (backend === 'python' && page === 'python-torch') ||
    (backend !== 'lite' && backend !== 'python-torch' && (page === 'lite' || page === 'javascript'))
  );
}

/** The bindings file in `engines/` for the engine that was compiled, whatever tier asked for it. */
export function glueFileFor(tier: ZippEngineTier, meta: Record<string, unknown> | null): string {
  const variant = typeof meta?.variant === 'string' ? meta.variant : '';
  return GLUE_FILE_BY_VARIANT[variant] ?? ENGINE_FILENAMES[tier].replace(/\.wasm$/, '.glue.js');
}

/**
 * What the lite engine answers differently from the full one, with no error to say so: it has
 * no `Intl` or `Temporal` (those throw), and its locale methods fall back to the plain ones
 * (`(1234.5).toLocaleString()` is "1234.5", a date's is its `toString()`, `localeCompare`
 * ignores its options, `toLocaleUpperCase('tr')` is `toUpperCase()`). A script that names any
 * of them runs on the full engine, wherever in the app it is.
 */
const NEEDS_FULL_JAVASCRIPT =
  /\b(?:Intl|Temporal)\b|\.(?:toLocale(?:String|DateString|TimeString|UpperCase|LowerCase)|localeCompare)\b/;

/** Inspect extracted scripts & manifest to pick the smallest sufficient ZIPP engine tier. */
export function selectEngineTier(
  scripts: readonly ExtractedScript[],
  textFiles: Readonly<Record<string, string>>,
  pythonPackages?: readonly string[]
): ZippEngineTier {
  let hasPython = false;
  let wantsTorch = Boolean(pythonPackages?.includes('torch'));
  let hasTypeScript = false;
  let wantsIntlOrTemporal = false;

  for (const s of scripts) {
    if (s.language === 'python') {
      hasPython = true;
      if (/\bimport\s+torch\b|\bfrom\s+torch\b/.test(s.code)) wantsTorch = true;
    } else if (s.language === 'typescript') {
      hasTypeScript = true;
    }
    if (NEEDS_FULL_JAVASCRIPT.test(s.code)) {
      wantsIntlOrTemporal = true;
    }
  }

  for (const [path, content] of Object.entries(textFiles)) {
    if (/\.py$/i.test(path)) {
      hasPython = true;
      if (/\bimport\s+torch\b|\bfrom\s+torch\b/.test(content)) wantsTorch = true;
    } else if (/\.(?:ts|tsx|mts)$/i.test(path)) {
      hasTypeScript = true;
    } else if (/\.(?:js|mjs|jsx)$/i.test(path) && !wantsIntlOrTemporal) {
      if (NEEDS_FULL_JAVASCRIPT.test(content)) wantsIntlOrTemporal = true;
    }
  }

  if (hasPython) return wantsTorch ? 'python-torch' : 'python';
  if (hasTypeScript) return 'typescript';
  if (wantsIntlOrTemporal) return 'javascript';
  return 'lite';
}
