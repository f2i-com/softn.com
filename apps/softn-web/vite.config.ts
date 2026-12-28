import { defineConfig } from 'vite';
import { localExamplesPlugin } from '../../scripts/build/game-starters.mjs';
import react from '@vitejs/plugin-react';
import { softnPwa } from '../../scripts/build/pwa.mjs';
import { coreWorkerAssetPlugin } from '../../scripts/build/core-worker-assets.mjs';
import { containerRuntimeAssetPlugin } from '../../scripts/build/container-runtime-assets.mjs';
import { gameRuntimePlugin, gameSdk } from '../../scripts/build/game-runtime.mjs';
import { retireServiceWorkersPlugin } from '../../scripts/dev/dev-service-worker.mjs';
import { exampleBundlesPlugin } from '../../scripts/dev/example-bundles.mjs';
import { scriptPolicyPlugin } from '../../scripts/build/script-policy.mjs';
import { pageStylesPlugin } from '../../scripts/build/page-styles.mjs';
import { firstScreenPlugin, preloadPrimaryFontsPlugin } from '../../scripts/build/first-screen.mjs';
import { buildSourcemaps } from '../../scripts/build/sourcemaps.mjs';
import { sharedRenderBuiltUrl, woff2OnlyFontsPlugin } from '../../scripts/build/shared-assets.mjs';
import { devOnlyPublicPlugin } from '../../scripts/build/dev-only-public.mjs';
import { onDemandGlobIgnores, onDemandRuntimeCaching, sharedChunkGroups } from '../../scripts/build/on-demand-chunks.mjs';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

/**
 * The chunks of the editor for a running app, by the module each starts at
 * (src/edit/): the pane itself, the store its changes are kept in, and the
 * writer of an edited bundle. Each is reached by a dynamic import alone.
 */
const liveEditChunks = ['EditPane', 'drafts', 'bundle'];

// What is fetched the first time a page needs it, the same for Studio and the
// Builder: scripts/build/on-demand-chunks.mjs. test/build-graph.test.ts holds the
// names to what the manifest actually contains.

export default defineConfig({
  // Serving from a subpath such as /web/ is a deployment decision, so the base
  // is an env var rather than a constant.
  base: env.VITE_BASE || '/',
  resolve: { alias: { '@softn/game': gameSdk } },
  plugins: [
    localExamplesPlugin(),
    retireServiceWorkersPlugin(),
    exampleBundlesPlugin(),
    woff2OnlyFontsPlugin(),
    react(),
    // The start page before its script has arrived (scripts/build/first-screen.mjs).
    firstScreenPlugin('runtime'),
    preloadPrimaryFontsPlugin(),
    pageStylesPlugin(),
    gameRuntimePlugin(),
    coreWorkerAssetPlugin(),
    containerRuntimeAssetPlugin(),
    // What runs as script: this deployment's files only (scripts/build/script-policy.mjs).
    scriptPolicyPlugin(),
    // public/demos/ is the dev server's launcher catalogue; a build carries none.
    // Nor public/business-demos/, an optional local folder of bundles (ignored by git)
    // that scripts/demos/manage-data.mjs may read from the checkout: nothing the runtime
    // serves asks for it, and where it exists a build carried its bundles to /web/business-demos/.
    devOnlyPublicPlugin(['demos', 'business-demos', 'agent-examples']),
    softnPwa({
      registerType: 'autoUpdate',
      // Nothing is named here on purpose. Everything in public/ is copied into
      // dist, and the workbox globs below already sweep dist for png and svg,
      // so naming the icons again precaches each of them twice — measured, not
      // assumed: `includeAssets: ['favicon.svg', 'pwa-*.png']` puts four files
      // in sw.js in duplicate. The list this replaces was `icons/*.png`, which
      // matched nothing at all, so no icon was ever included by name.
      includeManifestIcons: false,
      // Generated rather than a static public/manifest.json so the paths follow
      // `base`. Every URL in here is relative for the same reason: an installed
      // copy served from /web/ must not launch itself at the site root.
      manifest: {
        name: 'SoftN Runtime',
        short_name: 'SoftN',
        description: 'Open a .softn file and run it. The apps you open are saved on this device.',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        theme_color: '#0c0a09',
        background_color: '#0c0a09',
        // PNG, not the SVG this used to name: Chrome on Android accepts an SVG
        // for neither the install prompt nor a maskable purpose, so a manifest
        // offering only vectors was promising a maskable icon no launcher could
        // mask. `npm run generate-icons` draws these from the same mark as
        // favicon.svg.
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        classicRoots: ['src/components/UiAppSurface.tsx', 'src/lib/offlineInstall.ts'],
        classicRuntime: true,
        classicSharedRoots: [
          '../../packages/@softn/container/dist/mount.js',
          '../../packages/@softn/container/dist/backend.js',
          '../../packages/@softn/container/dist/runtime-needs.js',
          // A web app's own install. What it shares with the classic one is the shell's.
          'src/lib/containerOfflineInstall.ts',
        ],
        // Every document the worker serves gets the isolation headers, from
        // the precache as much as from the network — see public/coi.js.
        importScripts: ['coi.js'],
        // Engine WASM files are selected during each app's offline install.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,wasm}'],
        // assets/core-runtime/ holds the files of @softn/core's dist that its
        // workers reach (packages/@softn/core/scripts/worker-files.mjs), put
        // there by coreWorkerAssetPlugin above: the script worker core's
        // SoftNRenderer starts for a bundle whose manifest asks for
        // `config.execution: "worker"`, the local-model worker and the torch
        // package, about 2.8 MB in 25 files. Most bundles never start a
        // worker, so none of it is precached; the worker gets no engine from
        // here either, since the page posts it the one it compiled. The
        // per-app install fetches the modules the script worker needs, for
        // exactly the apps that run one, through the softn-worker-assets route
        // below; the model worker's files are fetched when a model runs.
        // Optional demos are removed from the default website distribution.
        // Missing demo icons must not prevent the worker from installing.
        //
        // The feature chunks, Three.js and its addons are not precached
        // either, and nor are the runtime's own on-demand modules that only
        // some apps reach:
        // the AI side (tens of kilobytes, for apps that asked for `ai`;
        // the model worker is a core-runtime asset), and the peer and
        // server sync runtimes (~200 KB, for apps that asked for `sync` or
        // configured a server). What is precached is the shell: the entry,
        // what it imports statically and the inflate worker shared by both app
        // formats. The classic renderer brings XDB when needed. Everything else is fetched
        // the first time a document or a script needs it and kept by the
        // runtime rule below. So there are three tiers: the shell precache
        // (this glob), the runtime cache of hashed chunks
        // (softn-feature-chunks), and the per-app offline install in
        // src/lib/offlineInstall.ts, which fetches exactly the features an
        // app's documents can reach — every branch — plus the sync runtime
        // when the app asked for it, the worker's files when its script
        // runs in one and the AI runtime when it asked for `ai`, and only
        // then calls the app offline-ready. The models themselves stay
        // downloads, fetched when the app asks for one.
        // docs/engineering/COMPONENT_LOADING.md has the whole policy; the build-graph
        // test holds the precache to it.
        globIgnores: [
          '**/core-runtime/**',
          '**/container-runtime/**',
          // Load the project packer only to open editable .game.json files.
          // Saved library copies are regular .softn archives.
          '**/assets/gameProject-*.js',
          // Agent sessions are opt-in. Cache these only after a user opens the panel.
          '**/assets/AgentPlayer-*',
          '**/assets/agent-*.js',
          // Same-origin file transfers share their reader with the live editor.
          // Fetch these on a handoff or Edit and let the hashed asset route keep them.
          '**/assets/openHandoff-*.js',
          '**/assets/handoff-*.js',
          // The inline container session. Browsers run container-worker.js, which each
          // app's offline install fetches. The hashed-chunk route keeps an inline session
          // if one is used.
          '**/assets/worker-runtime-*.js',
          '**/demos/**',
          '**/business-demos/**',
          ...onDemandGlobIgnores,
          // The editor for a running app (src/edit/), fetched when a person
          // presses Edit, and what an app they have edited reads its changes
          // with when it opens: kept by the runtime rule below once fetched,
          // like a feature chunk. test/build-graph.test.ts holds these to
          // what the build emits.
          ...liveEditChunks.flatMap((name) => [`**/assets/${name}-*.js`, `**/assets/${name}-*.css`]),
        ],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        runtimeCaching: [
          ...onDemandRuntimeCaching,
          {
            // The editor's stylesheet (src/edit/EditPane.css): hashed like
            // its script, fetched with it the first time Edit is pressed,
            // and needed with it (a stylesheet that does not arrive fails
            // the import that asked for it). The rule above keeps scripts
            // alone, so without this one Edit opened offline only while the
            // browser's own cache still had the file.
            urlPattern: /\/assets\/EditPane-[^/?#]+\.css$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'softn-editor-styles',
              expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: env.VITE_PORT ? Number(env.VITE_PORT) : 1420,
    strictPort: true,
    // Cross-origin isolation, as the deployed .htaccess sets it, so that a
    // page behaves here as it does there.
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  // In the site build, what this builds by its address in the site's one folder of
  // built files (scripts/build/shared-assets.mjs); elsewhere, Vite's own URLs.
  experimental: { renderBuiltUrl: sharedRenderBuiltUrl },
  build: {
    target: 'es2022',
    // In a development build only (scripts/build/sourcemaps.mjs).
    sourcemap: buildSourcemaps(),
    // dist/.vite/manifest.json: the entry's static import closure, which
    // test/build-graph.test.ts holds free of Three.js and the model loaders,
    // and which the service-worker policy above is defined against.
    manifest: true,
    rolldownOptions: {
      output: {
        // Three.js, React and the sync and scanner libraries under names of their own,
        // so every app's build writes the same file for each (on-demand-chunks.mjs).
        codeSplitting: {
          groups: sharedChunkGroups,
        },
      },
    },
  },
});
