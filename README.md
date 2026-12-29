<div align="center">

<img src="apps/softn-site/public/favicon.svg" width="72" alt="" />

# SoftN

**Web apps and games in one file. They run in a sandbox, right in your browser.**

[![Core License: Apache-2.0](https://img.shields.io/badge/Core_License-Apache_2.0-35e0c0?style=flat-square)](LICENSE)
[![ZIPP Engine](https://img.shields.io/badge/ZIPP-v0.0.58-ff8a4c?style=flat-square)](https://github.com/f2i-com/zipp.org)
[![XDB SQLite WASM](https://img.shields.io/badge/XDB_SQLite_3-v0.1.9-4c9aff?style=flat-square)](https://github.com/f2i-com/xdb.org)
[![Node](https://img.shields.io/badge/Node-%3E%3D24.19-8b94a2?style=flat-square)](package.json)

[**Try it at softn.com**](https://softn.com/) · [Apps](https://softn.com/apps) · [Agent](https://softn.com/studio/) · [Builder](https://softn.com/builder/) · [Game Studio](https://softn.com/game/) · [Documentation](https://softn.com/docs/)

<a href="https://softn.com/web/?open=/examples/Offshore.softn"><img src="docs/readme-assets/game-offshore.jpg" width="840" alt="A surfer on the face of a breaking turquoise wave, with snowy mountains behind" /></a>

*[Offshore](https://softn.com/web/?open=/examples/Offshore.softn), a surfing game from the examples. Click to play. Nothing is installed.*

</div>

SoftN packs a whole app into one `.softn` file: its pages, its backend and database if it has them, and the permissions it asks for. Whoever opens the file runs the app on their own device, in the browser, without an install, an account or a server. The same file can later serve a whole team from a server of yours.

- **For people who use apps:** open a file or pick one from the [directory](https://softn.com/apps). An app cannot reach your files, camera or the network unless it says so and you agree.
- **For people who make them:** write plain HTML and JavaScript, bring a React or Vue build, let an AI write it, or drag it together. Then change any app that somebody shares with you.
- **For teams:** move the app to [FormLogic](https://formlogic.com), your own server or PHP hosting when more people need the same data. The app's code stays as it is.

**In this README:** [Examples](#examples) · [Make your own](#make-your-own) · [How it works](#how-it-works) · [Quick start](#quick-start) · [What an app can use](#what-an-app-can-use) · [Where it runs](#where-it-runs) · [Documentation](#documentation) · [Development](#development-and-testing)

---

## Examples

### Games

Every one of these was made in Game Studio and is in this repository. Play it, then open it in Game Studio to change its scenes, models and scripts.

<table>
<tr>
<td width="33%" valign="top"><a href="https://softn.com/web/?open=/examples/Snowcap-Sprint.softn"><img src="docs/readme-assets/game-snowcap-sprint.jpg" alt="A snowboarder carving down a groomed slope" /></a><br /><b>Snowcap Sprint</b><br />Snowboarding, with gates, jumps and rivals</td>
<td width="33%" valign="top"><a href="https://softn.com/web/?open=/examples/Dune-Rally.softn"><img src="docs/readme-assets/game-dune-rally.jpg" alt="A rally car crossing a desert below red rocks" /></a><br /><b>Dune Rally</b><br />Desert stages with a co-driver who calls the bends</td>
<td width="33%" valign="top"><a href="https://softn.com/web/?open=/examples/Skyport.softn"><img src="docs/readme-assets/game-skyport.jpg" alt="A pilot jumping between the docks of a harbour above the clouds" /></a><br /><b>Skyport</b><br />A platformer in a harbour above the clouds</td>
</tr>
<tr>
<td valign="top"><a href="https://softn.com/web/?open=/examples/Tilt-Garden.softn"><img src="docs/readme-assets/game-tilt-garden.jpg" alt="A glass marble on a stone path in a small Japanese garden" /></a><br /><b>Tilt Garden</b><br />Roll a marble through eight Japanese gardens</td>
<td valign="top"><a href="https://softn.com/web/?open=/examples/Motor-Works.softn"><img src="docs/readme-assets/game-motor-works.jpg" alt="A pinball table with ramps, bumpers and a gear in its middle" /></a><br /><b>Motor Works</b><br />Build a car on a pinball table</td>
<td valign="top"><a href="https://softn.com/web/?open=/examples/Cargo-Drop.softn"><img src="docs/readme-assets/game-cargo-drop.jpg" alt="A harbour crane lowering a container onto a ship" /></a><br /><b>Cargo Drop</b><br />Load ships with a crane while the wind swings the cargo</td>
</tr>
</table>

### A full-stack app without a server

![Order Desk running in Agent, with its project files on the left and a table of orders on the right](docs/readme-assets/fullstack-preview.jpg)

**Order Desk** has a PHP backend and an SQLite database, and both run in this browser tab. The page calls `fetch('/api/orders')`, SoftN hands the request to `backend/index.php` in its own Worker, and the rows are kept on the device. The backend can also be JavaScript, TypeScript, Rust or Python.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/readme-assets/fullstack-backend-code.jpg" alt="The PHP file of the backend open in the code editor" /><br />Edit the backend beside the page it serves</td>
<td width="50%" valign="top"><img src="docs/readme-assets/fullstack-sqlite-data.jpg" alt="The orders table open in the database view, with buttons to edit each row" /><br />Browse and change the database, or run SQL on it</td>
</tr>
</table>

---

## Make your own

Three editors work on the same `.softn` files. Start in one and go on in another.

### Agent: say what you want

Describe an app and an AI builds it while you watch it run. Use your own key for OpenAI or Anthropic, or a model on your own computer through Ollama or LM Studio. You can also change the files by hand and leave the AI out. [Open Agent](https://softn.com/studio/)

### Builder: design it, or write it

![Builder showing the example app Fieldnotes in its preview, with Design, Data, Preview and Code views at the top](docs/readme-assets/builder-preview.jpg)

Drag a page together, edit its data in tables, write its code, and see it on a desktop, tablet or phone screen. Shown here is [Fieldnotes](examples/fieldnotes/README.md), an example made for learning. [Open Builder](https://softn.com/builder/)

<details>
<summary>More pictures of Fieldnotes: its data, dark mode and a phone</summary>

![Builder's Data view with the fields of a task and five sample records](docs/readme-assets/builder-data.jpg)

<table>
<tr>
<td width="72%" valign="top"><img src="docs/readme-assets/app-dark.jpg" alt="Fieldnotes in dark mode in Runtime" /></td>
<td width="28%" valign="top"><img src="docs/readme-assets/app-mobile.jpg" alt="Fieldnotes in dark mode on a phone" /></td>
</tr>
</table>

</details>

### Game Studio: 2D and 3D games

![Game Studio with a low-poly shrine on a floating island, the list of objects on the left and the settings of the selected fox on the right](docs/readme-assets/game-studio.jpg)

Build scenes from shapes, models and terrain, light them, give them rules without code or scripts in JavaScript and TypeScript, and press Play. It reads Blender and Godot projects and exports a `.softn` file. Games can use the mouse, gamepads, touch, sound and WebAssembly. [Open Game Studio](https://softn.com/game/) or read [everything it can do](packages/@softn/game/README.md).

<details>
<summary>An example game open in Game Studio</summary>

![Skyport in Game Studio, with its pilot between two houses on a cliff](docs/readme-assets/game-studio-skyport.jpg)

</details>

### Or bring an app you already have

Open [Runtime](https://softn.com/web/), choose **Open a folder** and pick any folder with an `index.html` in it, such as the `dist/` of a Vite build. To share it, zip that folder and name it `.softn`. React, Vue, Svelte, Solid, Preact and Lit builds run as they are.

---

## How it works

```text
  Your browser tab
  ┌───────────────────────────────────────────────────────────────┐
  │  Page        HTML, CSS, JavaScript, React, Vue …              │
  │              its code runs in a Worker, not on the page       │
  └──────────────────────────────┬────────────────────────────────┘
                                 │  fetch('/api/orders')
  ┌──────────────────────────────▼────────────────────────────────┐
  │  Backend     PHP, JavaScript, TypeScript, Rust or Python      │
  │  (optional)  in a Worker of its own                           │
  └──────────────────────────────┬────────────────────────────────┘
                                 │  PDO, sqlite …
  ┌──────────────────────────────▼────────────────────────────────┐
  │  Database    SQLite 3, kept on this device                    │
  └───────────────────────────────────────────────────────────────┘
```

An app's code never runs on the page that shows it. [ZIPP](https://github.com/f2i-com/zipp.org), an engine written in Rust and compiled to WebAssembly, runs it inside a Worker. The app sees a document, a `window` and the web's usual APIs there. SoftN carries its changes over to a closed part of the real page and sends clicks and keys back.

What reaches further than that, such as the network, the camera or your files, has to be named in the app's `permission.json`, and you are asked first. [How permissions work](https://softn.com/docs/permissions/)

Only the engine an app needs is downloaded. Most apps start on ZIPP Lite, about 835 KiB compressed.

---

## Quick start

Requires **Node.js 24.19 or newer** (`.nvmrc`) and npm. The first build downloads the pinned ZIPP release and checks it. Rust is only needed for the native hosts and the kernel crates.

```bash
git clone https://github.com/f2i-com/softn.com.git
cd softn.com
npm ci
npm run build:packages
npm run dev
```

Open `http://localhost:1420`:

| Address | What is there |
| :--- | :--- |
| `/` | Front page: an idea to build, starters to change and games to play |
| `/apps` | App directory with categories and search |
| `/web/` | Runtime: run apps in tabs, keep them on this device, use them offline |
| `/studio/` | Agent |
| `/builder/` | Builder |
| `/game/` | Game Studio |
| `/docs/` | Documentation, built from `docs/content/softn-docs.json` |
| `/api/` | The directory's PHP API, started when PHP 8.1 or newer is on your `PATH` |

### The smallest app

An app can be one `index.html` in a zip. This one keeps a list in a database on the device:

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

`preact`, `htm`, `three` and `marked` come with SoftN, so nothing has to be bundled. More examples are in [`examples/`](examples), and `npm run demo:container` serves three of them at `http://127.0.0.1:4830`.

---

## What an app can use

| For | An app has |
| :--- | :--- |
| **Pages** | HTML, CSS, ES modules, TypeScript and Python, custom elements, Shadow DOM, `<table>`, `<dialog>` and forms |
| **Frameworks** | React 18 and 19, Vue 3, Svelte 5, Solid, Preact and Lit builds without changes |
| **Backend** | PHP 8 with Slim 4, JavaScript, TypeScript, Rust with Axum, or Python, behind the app's own `/api/` |
| **Data** | SQLite 3, `localStorage`, `IndexedDB` (Dexie, idb and localForage run), and synced collections with `softn:db` |
| **Graphics** | Canvas 2D, WebGL 2, and Three.js drawn on the graphics card |
| **Sound** | `new Audio()`, `<audio>` and `<video>`, and Web Audio with `AudioContext` |
| **Games** | Pointer lock, gamepads and touch |
| **Speed** | WebAssembly modules from the app's own files, and Workers |
| **Network** | `fetch` with streaming, `XMLHttpRequest`, `WebSocket` and `EventSource`, to the hosts the app has named |
| **With permission** | Camera, microphone, files, QR codes, the GPU, local AI models and sync between people |
| **Widgets** | `<softn-chart>`, `<softn-datagrid>` and the theme in `softn:ui.css` |

[The browser an app is given](docs/engineering/WEB_CONTAINER_BROWSER.md) says how each of these is made, and where it differs from a browser.

### What is in the file

```text
my-app.softn
├── index.html          # the page (or public/index.html)
├── app.ts              # .js, .mjs, .ts or .py
├── backend/index.php   # optional: a backend
├── backend/schema.sql  # optional: its database, or a ready *.db
├── xdb/*.xdb           # optional: records for softn:db
├── manifest.json       # optional: name, version, icon, "engine": 2
└── permission.json     # optional: what it asks for
```

SoftN also has a language of its own for pages, `.ui`, with 107 ready components. Those apps are "engine 1"; both kinds run side by side. See the [technical reference](#technical-reference) below.

To show an app on a page of yours, use `<softn-app>`. It needs `script-src 'self' 'wasm-unsafe-eval'` and `worker-src 'self' blob:` in your Content-Security-Policy. See the [web containers guide](https://softn.com/docs/web-containers/).

---

## Agents and automation

| You want to | Read |
| :--- | :--- |
| Let an AI agent use or play an app, after asking the person | [Agent bridge](docs/engineering/AGENT_BRIDGE.md) and its [test report](docs/engineering/AGENT_BRIDGE_REPORT.md) |
| Let an agent make a game or an app in the editors, over WebMCP | [Studio walkthrough](docs/engineering/STUDIO_AGENT.md) |
| Give an agent access to listings for a limited time | [Agent editing](docs/engineering/AGENT_EDITING.md) |
| Publish from the command line or a coding agent | [Agent publishing](docs/engineering/AGENT_PUBLISHING.md) |

```sh
npm run --silent publish:app -- --site https://softn.com --source ./dist/app.softn --thumbnail ./cover.png
```

---

## Runtime extensions

Optional packs let a SoftN app run programs from other platforms. They come from [`f2i-com/zipp-extensions`](https://github.com/f2i-com/zipp-extensions), are signed, and are pinned in [`extensions.lock.json`](extensions.lock.json).

| Pack | Runs |
| :--- | :--- |
| **`zipp-flash`** | Flash and ActionScript: `.swf`, `.zbc` ([Flash Arcade](examples/flash-arcade/) plays five games in one app) |
| **`zipp-dotnet`** | .NET and VB6: WinForms and console programs, `.exe`, `.dll` |
| **`zipp-office`** | VBA, Access and Excel files. Password-protected documents are refused |
| **`zipp-bi`** | Power BI projects (PBIP) with DAX and Power Query. `.pbix` and `.pbit` can be inspected only |
| **`zipp-android`** | Supported `.apk` files. `.dex` and `.jar` can be inspected |
| **`zipp-ios`** | `.ipa`, experimental. Runtime asks before it starts one |

The website has them by default and loads one when an app needs it (`npm run dev -- --core-only` leaves them out). The published release and the libraries contain none.

**Their licence is not SoftN's.** They are free for personal, educational and non-commercial use and for a 30-day trial. Commercial use and public hosting need a licence from [formlogic.com](https://formlogic.com). See [ZIPP extensions](docs/engineering/ZIPP_EXTENSIONS.md) for the terms, [the updater](docs/engineering/ZIPP_UPDATER.md) for a deployed site, and [the visual designers](docs/engineering/ZIPP_AUTHORING.md) for Flash Studio and .NET Visual Studio in Builder and Agent.

---

## Where it runs

| Destination | Best for | Guide |
| :--- | :--- | :--- |
| **Browser or Desktop** | Offline-first local execution in [SoftN Web](apps/softn-web) (PWA) or the [Tauri desktop loader](apps/softn-loader). | [Desktop guide](docs/engineering/DESKTOP_APPS.md) |
| **App Directory** | Publishing to softn.com with per-app `hosting` (`browser`, `server`, or `hybrid` in ZIPP `safe-sandbox`) and optional server storage. | [Directory API](apps/softn-api/README.md) |
| **Your Own Website** | Unbranded static deployment of a single `.softn` app (with optional `backendUrl`). | [Single-App Runtime](docs/engineering/SINGLE_APP_RUNTIME.md) |
| **Private PHP Hosting** | Serve client files from a private archive. PHP withholds backend source by default. | [Private PHP Guide](docs/engineering/SINGLE_APP_PRIVATE.md) |
| **Stream a private app** | Run a `.softn` in an isolated Chromium session per viewer, locally or behind an HTTPS proxy. | [SoftN Stream](apps/softn-stream/README.md) |
| **Multi-User Backend** | Running v1 `server/*.logic` or v2 PHP/JS/TS/Rust/Python backends strictly inside ZIPP `safe-sandbox` against WAL SQLite. | [Rust Host](apps/softn-host-rust/PRIVATE_BACKEND.md) · [PHP Host](apps/softn-host-php/SINGLE_APP_DEPLOYMENT.md) |
| **FormLogic Workspace** | Connected hosted tables, auth, embedded Agent/Builder, and `softn.backend.call` / `containerHttp` actions. | [FormLogic Guide](docs/engineering/FORMLOGIC_INTEGRATION.md) |

> Keep credentials out of client files. In server-hosted directory mode use `"withhold_backend": true`. On the [private PHP host](docs/engineering/SINGLE_APP_PRIVATE.md), configure `backendUrl` for a deployed v2 backend. Without that setting the host refuses a full-stack app unless you explicitly share its backend with `'allowBrowserBackend' => true`.

---

## Documentation

| Topic | Read next |
| :--- | :--- |
| **Full Guides** | [softn.com/docs](https://softn.com/docs/) — generated from [`docs/content/softn-docs.json`](docs/README.md) |
| **v2 Web Containers** | [Web Containers guide](https://softn.com/docs/web-containers/) · [The browser an app is given](docs/engineering/WEB_CONTAINER_BROWSER.md) · [What an app saves](docs/engineering/APP_DATA.md) · [Architecture RFC](docs/rfcs/softn-v2-container.md) · [Showcase](examples/container-showcase) |
| **Runtime Extensions** | [ZIPP Extensions architecture & licensing](docs/engineering/ZIPP_EXTENSIONS.md) · [Flash Arcade example](examples/flash-arcade) |
| **App-Builder APIs** | [Platform capabilities (`softn:sqlite`, `softn:bundle`, `softn:apps`)](docs/engineering/APP-BUILDER-PLATFORM.md) · [Full-stack CRUD](examples/fullstack-crud) |
| **Data & Loading** | [Builder data modeling](docs/engineering/BUILDER_DATA.md) · [Bundle loading](docs/engineering/BUNDLE_LOADING.md) · [Component loading](docs/engineering/COMPONENT_LOADING.md) · [Site and app loading](docs/engineering/SITE_LOADING.md) · [Reopening local apps](docs/engineering/LOCAL_APP_REOPEN.md) · [App tables and API](docs/engineering/APP_APIS.md) · [Apps that use each other](docs/engineering/APP_CONNECTIONS.md) · [Developer tools](docs/engineering/DEVELOPER_TOOLS.md) |
| **Hosting & FormLogic** | [Single-app](docs/engineering/SINGLE_APP_RUNTIME.md) · [Private PHP](docs/engineering/SINGLE_APP_PRIVATE.md) · [Rust host](apps/softn-host-rust/PRIVATE_BACKEND.md) · [FormLogic](docs/engineering/FORMLOGIC_INTEGRATION.md) |
| **Local Speech & XDB** | [Local speech](docs/engineering/LOCAL_SPEECH.md) · [XDB crate notes](docs/engineering/xdb/README.md) · [ZIPP languages](docs/engineering/ZIPP_LANGUAGES.md) |

---

## Technical reference

<details>
<summary><strong>Architecture, the .ui language, 107 components, ZIPP, XDB, demos and security</strong></summary>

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

- **Engine pinning:** The compiled ZIPP WASM modules live outside git and are installed into `packages/@softn/core/wasm-zipp/` from the release tagged in `apps/softn-host-rust/Cargo.toml` (`ZIPP v0.0.58`), verified against `SHA256SUMS` (`npm run fetch:zipp` / `npm run fetch:zipp -- --check`).
- **Tiers:** Lite JS (~835 KiB Brotli), full JS + Python (`javascript-python-base`, ~1.92 MB Brotli), JS-only variant for FormLogic (`wasm-zipp-web/`), and optional on-demand Torch package (`wasm-zipp-torch/`).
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
| **VM Sandboxing** | ZIPP (`v0.0.58`) WASM / Rust `safe-sandbox` VM — no `eval()`, no `new Function()`, no native OS PHP/Python/shell execution, no ambient host access. |
| **Backend Sandboxing** | Both local Worker backends (`LocalBackendTransport`) and multi-user server backends (`softn-api`, `softn-server`, `softn-host-php`) execute strictly inside ZIPP `safe-sandbox` against scoped SQLite. |
| **Bridge & DOM Isolation** | Controlled `window`/`navigator` bridges; v2 containers mount UI inside a closed `ShadowRoot`; optional extension runtimes run in separate Workers with explicit capability gates. |
| **Storage & Archive Safety** | Per-app storage prefixes and IndexedDB databases; ZIP extraction rejects traversal (`../`), absolute paths, null bytes, duplicate entries, and parser differentials. |
| **Host Acceleration (`accel`)** | Opt-in capability restricted to worker mode, closed arithmetic AST subset, and views over pinned typed-array globals only. |

</details>

---

## Development and testing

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
