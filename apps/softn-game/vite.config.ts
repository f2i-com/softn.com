import { defineConfig } from 'vite';
import { gameRuntimePlugin, gameSdk } from '../../scripts/build/game-runtime.mjs';
import react from '@vitejs/plugin-react';
import { coreWorkerAssetPlugin } from '../../scripts/build/core-worker-assets.mjs';
import { containerRuntimeAssetPlugin } from '../../scripts/build/container-runtime-assets.mjs';
import { scriptPolicyPlugin } from '../../scripts/build/script-policy.mjs';
import { pageStylesPlugin } from '../../scripts/build/page-styles.mjs';
import { firstScreenPlugin, preloadPrimaryFontsPlugin } from '../../scripts/build/first-screen.mjs';
import { sameModuleRuntimePlugin, sharedRenderBuiltUrl, woff2OnlyFontsPlugin } from '../../scripts/build/shared-assets.mjs';
import { noImportCirclesPlugin } from '../../scripts/build/import-circles.mjs';
import { sharedChunkGroups } from '../../scripts/build/on-demand-chunks.mjs';
import { buildSourcemaps } from '../../scripts/build/sourcemaps.mjs';

const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};
export default defineConfig({
  base: process.env.VITE_BASE || '/game/',
  server: { port: Number(process.env.VITE_PORT || 1425), strictPort: true, headers },
  preview: { headers },
  worker: { format: 'es' },
  resolve: { alias: { '@softn/game': gameSdk } },
  plugins: [
    react(), firstScreenPlugin('game'), preloadPrimaryFontsPlugin(), pageStylesPlugin(), gameRuntimePlugin(), woff2OnlyFontsPlugin(), sameModuleRuntimePlugin(), coreWorkerAssetPlugin(),
    containerRuntimeAssetPlugin(), scriptPolicyPlugin(), noImportCirclesPlugin(),
  ],
  experimental: { renderBuiltUrl: sharedRenderBuiltUrl },
  build: {
    target: 'es2022',
    sourcemap: buildSourcemaps(),
    rolldownOptions: { output: { codeSplitting: { groups: sharedChunkGroups } } },
  },
});
