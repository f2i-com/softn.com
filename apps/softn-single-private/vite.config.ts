import { defineConfig } from 'vite';
import { containerRuntimeAssetPlugin } from '../../scripts/build/container-runtime-assets.mjs';
import { woff2OnlyFontsPlugin } from '../../scripts/build/shared-assets.mjs';

// Zero-React single-app build emitted into dist/webroot: the PHP host serves
// that folder and keeps everything else in dist/private.
export default defineConfig({
  base: './',
  plugins: [woff2OnlyFontsPlugin(), containerRuntimeAssetPlugin()],
  build: {
    target: 'es2022',
    outDir: 'dist/webroot',
    sourcemap: false,
    manifest: true,
  },
  server: { host: '127.0.0.1', port: 1456, strictPort: true },
});
