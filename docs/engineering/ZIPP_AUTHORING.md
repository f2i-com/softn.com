# Flash Studio and .NET Visual Studio in SoftN

## Create and run an app

1. Choose **Builder → New → Visual designers**, or choose a designer on the **Agent** dashboard. Only installed editors appear.
2. Select ActionScript 3 or 2 for Flash Studio, or C# or VB.NET for .NET Visual Studio. Edit the timeline or WinForms design. Changes save to **Designer drafts** in this browser on this site. Export a file for a portable backup.
3. Choose **Run**, then **Open in universal player**. This opens a one-use local transfer in another tab. If browser storage is unavailable, export and open the file directly.
4. Choose **Send to Agent** in Builder to open an editable copy. From an open project in Agent use **Open Flash Studio** or **Open .NET Visual Studio**, then **Apply changes**. The source, manifest and executable change in a single undo step. A failed compile leaves the last working app in place.
5. **Export .softn** includes source by default. Clear **Include source in export** for a playable copy without the designer document. This choice applies to the download. The transfer to Agent stays editable. A binary alone cannot restore the original source.

| Designer | Editable file | Compiled output | Player |
| --- | --- | --- | --- |
| Flash Studio | `app/source/movie.zfla` | SWF | `zipp-flash` |
| .NET Visual Studio | `app/source/project.mqvb` | Managed PE executable | `zipp-dotnet` |

.NET Visual Studio currently packages one managed executable. Projects that require a ZIP of resources or multiple assemblies must use MQVB's standalone export. Runtime APIs are limited to those implemented by the corresponding pack. Neither the compiler nor the ZIPP runtime is copied into the app.

## Agent tools

Start with a new Web Container brief or import an editable bundle. An example request is “Make a VB.NET WinForms counter in .NET Visual Studio. Rename the button to Increase total and prepare it for the universal player.”

- `create_designer_project` takes `editor` (`flash` or `mqvb`), `language` (`as3`, `as2`, `csharp`, `vb`) and a name. Only empty or unchanged starter projects are eligible. Read each public starter file first.
- `inspect_designer_project` returns the source, language and next offset for longer projects. Reinspect after changes.
- `edit_designer_project` takes `changes` with existing JSON Pointer paths and JSON-encoded `valueJson` strings. For example, set a Flash script at `/scenes/0/layers/0/keyframes/0/script`. Replace a controls array to add a control. The tool compiles before committing.
- `build_designer_project` recompiles the inspected source. Both build paths use the same local compiler as the visible editor. Compiler errors go to Agent. Changed, closed or cancelled workspaces reject stale results.
- `finish` with `preparePlayer: true` offers the user a single-use link. The link stays out of saved chat and model input.

## Build profiles

The combined site runs `scripts/build/editor-assets.mjs` on development startup and during `npm run build:site`. Its input repositories sit beside `softn.com`. Build their prerequisites before starting the site.

- `../zipp-flash` needs the IDE dependencies and the Flash and decompiler WASM builds under `web/pkg` and `web/pkg-decompiler`.
- `../mqvb.com` needs the app dependencies, generated runtime profile and vendored .NET runtime and Roslyn compiler under `public/vendor`.
- Leave `SOFTN_EDITOR_PACKS` unset for automatic discovery. Set it to `flash,mqvb`, `flash` or `mqvb` to require specific editors. The build identifies missing prerequisites. Use `none` for playback only. Restart the dev server after changing an editor.
- `npm run dev -- --core-only` and `npm run build:site -- --core-only` omit both designers and proprietary runtimes. Library builds do not depend on the sibling repositories.
- For a site archive containing the editors and signed runtime packs, explicitly pass `--with-editors --with-extensions` to `scripts/release/package-site.mjs`. Review distribution terms for all included assets. Keep the whole `/editors/` directory on the same origin and serve WASM as `application/wasm`.

## Shared editor SDK

The host imports `@softn/editor-shared/authoring` and the React surface from `@softn/editor-shared/AuthoringWorkspace`. The catalogue at `/editors/catalogue.json` lists installed IDs. Only fixed, trusted same-origin frame URLs are supported. A bundle cannot supply an editor URL. These frames are trusted site code and share the site's origin. They are unsuitable for third-party plugins.

An embedded editor loads `connectEditor(id, adapter)` from `/editors/sdk.js`. The adapter implements four methods.

| Method | Contract |
| --- | --- |
| `open(source, { name, language })` | Load and validate JSON, or create a project for null source. Disable standalone autosaves. |
| `snapshot()` | Return `{ source, name, language }` with the current JSON document. |
| `subscribe(onChange)` | Notify on edits and return an unsubscribe function. |
| `build()` | Compile the current document and return `{ bytes: Uint8Array, fileName }`. Throw a diagnostic on failure. |

The `softn-editor/1` handshake checks the sender window, origin, editor and protocol before transferring a MessagePort. Subsequent requests carry a session ID, request ID and revision. An edit invalidates a pending build. The host enforces an 8 MiB source limit and a 64 MiB compiler response limit, followed by the normal archive limits. `exportExtensionSoftnBundle` checks the executable signature and builds the manifest. Reopening a bundle in Builder retains extra files and metadata outside the editor frame.

## Adapter fixes and release boundary

SoftN pins signed registry sequence 23 with [.NET 0.0.4](https://github.com/f2i-com/zipp-extensions/releases/tag/dotnet-v0.0.4), [Flash 0.0.6](https://github.com/f2i-com/zipp-extensions/releases/tag/flash-v0.0.6), [Android 0.0.5](https://github.com/f2i-com/zipp-extensions/releases/tag/android-v0.0.5) and experimental iOS 0.0.3. See [installation and profiles](ZIPP_EXTENSIONS.md).

- Android and Flash embed ZIPP v0.0.49. The offline authoring smoke test compares each loaded module’s version with its signed manifest.
- Android now forwards text and composition, checkpoints and restores app-scoped state when persistence is enabled, schedules active-thread ticks and reports raw DEX/JAR as inspection only.
- Flash distinguishes ZBC2 movie containers from ZBC1 VM code, accounts for skipped worker frames and scopes pre-load snapshots to the selected movie. Transient sessions stay in memory.
- .NET surfaces individual blocked native calls and unsupported API details from the WASM audit. MQVB invalidates stale builds and refuses incomplete standalone archives.
- iOS remains experimental for authorised, unencrypted ARM64 applications. The player still asks for confirmation.
- The catalogue derives its licence header from `LICENSE-RUNTIMES.txt`. Existing signed records are immutable. Publish new signed runtime versions through `zipp-extensions`, then refresh and verify SoftN's lock. Do not overwrite adapter bytes in staged signed packs.

## Verify locally

Run from the SoftN root. Set `SOFTN_E2E_URL` to the combined site, `SOFTN_E2E_EDITORS=1` and `SOFTN_E2E_EXTENSIONS=1` for browser checks.

```sh
npm run sync:extensions:check
node --test scripts/build/editor-assets.test.mjs
npm test -w @softn/editor-shared
npm test -w @softn/studio -- agentDesigner designerUI
node scripts/checks/zipp-authoring-smoke.mjs
npx playwright test --config e2e/playwright.config.ts --project=chromium --workers=1 visual-designers runtime-extensions
node scripts/checks/zipp-adapters-browser.mjs
```

The visual tests use real editors, compilers and player packs. Only the model responses are scripted. The separate adapter check verifies the deployed versions against SoftN's pins. Pass `--working-tree` to test pending adapter changes from sibling repositories in an isolated browser session.
