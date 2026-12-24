<div align="center">

# SoftN

**Full-stack sandboxed web apps — frontend, backend, and SQLite database — running right inside your browser.**

[![Core License: Apache-2.0](https://img.shields.io/badge/Core_License-Apache_2.0-35e0c0?style=flat-square)](LICENSE)
[![ZIPP Engine](https://img.shields.io/badge/ZIPP-v0.0.54-ff8a4c?style=flat-square)](https://github.com/f2i-com/zipp.org)
[![XDB SQLite WASM](https://img.shields.io/badge/XDB_SQLite_3-v0.1.4-4c9aff?style=flat-square)](crates/softn-xdb)
[![Node](https://img.shields.io/badge/Node-%3E%3D24.19-8b94a2?style=flat-square)](package.json)

[Full-Stack Containers](#full-stack-sandbox-in-the-browser) · [Runtime Extensions](#optional-zipp-runtime-extensions) · [Quick Start](#quick-start) · [Hosting](#choose-where-it-runs) · [Docs](https://softn.com/docs/) · [Try Online](https://softn.com/)

</div>

---

SoftN packages an entire web application — **any frontend** (HTML/JS, React, Vue, or visual `.ui`), an optional **sandboxed backend** (PHP 8, JavaScript/TypeScript, Rust, or Python), a **SQLite 3** or local **XDB** database, and explicit capability permissions — into **one portable `.softn` file**.

Open a `.softn` bundle in the browser and the whole stack runs **completely locally inside WebAssembly Workers** powered by [ZIPP](https://github.com/f2i-com/zipp.org) (`v0.0.54`) and **XDB SQLite 3 WASM** (`v0.1.4`) — no server, no Docker, no install. When you are ready to share it with a team, deploy the **exact same `.softn` file** multi-user on **[FormLogic](https://formlogic.com)**, `softn-server`, or PHP hosting inside ZIPP `safe-sandbox` with **zero app code changes**.

> **Try it live:** [softn.com](https://softn.com/) · [App Directory](https://softn.com/apps) · [Web Runtime](https://softn.com/web/) · [Agent](https://softn.com/studio/) · [Game Studio](https://softn.com/game/) · [Visual Builder](https://softn.com/builder/) · [Documentation](https://softn.com/docs/)

---

## Full-Stack Sandbox in the Browser

Think of a `.softn` bundle as a portable, capability-sandboxed container for a web app:

```text
  Your Browser Tab (Zero Server Required)
  ┌─────────────────────────────────────────────────────────────────────┐
  │  Frontend UI  (React · Vue · HTML/JS · or classic .ui)              │
  │  Runs in a ZIPP WASM Worker · renders inside a closed Shadow DOM    │
  └──────────────────────────┬──────────────────────────────────────────┘
                             │  standard fetch('/api/orders')
                             ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │  Sandboxed Backend  (PHP 8 · JS/TS · Rust · or Python)              │
  │  Runs in an isolated ZIPP Backend Worker · virtual cookies & VFS    │
  └──────────────────────────┬──────────────────────────────────────────┘
                             │  standard PDO('sqlite:app.db') / sqlite
                             ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │  XDB SQLite 3 WASM Database  (persisted locally in IndexedDB)       │
  │  Same bundle scales multi-user on FormLogic / softn-server          │
  └─────────────────────────────────────────────────────────────────────┘
```

### 1. Run a real full-stack app locally — zero backend setup

![Order Desk full-stack PHP 8 and SQLite 3 app running live inside SoftN Agent completely in the browser](docs/readme-assets/fullstack-preview.jpg)

**Order Desk** runs inside **SoftN Agent** with no external server. Standard frontend code calls `fetch('/api/orders')`, routed directly to `backend/index.php` inside a **PHP 8.4 ZIPP WebAssembly Worker**, persisting changes to **SQLite 3** in IndexedDB.

### 2. Edit standard backend code right beside your UI

![Editing backend/index.php with standard PHP 8 PDO SQLite queries inside SoftN Agent](docs/readme-assets/fullstack-backend-code.jpg)

Write standard **PHP 8** (`new PDO('sqlite:app.db')` or Slim 4), **JavaScript / TypeScript**, **Rust / Axum**, or **Python** handlers alongside your frontend, and edit them directly in **Agent** or **SoftN Builder** with zero proprietary backend lock-in.

### 3. Inspect and edit SQLite visually (and with AI)

![SoftN Agent Data tab showing the built-in mini-phpMyAdmin SQLite 3 Explorer browsing the orders table](docs/readme-assets/fullstack-sqlite-data.jpg)

The shared **Data** tab in **Agent** and **Builder** provides a built-in **mini-phpMyAdmin SQLite 3 Explorer** — create/alter/drop tables, columns, and indexes, browse/edit rows, run SQL queries, export `.sql`/`.db`, sync edits back into your `.softn` bundle, or let SoftN Agent inspect schemas and run migrations safely.

---

## Highlights

| Capability | What it gives you |
| :--- | :--- |
| **Full-Stack Web Containers (v2)** | Package standard HTML5, CSS, ES modules (`.js` / `.ts` / `.py`) — or a zipped Vite React/Vue `dist/` build — with an optional sandboxed HTTP backend (**PHP 8 / Slim 4**, **JS/TS**, **Rust/Axum**, or **Python**) and **SQLite 3** in one `.softn` file. |
| **Any Frontend × Any Backend** | Pair **React**, **Vue**, **HTML/JS**, or classic **`.ui`** pages with **Local XDB collections**, **FormLogic hosted tables & API**, or a **sandboxed PHP/JS/TS/Rust/Python + SQLite** backend. |
| **Sandboxed Local & Multi-User** | Run completely offline in browser ZIPP WASM Workers with IndexedDB SQLite, or scale multi-user on **FormLogic**, `softn-server`, or `softn-host-php` strictly inside **ZIPP `safe-sandbox`** (never native OS PHP/Python/shell). |
| **Pay-as-you-go WASM Engines** | Boots on `zipp-javascript-lite.wasm` (~818 KiB Brotli) and lazily loads `javascript`, `typescript`, `python-base`, `php`, `rust` (`ZIPP v0.0.54`), and `xdb-wasm` (`v0.1.4`) only when an app needs them. |
| **Optional Runtime Extensions** | Embed Flash (`.swf`), .NET / VB6, Office (VBA, Access, Excel), BI (PBIP/DAX/Power Query), Android (`.apk`), and experimental iOS runtimes inside isolated signed Workers via [`f2i-com/zipp-extensions`](https://github.com/f2i-com/zipp-extensions) — opt-in, never bundled in core builds. |
| **Native V8 Three.js & Widgets** | Import `'three'` directly (including `THREE.loadGLTF` + `MeshoptDecoder`) to offload WebGL2 onto host GPU without bundling Three.js, plus zero-bundle `'preact'`, `'htm'`, `'marked'`, `<softn-chart>`, and `<softn-datagrid>`. |
| **Agent, Builder & AI Tools** | Hybrid visual + code editors for v2 containers and v1 `.ui` apps, with the shared SQLite 3 Explorer, automatic session restore, and Agent support for OpenAI, Anthropic, Ollama, LM Studio, or custom endpoints. |
| **[Game Studio and the 3D SDK](packages/@softn/game/README.md)** | Make 2D and 3D games in the browser: draw sprites and tile maps, cut and join shapes, and give a whole scene sky light, physically based materials, contact shadows, reflections and temporal anti-aliasing in one step. Edit Blender Geometry Nodes, surface scatter, Bézier curves, modifiers, IK, materials and sampled NLA stacks. Import Godot text and binary scenes with layered animation trees, discrete blends, named transitions, one-shots, track masks, events, supported GDScript and spatial shaders. Bake multi-level navigation meshes, light scenes with HDR skies, volumetric fog and planar mirrors, and simulate cloth, rope, two-way soft-body collisions, vehicles, buoyancy and ragdolls. Stream procedural terrain with GPU vegetation and dynamic weather in Wildlight Trail. Carry player stats across embedded or HTTPS-hosted `.softn` levels. Try animated character LOD in Manta School and world streaming, occlusion culling and GPU particle collisions in Cloud Post. Race a snowboard down a mountain in Snowcap Sprint, drive a rally in Dune Rally and surf in Offshore. Debug visual logic in ZIPP and export `.softn` games. Play and exports prefer WebGPU with automatic WebGL 2 fallback. Supports JavaScript, TypeScript and React. |
| **Strict Capability Permissions** | Every network host, camera, microphone, file picker, GPU, sync, and storage access requires explicit declaration in `permission.json` and user consent. [Permissions guide →](https://softn.com/docs/permissions/) |

---

## SoftN v2 Web App Containers

SoftN v2 (`@softn/container` / `<softn-app>`) executes standard web apps inside a **Rust/WASM container kernel** (`crates/softn-core` + `crates/softn-wasm`) with strict isolation:

- **Bring unmodified web apps:** Write plain HTML/CSS/JS/TS, use hosted zero-build Preact/HTM modules, or zip a Vite **React 18/19**, **Vue 3**, **Svelte 5**, **Solid**, **Preact**, or **Lit** `dist/` build directly into a `.softn` or `.zip` archive with zero code rewrites.
- **Worker + Closed Shadow DOM isolation:** Guest scripts never touch the host `window` or main thread. Code runs inside a dedicated Web Worker on the ZIPP WASM VM while a host microkernel applies batched surgical DOM patches inside a closed `ShadowRoot`.
- **Rich Web API surface inside the sandbox:** Supports capability-gated `fetch` (including streaming `response.body`), `XMLHttpRequest`, `WebSocket`, `EventSource`, scoped `IndexedDB` (Dexie, idb, localForage), `crypto.subtle`, `customElements` / Shadow DOM, Canvas 2D & WebGL2/Three.js, Web Audio & gapless PCM streaming, nested `<softn-app>` containers, and `new Worker()`.
- **Unified v2 / v1 detection:** Any bundle with `"engine": 2` in `manifest.json` — or any manifest-less `.zip`/`.softn` containing `index.html` — opens as a v2 Web Container; classic `.ui` bundles open on the v1 pipeline.

```text
my-web-app.softn  (full-stack v2 container, or zip any Vite dist/ folder directly)
├── public/index.html   # Standard HTML5 entry (or root index.html; auto-discovered)
├── public/app.ts       # ES modules (.js, .mjs, .ts) or Python (.py) run in the ZIPP Worker
├── backend/index.php   # Optional sandboxed HTTP backend (PHP/Slim 4, JS/TS, Rust, or Python)
├── backend/schema.sql  # Optional SQLite schema/seed (or bundled *.db / seedJson)
├── manifest.json       # Optional: "engine": 2 plus frontendRoot, backend, and databases
├── permission.json     # Optional: declared capabilities ("net", "files", "mic", etc.)
└── xdb/*.xdb           # Optional: seeded local collections via `import { db } from 'softn:db'`
```

<details>
<summary><strong>Minimal zero-build Preact + local database example</strong></summary>

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Field Tracker</title>
    <link rel="stylesheet" href="softn:ui.css" />
  </head>
  <body class="container stack gap-md">
    <div id="app"></div>
    <script type="module">
      import { h, render } from 'preact';
      import { useState } from 'preact/hooks';
      import htm from 'htm';
      import { db } from 'softn:db';

      const html = htm.bind(h);
      function App() {
        const [items, setItems] = useState(() => db.query('tasks'));
        const add = () => {
          db.create('tasks', { title: `Item #${items.length + 1}` });
          setItems(db.query('tasks'));
        };
        return html`
          <div class="card stack gap-sm">
            <h1>Field Tracker (${items.length})</h1>
            <button class="btn primary" onClick=${add}>+ Add Task</button>
          </div>
        `;
      }
      render(html`<${App} />`, document.getElementById('app'));
    </script>
  </body>
</html>
```

</details>

Run the standalone multi-container showcase locally (compiled Kanban `dist/`, zero-build Preact + `softn:db`, and a 1.5 KB Split-Realm Three.js 3D demo):

```bash
npm run demo:container   # builds @softn/container + showcase and serves http://127.0.0.1:4830
```

> Embedding `<softn-app>` on your own page requires `script-src 'self' 'wasm-unsafe-eval'` and `worker-src 'self' blob:` in your CSP. See the [Full-Stack Web Containers guide](https://softn.com/docs/web-containers/) and [RFC](docs/rfcs/softn-v2-container.md).

---

## Agent Bridge and headless games

Publish one ordinary `.softn` archive for people and agents. Open `/play/<slug>` for normal use or `/play/<slug>?agent=1` to request consent for a fresh session. Game Studio's agent export option supports a bundled JavaScript or TypeScript API and SQLite. [Set up a single export](docs/engineering/AGENT_BRIDGE.md#one-export-for-both-modes) for an existing project.

An app can opt into a small public model and named actions. The player asks for permission and starts an isolated local copy with temporary data. The same controls are available through browser WebMCP tools and a keyboard-accessible panel. Game Studio can advance a seeded game without a canvas or GPU and replay the run.

After `npm ci` and `npm run build:packages`, run `npm run e2e:install`, `npm run test:agent` and `npm run dev -w @softn/web`. Follow the [author and testing guide](docs/engineering/AGENT_BRIDGE.md) to open the real Component Showcase, the TypeScript counter and [Sinder on the Quay](examples/game-studio/sinder/). See [Game Studio](apps/softn-game/README.md) for export settings and the [verification report](docs/engineering/AGENT_BRIDGE_REPORT.md) for tested browsers and limitations.

### Create games and apps with WebMCP

Open `/game/?agent=1` for a single level, `/game/?agent=1&mode=campaign` for scripted games with linked levels, or `/builder/?agent=1` for web apps. The [Studio walkthrough](docs/engineering/STUDIO_AGENT.md) shows how to build, test and repair a project, save private checkpoints across conversations, and request owner approval. The campaign and [Work Orders](examples/agent/work-orders) starters use local TypeScript APIs and temporary SQLite test data. Each capability needs explicit permission.

### Give an agent temporary editing access

The PHP directory can delegate app source edits, version publishing, listing changes, thumbnails and reversible unpublishing. The feature starts disabled. Configure the private password and origin, then use `/agent` to manage grants, review changes and revoke access. A browser agent pairs at `/agent?connect=1`. Remote MCP clients use OAuth at `/api/admin/mcp`. See [temporary agent editing](docs/engineering/AGENT_EDITING.md) for setup, permissions and local tests.

### Submit an app to the directory

Ask SoftN Agent to prepare a publication, then choose **Review publishing**. For a WebMCP client, open `/publish?agent=1` on your directory and choose **Enable agent submission**. A browser agent can propose one new listing with a thumbnail. You inspect and approve it before upload. This is a separate permission from testing an app.

For a local coding agent, start with the offline review below. See [agent publishing](docs/engineering/AGENT_PUBLISHING.md) for approval, version updates and Git pushes.

```sh
npm run --silent publish:app -- --site https://softn.com --source ./dist/app.softn --thumbnail ./cover.png
```

## Optional ZIPP Runtime Extensions

SoftN containers can optionally mount signed compiled WebAssembly runtime extensions published at [`f2i-com/zipp-extensions`](https://github.com/f2i-com/zipp-extensions) and pinned with Ed25519 signatures + SHA-256 digests in [`extensions.lock.json`](extensions.lock.json):

| Extension | Target & Formats | Execution & Isolation |
| :--- | :--- | :--- |
| **`zipp-flash`** | Flash / ActionScript (`.swf`, `.zbc`) | Dedicated isolated Web Worker with canvas/audio/input bridge; a single SoftN web app (like [Flash Arcade](examples/flash-arcade/)) can embed multiple `.swf` files sharing one Worker cleanly. |
| **`zipp-dotnet`** | .NET & VB6 (`.exe`, `.dll`, lazy `vb6`) | Sandboxed WASM runtime for WinForms / console / Classic VB6 apps inside `<softn-app>`. |
| **`zipp-office`** | VBA, Access & Excel (`.xlsx`/`.xlsm`/`.xlsb`/`.xls`, `.mdb`/`.accdb`, `access-bundle`, `.bas`/`.cls`) | Clean-room dedicated-Worker runtime with base VBA plus lazy `access` (XDB SQLite) and `excel` submodules; password-encrypted documents refused. |
| **`zipp-bi`** | PBIP/PBIR/TMDL (`pbip-zip`) & FormLogic native (`bi-native`) | Clean-room dedicated-Worker analytics runtime with DAX, Power Query M, and XSS-safe SVG dashboards (`.pbix`/`.pbit` inspect-only). |
| **`zipp-android`** | Android packages (`.apk`, `.dex`, `.jar`) | Runs supported APKs in a worker. DEX and JAR support is limited to inspection. |
| **`zipp-ios`** | iOS bundles (`.ipa`, ARM64 Mach-O) | Runtime asks before starting an experimental iOS session. |

- **Website and core builds**. The combined website (`npm run dev` and `npm run build:site`) stages signed ZIPP packs by default. The browser loads a pack when an app requests it. Use `-- --core-only` with either command to leave packs out. Library builds and the public release archive stay core-only by default.
- **Transparent licensing:** Extensions are distributed under `LicenseRef-ZIPP-Runtime-Proprietary` (**Website Live Pty Ltd**) — free for personal, educational, and non-commercial development & testing plus a 30-day organisation-wide non-production evaluation; commercial use and public/production hosting require a commercial licence via [formlogic.com](https://formlogic.com). User apps remain owned by their authors. See [docs/engineering/ZIPP_EXTENSIONS.md](docs/engineering/ZIPP_EXTENSIONS.md).

---

### Updating a deployed website

Extended sites include an optional [PHP updater for signed ZIPP packs](docs/engineering/ZIPP_UPDATER.md).
From the deployed site root, run `php api/update-zipp.php --check` to see available versions.
Run `php api/update-zipp.php --apply` to verify and install them. You can schedule this command with cron.
For reproducible builds, [refresh the repository's extension pins](docs/engineering/ZIPP_EXTENSIONS.md#refreshing-the-source-repository) separately.

### Flash Studio and .NET Visual Studio in Builder and Agent

Choose **Builder → New → Visual designers** or start from the Agent dashboard.
Flash Studio supports ActionScript 2 and 3. .NET Visual Studio supports C# and VB.NET WinForms.
Choose **Run** to open the compiled app in Runtime. Keep **Include the source**
selected to reopen the project later. The combined site builds available editors from the adjacent
`zipp-flash` and `mqvb.com` repositories. See the [editor SDK and build guide](docs/engineering/ZIPP_AUTHORING.md).

## Quick Start

Requires **Node.js 24.19+** (`.nvmrc`) and npm. The first build or test automatically downloads and verifies the pinned ZIPP WASM release (`npm run fetch:zipp`) — Rust is only needed for native hosts or kernel crates.

```bash
git clone https://github.com/f2i-com/softn.com.git
cd softn.com
npm ci
npm run build:packages
npm run dev
```

Open `http://localhost:1420` (all web apps are proxied under one origin, plus `/api/` when PHP is on `PATH`):

| Route | Purpose |
| :--- | :--- |
| `/` | Front page: an idea to build, starters to change and games to play |
| `/apps` | Searchable app directory with category and hosting-mode filters |
| `/builder/` | Hybrid visual + code IDE with SQLite 3 Explorer and live viewport preview |
| `/studio/` | AI-assisted workspace (OpenAI, Anthropic, Ollama, LM Studio, or local manual editing) |
| `/game/` | [Game Studio](packages/@softn/game/README.md) for making 2D and 3D games in the browser. Also available in **Builder → New → Game Studio**. Use **Apply changes** to update Builder’s preview. |
| `/web/` | Multi-tab browser runtime, local library, offline cache, and **Open a folder** picker |
| `/docs/` | Live-rebuilding documentation generated from `docs/content/softn-docs.json` |
| `/api/` | Directory & flexible hosting PHP API (auto-started when PHP 8.1+ is on `PATH`) |

### Bring your own web app

1. Open **Runtime (`/web/`)** → **Open a folder** and select any folder containing `index.html` (such as a Vite `dist/` directory).
2. To share it, zip that folder (with optional `backend/`, `manifest.json`, and `permission.json`) into a `.softn` or `.zip` file.
3. For PWAs, use `manifest.webmanifest` so the root `manifest.json` stays reserved for SoftN metadata.

---

## See an App Powered by ZIPP

![Fieldnotes running inside SoftN Builder, with editable fields and a live task dashboard](docs/readme-assets/builder-preview.jpg)

**Fieldnotes** is a checked-in teaching app ([source](examples/fieldnotes/README.md) · [bundle](apps/softn-site/public/examples/Fieldnotes.softn)) demonstrating classic `.ui` + `.logic` + XDB alongside the starter web apps ([`examples/offline-web-apps`](examples/offline-web-apps)) and Flash showcase ([`examples/flash-arcade`](examples/flash-arcade)):

| Step | Source |
| :--- | :--- |
| **UI & bindings** — Form inputs bind state and call `addTask()` | [examples/fieldnotes/ui/main.ui](examples/fieldnotes/ui/main.ui) |
| **Sandboxed logic** — ZIPP validates, writes records, and updates totals | [examples/fieldnotes/logic/main.logic](examples/fieldnotes/logic/main.logic) |
| **Schema & seeds** — Collection schema and sample tasks bundled together | [examples/fieldnotes/build.mjs](examples/fieldnotes/build.mjs) |

<details>
<summary><strong>More screenshots (Builder Data view, mobile dark mode, desktop dark mode)</strong></summary>

![SoftN Builder Data view showing Fieldnotes task fields and sample records](docs/readme-assets/builder-data.jpg)

<table>
<tr>
<td width="65%" valign="top">
<h4>Responsive across viewports &amp; themes</h4>
<p>Switch between Desktop, Tablet, and Phone viewports or toggle dark/light themes without losing unfinished form input. Both palettes live in the editable bundle source.</p>
</td>
<td width="35%" align="center">
<img src="docs/readme-assets/app-mobile.jpg" width="260" alt="Fieldnotes running on a phone-sized screen in dark mode" />
</td>
</tr>
</table>

![Fieldnotes running in SoftN Runtime in dark mode](docs/readme-assets/app-dark.jpg)

</details>

---

## Choose Where It Runs

| Destination | Best for | Guide |
| :--- | :--- | :--- |
| **Browser or Desktop** | Offline-first local execution in [SoftN Web](apps/softn-web) (PWA) or the [Tauri desktop loader](apps/softn-loader). | [Desktop guide](docs/engineering/DESKTOP_APPS.md) |
| **App Directory** | Publishing to softn.com with per-app `hosting` (`browser`, `server`, or `hybrid` in ZIPP `safe-sandbox`) and optional server storage. | [Directory API](apps/softn-api/README.md) |
| **Your Own Website** | Unbranded static deployment of a single `.softn` app (with optional `backendUrl`). | [Single-App Runtime](docs/engineering/SINGLE_APP_RUNTIME.md) |
| **Private PHP Hosting** | Serve client files from a private archive. PHP withholds backend source by default. | [Private PHP Guide](docs/engineering/SINGLE_APP_PRIVATE.md) |
| **Stream a private app** | Run a `.softn` in an isolated Chromium session per viewer, locally or behind an HTTPS proxy. | [SoftN Stream](apps/softn-stream/README.md) |
| **Multi-User Backend** | Running v1 `server/*.logic` or v2 PHP/JS/TS/Rust/Python backends strictly inside ZIPP `safe-sandbox` against WAL SQLite. | [Rust Host](apps/softn-host-rust/PRIVATE_BACKEND.md) · [PHP Host](apps/softn-host-php/SINGLE_APP_DEPLOYMENT.md) |
| **FormLogic Workspace** | Connected hosted tables, auth, embedded Agent/Builder, and `softn.backend.call` / `containerHttp` actions. | [FormLogic Guide](docs/engineering/FORMLOGIC_INTEGRATION.md) |

```text
# v2 Web App Container (.softn or .zip)        # v1 Visual Component Bundle (.softn)
my-web-app.softn                               my-ui-app.softn
├── index.html          # Standard HTML5       ├── manifest.json       # App identity & entry
├── app.ts / assets/*   # ES modules & CSS     ├── permission.json     # Requested capabilities
├── backend/*           # Optional PHP/JS/RS/Py├── ui/                 # .ui pages & components
├── manifest.json       # Optional metadata    ├── logic/              # .logic or .py scripts
├── permission.json     # Optional permissions ├── xdb/                # Optional seed data
└── xdb/ or *.db        # Optional seeds/SQLite└── assets/             # Images & styles
```

> Keep credentials out of client files. In server-hosted directory mode use `"withhold_backend": true`. On the [private PHP host](docs/engineering/SINGLE_APP_PRIVATE.md), configure `backendUrl` for a deployed v2 backend. Without that setting the host refuses a full-stack app unless you explicitly share its backend with `'allowBrowserBackend' => true`.

---

## Documentation

| Topic | Read next |
| :--- | :--- |
| **Full Guides** | [softn.com/docs](https://softn.com/docs/) — generated from [`docs/content/softn-docs.json`](docs/README.md) |
| **v2 Web Containers** | [Web Containers guide](https://softn.com/docs/web-containers/) · [The browser an app is given](docs/engineering/WEB_CONTAINER_BROWSER.md) · [Architecture RFC](docs/rfcs/softn-v2-container.md) · [Showcase](examples/container-showcase) |
| **Runtime Extensions** | [ZIPP Extensions architecture & licensing](docs/engineering/ZIPP_EXTENSIONS.md) · [Flash Arcade example](examples/flash-arcade) |
| **App-Builder APIs** | [Platform capabilities (`softn:sqlite`, `softn:bundle`, `softn:apps`)](docs/engineering/APP-BUILDER-PLATFORM.md) · [Full-stack CRUD](examples/fullstack-crud) |
| **Data & Loading** | [Builder data modeling](docs/engineering/BUILDER_DATA.md) · [Bundle loading](docs/engineering/BUNDLE_LOADING.md) · [Component loading](docs/engineering/COMPONENT_LOADING.md) · [Reopening local apps](docs/engineering/LOCAL_APP_REOPEN.md) |
| **Hosting & FormLogic** | [Single-app](docs/engineering/SINGLE_APP_RUNTIME.md) · [Private PHP](docs/engineering/SINGLE_APP_PRIVATE.md) · [Rust host](apps/softn-host-rust/PRIVATE_BACKEND.md) · [FormLogic](docs/engineering/FORMLOGIC_INTEGRATION.md) |
| **Local Speech & XDB** | [Local speech](docs/engineering/LOCAL_SPEECH.md) · [XDB crate notes](docs/engineering/xdb/README.md) · [ZIPP languages](docs/engineering/ZIPP_LANGUAGES.md) |

---

<details>
<summary><strong>Deep Technical Reference — Architecture, v1 Language, 107 Components, ZIPP, XDB, Audio/3D, Hosting, Demos &amp; Security</strong></summary>

## Architecture Overview

### v2 Web App Container Pipeline (`@softn/container`)

```text
.softn / .zip (HTML + CSS + JS/TS/Py + optional PHP/JS/TS/Rust/Python backend + SQLite)
      |
      +---> Sanitized HTML + Scoped CSS ---> Closed ShadowRoot (<softn-app>)
      |                                             ^
      |                                             | Batched DOM Mutations &
      v                                             | Native V8 Three.js / WebGL2 / Canvas Ops
  Frontend Worker -> Tiered ZIPP WASM VM -----------+
                     (lite / js / ts / python)
                        |
                        +---> Hosted `/runtime/vendor/*` (preact, htm, marked, three + gltf-loader)
                        +---> Gated `softn:*` bridges (`softn:db`, `softn:net`, `softn:storage`, `softn:sqlite`)
                        +---> Optional signed Extension Workers (zipp-flash, zipp-dotnet, zipp-office, zipp-bi, zipp-android, zipp-ios)
                        +---> BackendTransport (/api/* & SSR):
                                ├── LocalBackendTransport  -> ZIPP Backend Worker (php/js/ts/rust/py) + XDB SQLite 3 WASM (IndexedDB)
                                └── RemoteBackendTransport -> softn-api / softn-server / softn-host-php (ZIPP safe-sandbox + WAL SQLite)
```

### v1 Visual `.ui` & `.logic` Pipeline (`@softn/core` + `@softn/components`)

```text
.softn/.ui Source -> Lexer -> Parser -> Renderer -> React (107 built-in + custom components)
.logic Source     -> Lexer -> Parser -> Compiler -> zipp VM (Register-based Rust/WASM VM)
```

Before each script function call, React state syncs to VM globals; after the call returns, VM globals sync back to React state.

---

## SoftN v1 Language & Components

```xml
<logic>
  let count = 0
  function increment() { count = count + 1 }
</logic>

<App theme="dark">
  <Stack direction="vertical" gap="md" padding="lg">
    <Heading level={1}>Counter</Heading>
    <Text>Count: {count}</Text>
    <Button variant="primary" @click={increment}>Increment</Button>
  </Stack>
</App>
```

Supports two-way `:bind={value}`, event modifiers (`.prevent`, `.stop`, `.self`, `.enter`, `.escape`, `.ctrl`, etc.), `class:active={expr}`, `style:--accent={expr}`, `#if / #else if / #else / #end`, `#each (item in items) ... #empty ... #end`, arrow expressions, spread syntax, and `Intl` formatters.

### Component Library (107 Components)

| Category | Count | Components |
| :--- | :---: | :--- |
| Layout | 15 | `App`, `Box`, `Stack`, `Grid`, `Card`, `Container`, `Center`, `Layout`, `Header`, `Content`, `Section`, `Sidebar`, `Split`, `Spacer`, `Divider` |
| Form | 18 | `Button`, `ButtonGroup`, `CopyButton`, `Input`, `NumberInput`, `TextArea`, `Select`, `SegmentedControl`, `Checkbox`, `Radio`, `Switch`, `Rating`, `Form`, `Field`, `Slider`, `DatePicker`, `ColorPicker`, `FileChooser` |
| Display | 15 | `Text`, `Heading`, `Badge`, `Tag`, `TagGroup`, `Avatar`, `AvatarGroup`, `Progress`, `Spinner`, `Skeleton`, `Image`, `Icon`, `Stat`, `Kbd`, `DescriptionList` |
| Feedback | 7 | `Alert`, `Modal`, `Confirm`, `Toast`, `Drawer`, `Popover`, `EmptyState` |
| Data | 7 | `List`, `ListItem`, `Table`, `DataGrid`, `TreeView`, `Pagination`, `Timeline` |
| Navigation | 5 | `Tabs`, `Breadcrumb`, `Menu`, `NavItem`, `Steps` |
| Utility | 13 | `Accordion`, `Collapse`, `Tooltip`, `Loop`, `PixelGrid`, `PixelCanvas`, `QRCode`, `QRReader`, `Camera`, `Microphone`, `AudioStream`, `DPad`, `Controls` |
| Charts | 6 | `LineChart`, `BarChart`, `PieChart`, `AreaChart`, `RadarChart`, `GaugeChart` |
| Animation | 9 | `AnimatedBox`, `AnimatedNumber`, `Marquee`, `Typewriter`, `Draggable`, `SortableList`, `PanView`, `Sprite`, `TileMap` |
| Editors | 3 | `CodeEditor`, `MarkdownEditor`, `RichTextEditor` |
| 3D | 1 | `Scene3D` (Three.js with GLTF, OBJ, FBX, STL, instancing, pointerLock, post-processing, Blender film camera) |
| Smart | 7 | `SmartGrid`, `SmartView`, `SmartForm`, `SmartCards`, `SmartList`, `SmartTimeline`, `SmartStats` |

---

## Scripting Engine (ZIPP) & XDB

- **Engine pinning:** The compiled ZIPP WASM modules live outside git and are installed into `packages/@softn/core/wasm-zipp/` from the release tagged in `apps/softn-host-rust/Cargo.toml` (`ZIPP v0.0.54`), verified against `SHA256SUMS` (`npm run fetch:zipp` / `npm run fetch:zipp -- --check`).
- **Tiers:** Lite JS (~818 KiB Brotli), full JS + Python (`javascript-python-base`, ~1.89 MB Brotli), JS-only variant for FormLogic (`wasm-zipp-web/`), and optional on-demand Torch package (`wasm-zipp-torch/`).
- **XDB:** Synchronous local-first reactive collections (`db.create`, `db.query`, `db.update`, `db.delete`, `db.startSync`) backed by IndexedDB in the browser and `crates/softn-xdb` (SQLite + CRDT sync) on native hosts.
- **Media, Games & `accel`:** Includes bundle audio (`softn.audio.*`), capability-gated 16-bit WAV `<Microphone>` / `softn.mic.*`, `<Loop frame>`, `<Controls>`, `<DPad>`, `<PixelCanvas>`, gapless `<AudioStream>`, `<Scene3D>`, and closed-arithmetic host acceleration (`accel.*`) for emulators such as SoftDOS.

---

## Applications & Deployment

| App | Role |
| :--- | :--- |
| **`softn-site`** | Marketing landing page, interactive Flash showcase, and app directory (`/`, `/apps`, `/app/<slug>`, `/publish`) |
| **`softn-web`** | Browser PWA runtime for v2 Web Containers and v1 `.ui` bundles (`/web/`) |
| **`softn-studio`** | AI-assisted full-stack workspace with headless ZIPP verification and SQLite tools (`/studio/`) |
| **`softn-game`** | Browser game editor with Maple Shrine, Flutter Meadow, Motion Lab, Motor Works, Skyport and Tilt Garden examples (`/game/`) |
| **`softn-builder`** | Hybrid visual + code IDE with mini-phpMyAdmin SQLite 3 Explorer (`/builder/`) |
| **`softn-loader`** | Tauri desktop runtime for local `.softn` files |
| **`softn-api`** | PHP directory & flexible `browser`/`server`/`hybrid` container hosting API (`/api/`) |

Assemble the full deployable website (`dist/`):

```bash
npm run build:site             # static site + apps + /shared/ + /docs/ + /api/ + .htaccess
npm run build:site -- --with-demos
npm run preview:site           # build and preview locally on http://localhost:1420
```

Hosts must send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` on every response (included in generated `.htaccess` and `nginx.conf.example`).

---

## Demos Catalogue (`softn-Examples`)

Downloadable demo bundles are pinned in `apps/softn-web/public/demos/index.json` by URL, size, and SHA-256 (`npm run fetch:demos` / `node scripts/demos/fetch-demos.mjs --check`).

| Category | Demos |
| :--- | :--- |
| **Games** | **Blockscape** (3D voxel sandbox), **DeadHours** (3D FPS), **MazeEscape3D**, **PromptlyUnemployed**, **TexasHoldem** (P2P poker), **SnakeGame**, **Twenty48**, **Blockfall** |
| **Apps** | **TheOffice** (on-device multi-agent SLM), **AIChat** (private local LLM), **WarbleWire** (acoustic QXW modem), **Pocket** (8-bit handheld emulator in `.logic`), **SoftDOS** (386 PC + AdLib/SB16 running DOOM via `accel`) |
| **Examples** | **DeviceKit** (permission showcase), **Showcase** (component gallery), **Notes** (shared storage), **ThreeDemo**, **GPUDemo** (WebGPU compute) |

---

## Security Model

| Layer | Protection |
| :--- | :--- |
| **VM Sandboxing** | ZIPP (`v0.0.54`) WASM / Rust `safe-sandbox` VM — no `eval()`, no `new Function()`, no native OS PHP/Python/shell execution, no ambient host access. |
| **Backend Sandboxing** | Both local Worker backends (`LocalBackendTransport`) and multi-user server backends (`softn-api`, `softn-server`, `softn-host-php`) execute strictly inside ZIPP `safe-sandbox` against scoped SQLite. |
| **Bridge & DOM Isolation** | Controlled `window`/`navigator` bridges; v2 containers mount UI inside a closed `ShadowRoot`; optional extension runtimes run in separate Workers with explicit capability gates. |
| **Storage & Archive Safety** | Per-app storage prefixes and IndexedDB databases; ZIP extraction rejects traversal (`../`), absolute paths, null bytes, duplicate entries, and parser differentials. |
| **Host Acceleration (`accel`)** | Opt-in capability restricted to worker mode, closed arithmetic AST subset, and views over pinned typed-array globals only. |

</details>

---

## Development & Testing

### Common Commands

```bash
npm ci                                        # install dependencies (Node >= 24.19)
npm run build                                 # build packages in order, then all web apps
npm run dev                                   # unified dev stack on http://localhost:1420
npm run dev -- --core-only                    # skip proprietary packs in the combined site
npm run sync:extensions                       # fetch & verify signed extension packs from extensions.lock.json
npm run clean                                 # remove build artifacts & Vite caches (-- --deps for node_modules)
```

Individual app dev servers (`dev:site`, `dev:web`, `dev:builder`, `dev:studio`, `dev:game`, `dev:desktop`, `dev:desktop:builder`) and workspace layout guides live in [`apps/README.md`](apps/README.md) and [`packages/README.md`](packages/README.md).

### Verification & CI

Pushes to `main` and pull requests run [ci.yml](.github/workflows/ci.yml) → [verify.yml](.github/workflows/verify.yml): build, `npm audit`, typecheck, lint, the full test suite in **2 shards** (`node scripts/checks/test-shards.mjs --plan 2`), plus path-filtered Rust crate/host checks (`crates/softn-xdb`, `crates/softn-core`, `crates/softn-wasm`, `apps/softn-host-rust`) and Linux/Windows `softn-runner` verification whenever Rust/runner/PHP-host files change. Tag pushes (`v*`) run [release.yml](.github/workflows/release.yml) with full verification, Playwright browser E2E, runner tests, and deterministic release packaging.

```bash
npm test                                      # script tests + all workspace suites
npm run test:shard -- 1/2                     # run CI shard 1 of 2 (or 2/2)
npm run typecheck && npm run lint             # TypeScript + ESLint (--max-warnings 0)
npm run docs:validate && npm run licenses:check
npm run e2e:install && npm run e2e            # Chromium E2E against built site
cargo test --all-features --locked --manifest-path crates/softn-core/Cargo.toml
cargo test --locked --manifest-path apps/softn-host-rust/Cargo.toml
```

### Key Paths

| Path | Purpose |
| :--- | :--- |
| `crates/softn-core/` & `crates/softn-wasm/` | Unified Rust/WASM container kernel (VFS, HTML/CSS sanitization, `.ui` compiler, `.htaccess`, capabilities, XDB) |
| `packages/@softn/container/` | `<softn-app>` Web Container runtime, Worker bridge, `BackendTransport`, SQLite 3 WASM, and `src/runtimes/` extension manager |
| `packages/@softn/runtime-shell/` | Shared React host wrapper (`WebContainerView.tsx`) and bundle detector used across apps |
| `packages/@softn/editor-shared/` | Shared mini-phpMyAdmin SQLite 3 Explorer (`SqliteDatabaseAdmin.tsx`) for Agent and Builder |
| `packages/@softn/core/` & `packages/@softn/components/` | v1 `.ui` parser/renderer, ZIPP VM adapter, XDB service, and 107 built-in components |
| `apps/softn-api/lib/hosted_backend.php` | Directory flexible hosting (`browser` / `server` / `hybrid`) inside ZIPP `safe-sandbox` |
| `apps/softn-host-rust/` & `apps/softn-host-php/` | Multi-user Rust (`softn-server`) and Apache/PHP container/backend hosts |
| `apps/softn-runner/` | Node-free Wasmtime + ZIPP backend runner binary (Linux musl & Windows) |
| `examples/` | Checked-in reference apps (`fieldnotes`, `container-showcase`, `offline-web-apps`, `fullstack-crud`, `flash-arcade`) |
| `scripts/build/build-site.mjs` | Assembles deployable `dist/` with `.htaccess`, `nginx.conf.example`, and `DEPLOY.md` |

---

## License

- **Core (Open Source — Apache-2.0):** SoftN Core, ZIPP Core, `@softn/container`, and all integration code in this repository are licensed under the **Apache License, Version 2.0** ([LICENSE](LICENSE) · [NOTICE](NOTICE)). Default core builds include zero proprietary binaries.
- **Optional Runtime Extensions (Proprietary):** Compiled WebAssembly runtime packs (`zipp-dotnet` + VB6, `zipp-flash`, `zipp-android`, `zipp-office`, `zipp-bi`, and experimental `zipp-ios`, distributed at [`f2i-com/zipp-extensions`](https://github.com/f2i-com/zipp-extensions) and pinned in [`extensions.lock.json`](extensions.lock.json)) are separately licensed by **Website Live Pty Ltd** (ABN `71 656 677 280`, ACN `656 677 280`, [f2i.com](https://f2i.com)) under **`LicenseRef-ZIPP-Runtime-Proprietary` v1.1** — free for personal, educational, and non-commercial development/testing in official SoftN and OAIY distributions plus a single 30-day organisation-wide non-production evaluation; commercial use and all public/production hosting require a commercial licence via [formlogic.com](https://formlogic.com). User-created applications remain owned by their authors under whatever licence they choose. See [docs/engineering/ZIPP_EXTENSIONS.md](docs/engineering/ZIPP_EXTENSIONS.md).

---

## Credits

Built with [ZIPP](https://github.com/f2i-com/zipp.org), [Tauri](https://tauri.app), [React](https://react.dev), [Three.js](https://threejs.org), and [Yjs](https://yjs.dev).
