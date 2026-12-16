# @softn/single-shell

The zero-React shell that runs one `.softn` app (both v2 web containers and
legacy v1 `.ui` bundles compiled via `crates/softn-wasm`) on its own page,
shared by the two standalone hosts:

- `apps/softn-single` fetches `runtime.config.json` and the archive, and reads
  the bundle in the browser (`loadContainer.ts`).
- `apps/softn-single-private` is handed a source pack by `index.php` and
  fetches binary entries one by one (`apps/softn-single-private/src/loadContainer.ts`).
  For a v2 backend, configure a same-origin `backendUrl` in `serve.config.php`.
  Only enable `allowBrowserBackend` without a `backendUrl` if visitors may
  inspect the backend source and data. See the
  [PHP delivery guide](../../../docs/engineering/SINGLE_APP_PRIVATE.md#choose-where-the-backend-runs).

Both call `assembleContainerApplication` (`assembleContainer.ts`) once they hold
the bundle's text: the manifest read, permission precedence (operator sidecar,
then `permission.json`, then a legacy manifest declaration, then nothing),
container classification, and the visitor's grant key are decided there and
nowhere else, so a bundle behaves the same on either host.

`mountSingleApp.ts` renders the zero-React shell: the permission bar, the
directory's frame bar on a play page (in the site's theme), and failure states,
mounting the app into `@softn/container`. `config.ts` parses deployment
configuration and reads same-origin files with size bounds; `favicon.ts`
sanitizes and installs bundle icons; `stall.ts` guards download deadlines;
`host.ts` loads optional same-origin host backend modules.

Page mode is the third way in: a page of an author's own site names `softn.js`
first in its head (`apps/softn-single/public/softn.js`, wired via
`apps/softn-single/src/page.ts` and `page-shell.ts`). `loadPageContainerApplication`
(`loadContainer.ts`) fetches the page and its adjacent files through the same
`assembleContainerApplication`; `headMetas.ts` carries the page's viewport,
theme-color and color-scheme metas into the document.

The container host options, consent storage, and failure wording are shared with
`@softn/runtime-shell` so standalone, web, and desktop hosts handle bundles
consistently.

## Agent access

On a top-level, same-origin bundle with a supported `manifest.agent`, the shell lazy-loads the consent panel. Append `?agent=1` to request the panel before normal startup. The player requires fresh consent and keeps the worker, grants and results local to this mount. Hosted backends and private source packs are ineligible. Set `VITE_SOFTN_AGENT=0` at build time to disable the host feature.

See the [host and protocol guide](../../../docs/engineering/AGENT_BRIDGE.md). After building packages and running `npm run agent:examples`, use `node --test packages/@softn/single-shell/scripts/check-agent-play.mjs` for a native Chromium check.
