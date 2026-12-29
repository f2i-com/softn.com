# Technical reference

How SoftN's parts fit together, for people who work on it or build on it. The [README](../../README.md) says what SoftN is, and the [guides](https://softn.com/docs/) how to use it.

## Two kinds of app

| | Web app ("engine 2") | `.ui` app ("engine 1") |
| :--- | :--- | :--- |
| Written in | HTML, CSS, JavaScript, TypeScript or Python | SoftN's page language `.ui` with `.logic` scripts |
| Backend | PHP, JavaScript, TypeScript, Rust or Python, optional | `server/*.logic`, on a host |
| Run by | [`@softn/container`](../../packages/@softn/container) | [`@softn/core`](../../packages/@softn/core) and [`@softn/components`](../../packages/@softn/components) |

Both come in a `.softn` file, run on ZIPP and work side by side. New apps are usually web apps.

### How a web app runs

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

### How a `.ui` app runs

```text
.softn/.ui Source -> Lexer -> Parser -> Renderer -> React (built-in + custom components)
.logic Source     -> Lexer -> Parser -> Compiler -> zipp VM (Register-based Rust/WASM VM)
```

Before a script function is called, the page's state goes to the engine, and afterwards it comes back.

## The `.ui` language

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

It has two-way `:bind={value}`, event modifiers (`.prevent`, `.stop`, `.self`, `.enter`, `.escape`, `.ctrl` and others), `class:active={expr}`, `style:--accent={expr}`, `#if / #else if / #else / #end`, `#each (item in items) ... #empty ... #end`, arrow functions, spread and `Intl` formatters. The [language guide](https://softn.com/docs/ui-language/) has all of it.

### Components

| Category | Components |
| :--- | :--- |
| Layout | `App`, `Box`, `Stack`, `Grid`, `Card`, `Container`, `Center`, `Layout`, `Header`, `Content`, `Section`, `Sidebar`, `Split`, `Spacer`, `Divider` |
| Form | `Button`, `ButtonGroup`, `CopyButton`, `Input`, `NumberInput`, `TextArea`, `Select`, `SegmentedControl`, `Checkbox`, `Radio`, `Switch`, `Rating`, `Form`, `Field`, `Slider`, `DatePicker`, `ColorPicker`, `FileChooser` |
| Display | `Text`, `Heading`, `Badge`, `Tag`, `TagGroup`, `Avatar`, `AvatarGroup`, `Progress`, `Spinner`, `Skeleton`, `Image`, `Icon`, `Stat`, `Kbd`, `DescriptionList` |
| Feedback | `Alert`, `Modal`, `Confirm`, `Toast`, `Drawer`, `Popover`, `EmptyState` |
| Data | `List`, `ListItem`, `Table`, `DataGrid`, `TreeView`, `Pagination`, `Timeline` |
| Navigation | `Tabs`, `Breadcrumb`, `Menu`, `NavItem`, `Steps` |
| Utility | `Accordion`, `Collapse`, `Tooltip`, `Loop`, `PixelGrid`, `PixelCanvas`, `QRCode`, `QRReader`, `Camera`, `Microphone`, `AudioStream`, `DPad`, `Controls`, `WasmApp` |
| Charts | `LineChart`, `BarChart`, `PieChart`, `AreaChart`, `RadarChart`, `GaugeChart` |
| Animation | `AnimatedBox`, `AnimatedNumber`, `Marquee`, `Typewriter`, `Draggable`, `SortableList`, `PanView`, `Sprite`, `TileMap` |
| Editors | `CodeEditor`, `MarkdownEditor`, `RichTextEditor` |
| 3D | `Scene3D` (Three.js with GLTF, OBJ, FBX, STL, instancing, pointerLock, post-processing, Blender film camera), `SceneAnchor` |
| Smart | `SmartGrid`, `SmartView`, `SmartForm`, `SmartCards`, `SmartList`, `SmartTimeline`, `SmartStats` |

## The engines

- **Where they come from.** ZIPP's compiled modules are not in git. `npm run fetch:zipp` installs them in `packages/@softn/core/wasm-zipp/` from the release named in `apps/softn-host-rust/Cargo.toml` and checks them against its `SHA256SUMS`. `npm run fetch:zipp -- --check` only checks.
- **What is downloaded.** A web app gets the engine its languages need. Compressed, the one for JavaScript is about 835 KiB, TypeScript 1.4 MB, PHP 1.7 MB, Rust 1.8 MB, and the database 1.2 MB. A `.ui` app gets one engine for JavaScript and Python, 1.9 MB, and the Torch add-on only when it asks for it.
- **XDB** is the database. A web app's SQLite is XDB compiled to WebAssembly, and its file is kept in IndexedDB. `softn:db` (`create`, `query`, `update`, `delete`, `startSync`) is for collections that sync. Native hosts use the [`softn-xdb`](xdb/README.md) crate.
- **Host acceleration.** A `.ui` app may ask for `accel`, which runs loops of plain arithmetic over its own typed arrays outside the engine. It is meant for emulators and the like.

## Security

| Layer | What it does |
| :--- | :--- |
| **The engine** | Apps run on ZIPP in a Worker, never as the page's own JavaScript. No PHP, Python or shell of the computer is ever started. |
| **Backends** | The same on a device and on a server: inside ZIPP's `safe-sandbox`, with the app's own SQLite and nothing else. |
| **The page** | A web app is drawn in a closed shadow root, from cleaned HTML and styles that apply only there. |
| **Permissions** | What reaches outside the app is named in `permission.json` and asked for. |
| **Storage** | Each app has its own names in `localStorage` and IndexedDB. See [what an app saves](APP_DATA.md). |
| **The file** | Paths that lead outside the archive, absolute paths, null bytes and double entries are refused, and so is a file that two zip readers would read differently. |
| **Optional packs** | Signed, pinned in `extensions.lock.json`, and run in Workers of their own. |

## A site of your own

```bash
npm run build:site                    # the website: pages, editors, docs and API, in dist/
npm run build:site -- --with-demos    # and the demo apps
npm run preview:site                  # build it and look at it on http://localhost:1420
npm run dev -- --core-only            # leave the optional packs out; also for build:site
```

Every answer must carry `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`. The build writes an `.htaccess` and an `nginx.conf.example` that do. `dist/DEPLOY.md` has the rest.

A page that shows an app with `<softn-app>` needs `script-src 'self' 'wasm-unsafe-eval'` and `worker-src 'self' blob:` in its Content-Security-Policy.

**Where a listed app's backend runs.** The directory has a `hosting` setting for each app: `browser` (on each person's device), `server` (on the site, one database for everybody) or `hybrid` (either). See the [directory API](../../apps/softn-api/README.md).

**Keeping a backend private.** In a client's copy of a server-hosted app, `"withhold_backend": true` leaves the backend out. The [private PHP host](SINGLE_APP_PRIVATE.md) refuses a web app with a backend until you give it a `backendUrl`, or allow the source to be shared with `'allowBrowserBackend' => true`.

## Demo apps

The demos in `apps/softn-web/public/demos/index.json` come from [softn-Examples](https://github.com/f2i-com/softn-Examples), each pinned by its address, size and SHA-256. `npm run fetch:demos` downloads them.

## Design notes

| Topic | Notes |
| :--- | :--- |
| **Web apps** | [The browser an app is given](WEB_CONTAINER_BROWSER.md) · [what an app saves](APP_DATA.md) · [app tables and API](APP_APIS.md) · [apps that use each other](APP_CONNECTIONS.md) · [apps that build apps](APP-BUILDER-PLATFORM.md) · [the first proposal](../rfcs/softn-v2-container.md) |
| **Editors** | [Developer tools](DEVELOPER_TOOLS.md) · [data in Builder](BUILDER_DATA.md) · [an agent in the editors](STUDIO_AGENT.md) · [Flash Studio and .NET Visual Studio](ZIPP_AUTHORING.md) |
| **3D** | [Loading](SCENE3D_LOADING.md) · [appearance](SCENE3D_APPEARANCE.md) · [material quality](SCENE3D_MATERIAL_QUALITY.md) |
| **Agents** | [Bridge](AGENT_BRIDGE.md) and its [test report](AGENT_BRIDGE_REPORT.md) · [editing](AGENT_EDITING.md) · [publishing](AGENT_PUBLISHING.md) |
| **Speed** | [The site](SITE_LOADING.md) · [bundles](BUNDLE_LOADING.md) · [components](COMPONENT_LOADING.md) · [opening an app again](LOCAL_APP_REOPEN.md) · [measuring](PERFORMANCE_MEASUREMENT.md) · [memory](zipp-memory-lifecycle.md) |
| **Languages and AI** | [What ZIPP runs](ZIPP_LANGUAGES.md) · [models on the device](LOCAL_MODELS.md) · [speech](LOCAL_SPEECH.md) |
| **Hosting** | [Single app](SINGLE_APP_RUNTIME.md) · [private app](SINGLE_APP_PRIVATE.md) · [Rust host](../../apps/softn-host-rust/PRIVATE_BACKEND.md) · [FormLogic](FORMLOGIC_INTEGRATION.md) · [desktop](DESKTOP_APPS.md) |
| **Optional packs** | [What they run, and their licence](ZIPP_EXTENSIONS.md) · [the updater](ZIPP_UPDATER.md) |
