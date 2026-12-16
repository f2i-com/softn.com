# Agent Bridge verification report

## Single-archive update

The working tree based on `dc55e733` now uses the **regular campaign** for both modes. The original offline-only Skybound result below is historical. See [the current setup guide](AGENT_BRIDGE.md#one-export-for-both-modes). All checks in this update used local players. No changes were made to the directory or existing public downloads.

| Verification on Windows, Node 24.19.0 and Chromium 153.0.8010.12 | Result |
| --- | --- |
| Container, Web, single-shell, single, bundle-format, game and Game Studio Vitest suites | 730 + 513 + 84 + 13 + 92 + 575 + 347 = 2,354 passed, 0 failed |
| Skybound and Deep Shift Node tests | 32 and 50 passed, 0 failed |
| `npm run test:agent` | 70 focused Vitest checks from the suites above plus 25 browser, SDK and benchmark checks including subtests, 0 failed |
| `npm run test:game-mobile` | 7 passed, 0 failed, emulated touch and graphics loss |
| `npm run lint`, `npm run typecheck`, `npm run docs:validate` | Passed |
| Container and game package builds, production builds of Web, single and Game Studio | Passed with existing large-chunk warnings |

**Skybound**. The 6,383,398-byte archive had SHA-256 `60a48c65ec87bf12fcd906714b0c7510978bbe782a184666e89616fceea87994`. The local directory player saved a normal game, opened the same URL with `?agent=1`, reported no tools before consent and six after approval, then executed native WebMCP calls against that digest. After the isolated session advanced, reset and stopped, **Continue** restored the normal checkpoint. No second archive was fetched when switching back.

The production Web player with graphics disabled started in 1,657 ms, advanced 54 and 100 ticks in 70 and 85 ms and reset in 727 ms in one run. The route visited Sinder, opened Mara's dialogue and picked up the first repair coil at tick 297 with zero GPU attempts. The test client now respects the ten-requests-per-second limit after a fast run returned `BUSY` on command eleven. The full two-island route and ending were exercised using the Node game session. Full campaign traversal in the browser and migration of saves from an older digest were not verified.

**Deep Shift**. The 1,255,828-byte archive had SHA-256 `34b1d163c7670a83466dab75ed0724f852d3f74dbbb2caa826dcff97e22e9b8c`. Native browser tools placed orders and advanced the simulation with graphics disabled. In Studio, the same export shipped 60 plates, held power for 15 shift seconds, completed evacuation after 8,274 manual ticks and reset. The normal rendered title and audio controls were also exercised. Chromium logged a playback cancellation when muting while a sound was starting.

**Isolation**. Browser checks used the real local TypeScript backend, SQLite, the HTML bindings and Chromium's native tool registry. Container integration tests also used real ZIPP and XDB with simulated Worker messaging. Coverage includes a human save under the same identity, duplicate commands, backend lifetime through embedded level changes, failed setup, stop, reset, refusal of database images and blocked external requests. No live ChatGPT or physical phone test was performed.

## Original implementation

Local runs on 16 December 2026 used the working tree based on `7633b0c66eaee3774ab9254d225f9e58e92fd313` on `dev`. This is a record of a checkout with local edits, including the pre-existing Skybound sources. No release, deployment, live app change or external agent connection was made. See the [author guide and launch instructions](AGENT_BRIDGE.md).

## Environment and baseline

Windows, Node 24.19.0, npm 11.17.0, SoftN 0.0.61, ZIPP 0.0.50, Vite 8.1.6, Vitest 4.1.12, Playwright 1.63.0 and Chromium 153.0.8010.12. The rendered comparison used WebGL 2 through Chromium's ANGLE SwiftShader driver. The headless comparison ran in a separate browser with graphics creation blocked. No rasteriser was added to SoftN.

The initial no-emit check reported 34 errors, including explicit TypeScript import extensions in Skybound. The root no-emit configuration now accepts those imports. The baseline included 556 game, 315 editor, 691 container and 505 Web tests passing. The first aggregate run overlapped edits to module imports, so its total is unsuitable as a clean baseline. The Studio knowledge snapshot was stale and was refreshed with `npm run generate:knowledge -w @softn/studio`.

## Results

The rows overlap. For example, the bridge unit tests also run in the repository suite.

| Command or check | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| `npm test`, complete rerun across scripts and workspaces | 14,106 | 0 | 55 |
| `npm run test:agent`, focused Vitest suites | 57 | 0 | 0 |
| `npm run test:agent`, browser, SDK and benchmark checks including subtests | 18 | 0 | 0 |
| Chromium built-site regressions, eight specs plus the new editable game check | 41 | 0 | 0 |
| `npm test --prefix examples/game-studio/skybound` | 29 | 0 | 0 |
| Skybound local export through the GPU-disabled player | 1 | 0 | 0 |
| `npm run docs:test` | 26 | 0 | 0 |

`npm run typecheck`, `npm run build`, the separate local topology build, `npm run docs:validate`, targeted ESLint and `git diff --check` succeeded. Build output included Vite chunk-size and browser externalisation warnings. Deliberately forcing a graphics failure logs WebGL startup errors in the browser tests. The 55 skips came from scripts (10), core (1), API (4), PHP host (38) and stream (2). No tests were disabled for this implementation.

An earlier aggregate run had 14,102 passes, 55 skips and one failure. One of eight competing PHP processes returned 503 on a Windows metadata replacement instead of 409. The isolated API rerun passed 301 with four skips, including that race, and the next complete run passed it too. Three further unit tests account for the rest of the change in totals. The PHP implementation was left alone. Treat the intermittent Windows file replacement as a remaining flake.

The complete suite and topology tests ran during integration. After the last small changes to run numbering, terminal-state admission and declarative preconditions, the production build, type check, focused bridge and browser suite, Skybound and lint checks ran again. The full repository count is from the complete rerun.

## What the checks demonstrate

**Showcase.** A local copy of the pinned Component Showcase 1.1.0 archive uses the original pages and controllers. The browser found zero tools before approval. With act granted it discovered four, opened UI Controls, pressed Primary, repeated the identical request and set progress to 75. The receipt and a separate read agreed. With the host receipt collapsed, Chromium's accessibility tree showed `Clicks: 1 (primary)`, `75%` and a slider value of 75. The test also captured screenshots. The fallback repeated this with WebMCP disabled. Ordinary mouse and keyboard input still worked after returning to normal play.

**Sinder.** From seed 42, the first observation had no eligible interaction. The real solver put the courier at Z ≈ −1.975 after 60 accepted forward ticks. Position remained unchanged during a wait. Interaction added one greeting and `meet_sinder`. A second attempt could not issue a second reward. The rail stopped the courier at Z = −3.90520052. All ten seeded resets and all 780 compared ticks agreed between rendered manual and headless manual. There was no divergent tick or field at the 0.0001 position tolerance. Separate checks cover jump, pickup, interrupted batches, blocked startup and debugger, disposal and restart during setup. The editor test exported and reimported a real bundle, replayed its history, stopped a transfer at tick 4, observed a new level at tick 0 with a higher run ID and reset home.

**Skybound.** The [public directory listing](https://softn.com/api/apps?q=Skybound) identified `skybound`, version 1, Skybound — The Shattered Isles. The editable workspace projects and actual game script supplied an offline edition. The test opened the intro, skipped it, requested Sinder's direction, moved 54 ticks right and 100 forward, reached [4.05, 2, 6.50], opened Mara's dialogue, continued and reset to the starting pose. It observed zero WebGL or WebGPU requests. Separate SDK tests exercised repair part rules and standalone Bellspire. This establishes the tested path for the local build only. Audio, server saves, the original published binary, full campaign traversal and visual fidelity remain unverified.

**Browser providers.** Playwright used the real Chromium registry and native tool invocation with experimental WebMCP and WebMCPTesting enabled. The Web and single-app hosts both ran with consent and teardown. The single-app test used a local directory configuration. The draft and older navigator providers used mock contract tests. An independent smoke check opened each of the four local examples with GPU disabled and saw zero tools before a grant, four tools for each app or six for each game after approval, and zero after Stop. The current browser surface differs from the [WebMCP draft](https://webmachinelearning.github.io/webmcp/). See [Chrome's API notes](https://developer.chrome.com/docs/ai/webmcp/updates). No live ChatGPT, Codex browser-agent or OAIY session was validated.

**Security.** Tests cover forged scopes and mounts, unknown versions, backend refusal, blocked network writes and temporary storage, sensitive field masking, unsafe metadata, duplicate and conflicting IDs, stale human edits, queue and ledger limits, admission after pause, revocation during execution, callback races, timeout and uncertain effects. An app switch during a pending command withdrew the old grant. The new instance rejected the old mount. With `VITE_SOFTN_AGENT=0` the counter started normally even with `agent=1`, no tools or panel appeared, and an existing storage sentinel remained intact. This is targeted regression evidence. Continue independent sandbox review for new host capabilities and untrusted applications.

## Performance

These are individual local measurements, including some runs during builds. They are useful for reproduction and comparison, not service guarantees. The SDK measurements exclude browser process launch, loading the SDK and the player, guest and consent overhead. Panel timings include automation and UI updates.

| Measurement | Result |
| --- | ---: |
| Chromium headless setup / first 60 ticks | 10.8 ms / 5.5 ms |
| Chromium rendered setup / first 60 ticks and drawing | 65.4 ms / 135.6 ms |
| Headless GPU context and animation frame attempts in the SDK test | 0 |
| Node headless setup / JavaScript heap delta after GC | 10.62 ms / 829,456 bytes |
| Node throughput over 6,000 ticks with cooperative yields and hashing | 2,072 ticks/s |
| Showcase consent to native tools / fallback ready | 880.3 ms / 846.4 ms |
| Sinder consent to native tools / 60 ticks via native invocation | 1,338.5 ms / 32.0 ms |
| Skybound isolated setup / read / reset | 1,448 ms / 51 ms / 811 ms |
| Skybound 54 / 100 ticks via host panel | 84 ms / 102 ms |
| Skybound interactions via host panel | 61–96 ms |

The heap figure excludes native allocations and other processes. Commands that yield to host timers can vary with system load. Do not infer a real-time rendering frame rate from manual simulation throughput.

| Build measurement | Before or ordinary | After or opted in | Delta |
| --- | ---: | ---: | ---: |
| Container worker, raw bytes against the initial local build | 515,372 | 518,619 | +3,247 |
| Game package JS files, uncompressed aggregate against initial build | 865,536 | 884,220 | +18,684 |
| Studio guest SDK in this build, raw bytes | 678,689 | 695,780 | +17,091 |
| Studio guest SDK in this build, gzip bytes | 181,920 | 187,087 | +5,167 |

The SDK comparison compiles the two paths in [game-runtime.mjs](../../scripts/build/game-runtime.mjs). The package aggregate is not a page download. The guest helper is a separate 6,536-byte chunk (2,289 gzip). Web emitted lazy JS chunks of 10,302, 9,334 and 3,162 bytes and 1,648 bytes of panel CSS. The demo archives were absent from site output. No new runtime dependency or background service was added.

## Reproduce

Follow [Run the examples](AGENT_BRIDGE.md#run-the-examples) and [Skybound](AGENT_BRIDGE.md#skybound). Run the repository suite separately from builds since a package build replaces its own dist tree. For the built-site checks, use a new output directory, PHP with the repository's required extensions and Playwright Chromium. The following PowerShell example targets the local test server.

```powershell
npm run typecheck
npm test
npm run build
node scripts/build/build-site.mjs --with-demos --no-precompress --out-dir .cache/agent-check/site-test
$env:SOFTN_TOPOLOGY_ROOT = (Resolve-Path .cache/agent-check/site-test).Path
$env:SOFTN_E2E_PORT = '5492'
npm run e2e -- web-container.spec.ts app-isolation.spec.ts browser-capabilities.spec.ts game-studio-player.spec.ts game-studio-levels.spec.ts game-studio-agent.spec.ts game-studio-navigation.spec.ts game-studio-transfer.spec.ts
```

The browser tests write local screenshots to `.cache/agent-check/showcase-native.png` and `.cache/agent-check/showcase-fallback.png`. The editable fixture includes [Sinder.replay.json](../../examples/game-studio/sinder/Sinder.replay.json). The following SHA-256 digests identify the test material. Rebuilding on another toolchain can change archive bytes.

| Material | SHA-256 |
| --- | --- |
| Original Showcase archive | `590dcb8cec16b1cd4983d914ef077556e24ac93040ee15ccf3a7aa9957e2adbe` |
| Instrumented Showcase | `e99db927005bcc2072cbb10abea0d871f90b7571a6bc50ab092461e9c28f2284` |
| Sinder export | `8c50031dab6562b4306a086d15db4480bb1262e2886b9d793f89e049db4275c3` |
| Driftwood project | `8bdca2663d4fa20fba5ad244c3dfc2daa6985b574dbb902a75dc42c06a1eabe5` |
| Bellspire project | `dd45a2df81cdb88e84b5fe7efe441e3fce71ce36e00933051a31156f98575310` |
| Skybound local test export | `254b4bd8e3c1c7a01df6c9b463c4aef89ea9ba840f0dea3add4c3b633220df5a` |

## Follow-up verification for publishing and mobile Game Studio

The results above record the first implementation. The [publishing guide](AGENT_PUBLISHING.md) covers the separate directory grant, Studio review, CLI, thumbnails and Git added afterwards. All writes used local temporary directories. The follow-up kept the existing live directory and published bundles untouched.

| Check | Result |
| --- | --- |
| Repository-wide `npm test` | 14,147 passed, 1 failed, 55 skipped |
| Rebuilt web and site suites | 513 and 271 passed, 0 failed |
| Directory API, including actual authenticated Git pushes | 305 passed, 0 failed, 4 platform skips |
| Studio, Builder, shared editors | 1,356, 2,128 and 113 passed |
| Game SDK and editor | 573 and 329 passed |
| `npm run test:agent` | 57 focused unit checks and 18 browser and SDK checks passed |
| `npm run test:publish` | 7 passed, including a real browser submission and PHP receipts |
| `npm run test:game-mobile` | 4 passed including the parent test |
| Built Chromium regressions | All 24 scenarios passed across runs. Final focused rerun passed 9 of 9. |

Counts overlap. The complete test run compared a newly edited bundle warning with an older copy in compiled core. Rebuilding the shared packages resolved that mismatch. The web parity test now covers missing and valid thumbnails. The complete command was not repeated after the focused reruns. The production site build including 35 demos, root TypeScript check, focused ESLint and documentation checks passed.

One browser test expected a single game for the search term `xdb`. The current catalog includes Skybound and Amber Run. The test now verifies both matches and narrows to Amber Run before Enter. During a second run Chromium reported `net::ERR_NO_BUFFER_SPACE` loading a Three.js chunk. The affected workspace and publishing tests passed on an isolated rerun. The final build also passed the player, workspace and owner-key tests.

**Publishing.** Chromium 153 used the native experimental WebMCP registry against local PHP. Repeated proposals caused a single approved upload, and neither the tool receipt nor page text exposed the key. Navigation and Back removed the tools. A selected bundle could not be replaced. The regular update form resized a 1600 × 1000 PNG to 1280 × 800, uploaded it alongside version 2 and replaced the picture separately without a version increment. The fallback branch masked the WebMCP provider. Studio's assistant tests used a scripted provider. The directory submission chunk was 14.26 kB of JavaScript and 0.57 kB of CSS, 5.61 and 0.32 kB gzip, loaded on demand.

**Touchscreen editor.** Chromium used 412 × 915 and 915 × 412 CSS pixels at a device scale factor of 2.625. A real SwiftShader WebGL 2 context was lost and replaced. Explicitly denying context creation exercised the map, Inspector edit and retry path. The assembled site also displayed the map with 3D APIs disabled. This checks recovery under emulation. It cannot identify a particular Pixel 10a driver failure or verify that phone.

**Headless regression.** All 780 ticks and ten seeded resets agreed. In this run Chromium headless startup took 11.8 ms, the first 60 ticks took 5.1 ms and the WebMCP operation took 28.9 ms. Node measured 2,102 ticks/s over 6,000 ticks and a 829,552-byte JavaScript heap increase after collection. The Sinder export for this follow-up had SHA-256 `8c30f4ef42b3c893f79d50e3adb48164289c85da892a90e1b5e90e0bf2bd9f41`.

## Remaining validation

Prioritise a supervised ChatGPT run on an authorised reachable test origin, a complete Skybound campaign replay with isolated saves, and browser matrix checks as the draft and shipping WebMCP implementations converge. Firefox, WebKit, native GPU hardware and the desktop shells were outside this Chromium run. Script determinism and GPU-dependent gameplay still require per-project review.
