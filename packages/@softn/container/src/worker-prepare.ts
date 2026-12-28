/**
 * A Worker's part of a head start (head-start.ts): it loads the parts of itself an app is said
 * to need while the app is still on its way. Each is only loaded; what is done with it is the
 * session's, which finds it here when the app's files ask for it.
 */
import type { ContainerPart } from './types';

/** The engines' bindings, wherever the engine itself comes from. */
export function prepareBindings(runtimeUrl: string, bindings: readonly string[]): void {
  for (const file of bindings) {
    if (!/^[\w.-]+\.glue\.js$/.test(file)) continue;
    void import(/* @vite-ignore */ new URL(`engines/${file}`, runtimeUrl).href).catch(() => undefined);
  }
}

const vendor = (runtimeUrl: string, name: string): Promise<unknown> =>
  import(/* @vite-ignore */ new URL(`vendor/${name}.js`, runtimeUrl).href);

const PARTS: Readonly<Record<ContainerPart, (runtimeUrl: string) => Array<Promise<unknown>>>> = {
  extras: () => [import('./guest-web-extras')],
  legacy: () => [import('./guest-legacy-v1')],
  webgl: () => [import('./webgl-worker-host'), import('./guest-webgl')],
  three: (runtimeUrl) =>
    typeof OffscreenCanvas === 'function'
      ? [import('./three-worker-host'), import('./guest-three-native'), vendor(runtimeUrl, 'three')]
      : [],
  webgpu: (runtimeUrl) =>
    typeof navigator !== 'undefined' && (navigator as { gpu?: unknown }).gpu
      ? [import('./studio-webgpu'), vendor(runtimeUrl, 'three-webgpu')]
      : [],
  idb: () => [import('./guest-indexeddb')],
  jsx: () => [import('./jsx-transform')],
  react: () => [import('./guest-react-vendor')],
  vendors: () => [import('./guest-vendors')],
};

export function prepareParts(runtimeUrl: string, parts: readonly ContainerPart[]): void {
  for (const part of parts) {
    if (!Object.prototype.hasOwnProperty.call(PARTS, part)) continue;
    // One that does not arrive is asked for again when the app needs it, and is missed then.
    for (const loading of PARTS[part](runtimeUrl)) loading.catch(() => undefined);
  }
}
