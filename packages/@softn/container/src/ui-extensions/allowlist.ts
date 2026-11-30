/**
 * Pure, zero-import allowlist & registration map for host-provided `<softn-*>` UI extensions.
 *
 * Kept separate from `registry.ts` so Worker-side code (`host-policy.ts`, `sanitize.ts`)
 * never pulls main-thread Custom Element implementations (`chart`, `datagrid`, `scene3d`)
 * into `worker-chunks/`.
 */

export type ExtensionLoader = () => Promise<void>;

export const BUILTIN_EXTENSIONS = new Set([
  'softn-datagrid',
  'softn-chart',
  'softn-tilemap',
  'softn-scene3d',
  'softn-pixelcanvas',
  'softn-panview',
  'softn-filechooser',
  'softn-microphone',
]);

export const extensionLoaders = new Map<string, ExtensionLoader>();

export function registerUiExtension(tagName: string, loader: ExtensionLoader): void {
  const lower = tagName.toLowerCase();
  if (!lower.startsWith('softn-') || lower === 'softn-app') return;
  extensionLoaders.set(lower, loader);
}

/** Whether `tagName` is an allowlisted host-provided SoftN UI extension element. */
export function isAllowedUiExtension(tagName: string): boolean {
  const lower = tagName.toLowerCase();
  return BUILTIN_EXTENSIONS.has(lower) || extensionLoaders.has(lower);
}
