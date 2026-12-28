import { defineConfig } from 'vite';
import { containerRuntimeAssetPlugin } from '../../scripts/build/container-runtime-assets.mjs';
import { pageStylesPlugin } from '../../scripts/build/page-styles.mjs';
import { scriptPolicyPlugin } from '../../scripts/build/script-policy.mjs';
import { sharedRenderBuiltUrl, woff2OnlyFontsPlugin } from '../../scripts/build/shared-assets.mjs';
import { sharedChunkGroups } from '../../scripts/build/on-demand-chunks.mjs';

export default defineConfig({
  // Relative by default, so a standalone deployment works from any directory.
  // The site build sets VITE_BASE to where the shell lands under softn.com
  // (`/play/`), where the directory serves it for every app in the catalogue.
  base: process.env.VITE_BASE || './',
  // Zero React runtime: compiles and runs both v2 containers and legacy v1 .ui
  // bundles natively through @softn/container + crates/softn-wasm (no core-runtime workers).
  plugins: [woff2OnlyFontsPlugin(), containerRuntimeAssetPlugin(), pageStylesPlugin(), scriptPolicyPlugin()],
  // In the site build, what this builds by its address in the site's one folder of
  // built files (scripts/build/shared-assets.mjs); elsewhere, Vite's own URLs.
  experimental: { renderBuiltUrl: sharedRenderBuiltUrl },
  build: {
    target: 'es2022',
    sourcemap: false,
    // dist/.vite/manifest.json: the entry's static import closure, which
    // test/build-graph.test.ts holds free of React, @softn/components, Three.js, and workers.
    manifest: true,
    rolldownOptions: {
      input: process.env.SOFTN_PLAY_STANDALONE === '1'
        ? { index: 'index.html' }
        : { index: 'index.html', page: 'src/page.ts' },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'page' ? 'softn-page.js' : 'assets/[name]-[hash].js'),
        codeSplitting: {
          groups: sharedChunkGroups,
        },
      },
    },
  },
  server: { host: '127.0.0.1', port: 1454, strictPort: true },
});
