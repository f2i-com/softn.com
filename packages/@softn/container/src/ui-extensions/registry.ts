/**
 * On-Demand `<softn-*>` Custom Element UI Extension Loader.
 *
 * When the container's HTML or dynamic DOM creates a `<softn-*>` tag
 * (e.g. `<softn-chart>`, `<softn-datagrid>`, `<softn-pixel-canvas>`),
 * this registry dynamically loads and defines only that element!
 * Plain HTML apps download 0 bytes of UI extension code.
 */

import { extensionLoaders, isAllowedUiExtension, registerUiExtension } from './allowlist';

export { isAllowedUiExtension, registerUiExtension };

const inFlight = new Map<string, Promise<void>>();

export function ensureUiExtension(tagName: string, runtimeUrl = '/runtime/'): Promise<void> {
  const lower = tagName.toLowerCase();
  if (!isAllowedUiExtension(lower)) return Promise.resolve();
  if (typeof customElements !== 'undefined' && customElements.get(lower)) {
    return Promise.resolve();
  }
  const existing = inFlight.get(lower);
  if (existing) return existing;

  const registered = extensionLoaders.get(lower);
  const promise = (
    registered
      ? registered()
      : loadBuiltinExtension(lower, runtimeUrl)
  ).catch((err) => {
    inFlight.delete(lower);
    console.warn(`[SoftN] Could not load UI extension <${lower}>:`, err);
  });

  inFlight.set(lower, promise);
  return promise;
}

async function loadBuiltinExtension(tag: string, runtimeUrl: string): Promise<void> {
  if (typeof customElements === 'undefined' || customElements.get(tag)) return;

  switch (tag) {
    case 'softn-datagrid': {
      const { defineSoftnDataGrid } = await import('./datagrid');
      defineSoftnDataGrid();
      return;
    }
    case 'softn-chart': {
      const { defineSoftnChart } = await import('./chart');
      defineSoftnChart();
      return;
    }
    case 'softn-tilemap': {
      const { defineSoftnTileMap } = await import('./legacy-elements-impl.js');
      defineSoftnTileMap();
      return;
    }
    case 'softn-scene3d': {
      const { defineSoftnScene3D } = await import('./legacy-elements-impl.js');
      defineSoftnScene3D(runtimeUrl);
      return;
    }
    case 'softn-pixelcanvas': {
      const { defineSoftnPixelCanvas } = await import('./legacy-elements-impl.js');
      defineSoftnPixelCanvas();
      return;
    }
    case 'softn-panview': {
      const { defineSoftnPanView } = await import('./legacy-elements-impl.js');
      defineSoftnPanView();
      return;
    }
    case 'softn-filechooser': {
      const { defineSoftnFileChooser } = await import('./legacy-elements-impl.js');
      defineSoftnFileChooser();
      return;
    }
    case 'softn-microphone': {
      const { defineSoftnMicrophone } = await import('./legacy-elements-impl.js');
      defineSoftnMicrophone();
      return;
    }
    default:
      // Never dynamically import arbitrary remote modules from untrusted guest tag names.
      return;
  }
}
