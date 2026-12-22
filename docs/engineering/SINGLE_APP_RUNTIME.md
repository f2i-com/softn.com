# Single-app browser runtime

`apps/softn-single` is a separate zero-React entry point built on `@softn/container`, `@softn/single-shell`, and the Rust/WASM renderer (`crates/softn-wasm`) alongside the ZIPP sandbox and XDB. It does not import React, the launcher, catalogue, editor, account bar, bundle cache or download controls. Its loader is a spinner, its document title comes from configuration, and its shell has no product branding. The application's own UI is rendered unchanged.

After loading, the site favicon uses the bundled image at `manifest.icon`, including SVG, PNG and ICO. Icons must be supported bundled images no larger than 256 KiB; missing or unsupported icons leave a blank, unbranded fallback. No external icon URL or root `/favicon.ico` request is needed. The favicon is available before the permission bar is accepted.

## Build and deploy

Use the repository's CI toolchain (Node 24.19+ with npm 10). Run `npm ci`, `npm run build:single`, then `npm run package:single`. Upload the **contents** of `release/softn-app-static-v<version>.zip` to an HTTPS web directory, at the root or in a subdirectory. PHP, the directory API and a service worker are not required. Keep the adjacent `assets` paths intact. Serve `.wasm` as `application/wasm` and `.mjs` as JavaScript; the included Apache file sets those types and disables directory listing. Other servers need equivalent MIME settings. Development: `npm run dev -w @softn/single`; production preview: `npm run preview -w @softn/single`.

Replace the sample `app.softn` in the deployed directory and edit `runtime.config.json`:

```json
{
  "version": 1,
  "id": "my-application",
  "title": "My application",
  "bundle": "./app.softn",
  "loadingText": "Loading…",
  "theme": "dark"
}
```

`theme` is `"dark"` (the default) or `"light"`: the side an app is drawn in when its project declares none. A bundle whose manifest declares `config.theme.mode` `"light"` or `"dark"` is drawn in that side whatever `theme` says, and a page that sets its own `<App theme="light">` or `theme="dark"` is drawn in that. The loading and failure screens are the shell's own and stay as they are.

Optional `permissions` points to a same-origin JSON permission declaration, e.g. `"./permission.json"`. That operator-supplied file is authoritative; without it the runtime uses the bundle's `permission.json`, then its legacy manifest declaration, then no permissions. Invalid declarations stop loading. Optional `sha256` pins the exact bundle bytes. All locations resolve relative to the config file and must be same-origin HTTP(S); redirects, credentials in URLs and URL fragments are refused. The entry always reads its adjacent config. Query parameters, hashes, file drops and messages cannot replace the chosen app.

Optional `directory` names where the app came from when a directory serves this shell for it: `{"runs": "/api/apps/x/runs", "storage": "/api/apps/x/storage"}`, both same-origin, the first `POST`ed to once when the app is up and the second reached by the app's scripts as `softn.storage.*`. A standalone deployment leaves it out.

Optional `layout` is `"app"` (the default) or `"page"`. An app pins itself to the viewport and scrolls inside, which suits one that lays out its own screen. A page grows with its content and lets the document scroll, which suits one that reads as a long page: under `"app"` that gets a second scrollbar beside the document's and a header that scrolls away. Only the shell's own layout changes; the bundle is the same either way.

Optional `savedLogins` is `"deny"` (the default) or `"allow"`. The app is drawn in the site's own page, so a password manager cannot tell its password field from the site's: it would fill in whatever login is saved for the site, and the app would read it. So no field an app draws is filled with a saved login. Set `"allow"` where the site is this app's alone, on a domain or subdomain of its own, so that people can save their password for it. Do not set it for an app that shares its origin with a sign-in page or with other apps.

Optional `host` names a same-origin JavaScript module whose default export returns the function the app's `softn.backend.call(action, input, callback)` reaches: `export default async ({config}) => async (action, input) => result`. It is for an app whose actions need something only its host should hold, such as a key, a live connection or a person's consent, and that asks for them by name instead of holding them. The shell loads it once, after the bundle and before the app mounts, and fails closed: a module that is named but will not load, exports no function, or produces no function stops the page with the ordinary failure screen rather than running the app without its backend. The module runs with the page's own authority, outside the bundle's sandbox, so it follows the bundle's location rules and belongs to deployment configuration only. The directory never sets it, because the directory builds each configuration from a fixed set of server-chosen fields and a publisher cannot reach this one. An embedding that calls `mountSingleApp` (`@softn/single-shell/mount`) directly can pass a `backendCall` option instead, and that takes precedence.

The shipped `.htaccess` sends `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: credentialless`, the same cross-origin
isolation softn.com sends for `/play/<app>`. It makes `SharedArrayBuffer`
available to the page, which nothing shipped uses today; `credentialless`
keeps images and model files from other origins working without CORP
headers. A host that reads no
`.htaccess` (nginx) must add the two headers itself, or an app is not
isolated there as it is on the site. Cross-origin
`<iframe>` embeds inside an app need the framed page to send a COEP of its
own, exactly as on the site.

It also lets no other site frame the app (`Content-Security-Policy:
frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`) and sends
`Referrer-Policy: strict-origin-when-cross-origin`. The page shows the
permission bar and its Allow button, and a site that framed it could cover
the bar with a look-alike and take a visitor's click as a grant. To embed
the app on another site of your own, list that origin after `'self'` and
remove `X-Frame-Options`. On nginx, add these three headers too.

A folder this is uploaded into may hold what is not meant for visitors, so the
`.htaccess` refuses dot files and folders (`.git/config`, `.env`, but not
`/.well-known/`, which a certificate's challenge needs), `config.json`, and
the endings backups have. On nginx, the same is
`location ~ /\.(?!well-known(?:/|$)) { deny all; }` and
`location ~* (?:/config\.json|\.(?:bak|old|orig|save|sql(?:\.gz)?|(?:sqlite3?|db)(?:-wal|-shm|-journal)?|tar|tar\.gz|tgz|zip))$ { return 404; }`.

### Inside softn.com

The site build places this same shell under `/play/`, and the directory API serves `/play/<slug>` for every published app: the shell's `index.html` with the app's configuration written into the document as `<script type="application/json" id="softn-runtime-config">`. When the entry finds that element it reads the configuration from it instead of fetching `runtime.config.json`, resolves locations against the page's own address, and lets the browser cache answer for the bundle — the directory names a version-addressed URL whose bytes never change, with the digest pinned — where a standalone deployment's bundle is always fetched `no-store`, since an operator replaces `app.softn` in place. Those pages also wear the slim bar the web runtime draws over every app — the way back to the directory and to the app's page, the menu, fullscreen, and a fold-away that is remembered per browser — which the shell shows only when the configuration carries `directory` and an `id`; a standalone deployment stays unbranded. Everything else is the same: the config keys, the limits, the permission bar, the grant scoped to the page and the bundle digest, the local records keyed by the page path and `id`. An app the site owner has marked trusted in its `app.json` is served with `"permissionMode": "preapproved"`, exactly as below; see `apps/softn-api/README.md`.

The sample bundle is generated only when `public/app.softn` is absent, never committed, and never overwrites your supplied file. For custom builds place your bundle there before building, or replace it after deployment. Config is capped at 16 KiB, sidecar permissions at 64 KiB and the compressed bundle at 32 MiB; the shared core ZIP validator also applies its entry/decompression limits. Fetch startup is bounded to 60 seconds.

### A page of your own site

A page of your site can be the app with no bundle at all. Put this archive's contents in a folder beside the page (`softn/`, say) and name its loader as the first script in the page's `<head>`:

```html
<head>
  <script src="softn/softn.js"></script>
  <title>Field notes</title>
  <link rel="stylesheet" href="styles.css">
  <script src="main.js"></script>
</head>
```

`softn.js` is a plain script. It keeps the rest of the document from being drawn or run (it writes a hidden `<plaintext>`, so the browser holds what follows as text), and loads `softn-page.js`, the zero-React runtime built for this (`src/page.ts` / `src/page-shell.ts`). That fetches the page's own text and what it names (`@softn/single-shell`, `loadContainer.ts`): `<script src>` and `<logic src>` files and what they import, `<link rel="stylesheet">` files, imported pages, and `xdb/<name>.xdb` for each collection the page binds, when the site has one. They are assembled as a bundle's text is (`assembleContainer.ts`), with the page as `main`. Pictures and other files are read by the browser from the site, by their paths: `asset("x.png")` answers `x.png`. Each file is capped at 2 MiB and the whole at 16 MiB and 256 files, and all must be in the page's folder or below it, on its origin.

A `manifest.json` beside the page is read for its `id`, theme and other configuration (the page stays `main`), and for the logic and seed files it lists in `files.logic` and `files.xdb`, which run before what the page names: a Python page lists its helper modules there, since `import helpers` names a module and not a file. A `permission.json` says what the app may use; without one the app is granted nothing. Every page of a site keeps one store of records, keyed by the folder and the manifest's `id` (`site` when it has none). The deployment theme is light and the layout `page`, so the document scrolls as a site does.

Placed after other tags, or written `async`, `defer` or as a module, the loader cannot stop the browser: it hides the page until the app is drawn, but the scripts before it have run, and the browser runs the page's code files itself (they fail at their first `import` or `export`). `<script src="softn/softn.js" data-page="app.html">` runs another page of the site in this one's place. The loader asks for `manifest.json`, `permission.json` and `xdb/<name>.xdb` for each collection the page binds; where the site has none of one, the page loads without it, and some browsers report the request as not found in their console. The runtime's folder must be on the page's own site; scripts and stylesheets from other sites are not loaded.

## Permissions and local records

By default (`"permissionMode": "prompt"`), the app loads immediately with capabilities withheld. A compact, unbranded bar above the app lists requested access, with expandable permission details, Allow and Not now. The bar occupies its own space instead of covering the app; visitors can interact with the app while deciding. Dismissing it leaves access disabled and exposes Review permissions without restarting the app. Allowing access updates the runtime permission configuration; the shared engine may reinitialize scripts so startup features can retry with permission. Browser camera/microphone prompts remain independent. Consent is scoped to the config location, exact bundle digest and full permission declaration; changing the app or host restrictions asks again. Storage failures do not prevent a session-only grant.

For a trusted application, the site operator can set `"permissionMode": "preapproved"` in `runtime.config.json` to enable its declared capabilities immediately without the permission bar. This requires a valid `sha256` bundle pin. It preserves declared host and file scope restrictions, does not write a visitor consent record, and cannot bypass browser file selection or camera/microphone prompts. This option belongs to deployment configuration, not the app manifest. The PHP packager's `--preapprove-permissions` flag generates this configuration; deploy the updated frontend alongside it.

Local XDB records use the deployment config path plus its `id`, not the bundle's chosen display name. Keep those stable to preserve records between your trusted app updates. Use a different `id` for a different application. Bundle seeding preserves existing records. The runtime does not register an app in the regular launcher's bundle cache. Manifest-defined server synchronization is not automatically enabled by this standalone host. The manifest's `config.execution` is forwarded as the launcher forwards it: `"worker"` asks for the app's script to run in a worker thread, which the shared runtime grants only when the script passes its compatibility checks; any other value, or none, runs the script on the main thread. Rendering, including 3D scenes, stays on the main thread either way. Local imports, assets, UI/logic, 3D, audio and explicitly permitted model features use the shared runtime. Optional AI/speech files remain separate and are fetched when used; no model weights are included. The runtime shell is smaller than the full website, but an arbitrary 3D/AI app still needs the corresponding engine payloads.

## Distribution limits

There is no download button, launcher export route or source map in the production runtime. This is **not copy protection**: a browser must receive the app's bytes to execute them, and visitors can recover them through network tools, memory or browser storage. File extensions, encryption with a browser-held key, disabling right-click, or hiding branding cannot prevent that. For access-controlled delivery, put the entire deployment behind server-side authentication and authorization; even authenticated viewers can extract what their browser receives. Keep secrets and proprietary server-only logic on a server.

The shell does not inject visible branding, but application text, browser developer tools and required license notices can identify its implementation. Preserve LICENSE, NOTICE, third-party inventory and speech notices. They need not appear as runtime chrome. No private apps or artwork are included in this repository or the default archive.

## Validation

On 2026-09-07, the production build was tested in Chromium on Windows at the site root and at `/nested/`. The sample's click handler executed in the actual ZIPP VM. The app was interactive while the permission bar was visible; Not now and Review permissions preserved its state. Allowing persisted the grant, and changing allowed hosts requested consent again. An intentionally delayed config response displayed the loading spinner. A separate primitive 3D scene rendered without browser warnings or errors. The package script verifies every archive entry against its input bytes.

The new workspace has regression coverage for configuration, bounded loading, permissions, integrity, sample logic composition and the non-blocking permission bar. Browser smoke checks do not establish compatibility with every app, local model, speech device or hosting configuration. No model weights were downloaded during these checks. The full distribution is approximately 41 MiB compressed, including optional engine assets and legal notices; the initial JavaScript entry is approximately 470 KiB gzip, with additional runtime assets loaded separately.

## Optional Apache/PHP backend

`npm run package:single -- --with-backend` produces both the static-only ZIP and
`softn-app-static-with-backend-linux-x64-vVERSION.zip`. CI builds and tests both, and tag releases
attach both alongside the website archive. The backend variant contains `webroot/`
and a separate private `backend/` with softn-runner (which answers requests without Node),
bundled Linux x64 Node, SQLite and ZIPP WASM.
The example client works without configuring a backend. Enable server support only
when your app needs it; follow the included README.md (the short explainer
every release archive carries) and DEPLOYMENT.md, which is the
[PHP deployment guide](https://github.com/f2i-com/softn.com/blob/main/apps/softn-host-php/SINGLE_APP_DEPLOYMENT.md).

PHP/WASM is the Apache hosting option; the Rust server remains available for its
additional native capabilities. A third option, [the PHP-served single app](SINGLE_APP_PRIVATE.md),
keeps the archive in a private directory and serves the page and its entries from PHP
instead of putting `app.softn` on a URL. No private applications or provider credentials are
included. The standalone browser archive remains available without any server files.
