# Deep Shift · Implementation and verification

**Echo Basin is playable from the first cut through the lift, free play and a second seam.** The tested build is local to the SoftN checkout. [Launch and controls](README.md) · [Game Studio](http://localhost:1425/game/) · [SoftN Web](http://localhost:1420/)

| Deliverable | Path relative to the repository root |
| --- | --- |
| Editable Game Studio project | `examples/game-studio/deep-shift/DeepShift.game.json` |
| Tested export | `examples/game-studio/deep-shift/dist/DeepShift.softn` |
| Source, original art and sound generators, tests, package and captures | `examples/game-studio/deep-shift/dist/DeepShift-Complete.zip` |
| Build and play guide | `examples/game-studio/deep-shift/README.md` |
| This report | `examples/game-studio/deep-shift/REPORT.md` |

The original local export was 1,246,814 bytes. Its SHA-256 was `46505aa14096337fa13bd36405dca2997afe6c304b9db936fed4061df98255af`. Rebuilding can change ZIP timestamps. The Studio round trip compared the unpacked content.

## Phone and tablet update

The same project and `.softn` now adapt to a phone or tablet. The fixed simulation, upgrade costs, seed generator and XDB schema are unchanged. Compact graphics activate at widths up to 1024 CSS pixels or heights below 600. Full detail is available in Settings for the session. The key light keeps its initial shadow budget to avoid invalidating live WebGPU bindings while resizing.

- **Controls.** Portrait uses a bottom sheet. In landscape, the inspector occupies the right side with a separate working area on the left. Fleet has one set of controls for the selected truck, a hire button and direct access to routes. Short and Quiet are compared side by side. Confirm and Cancel share a row. The camera frames the uncovered part of the mine. Touch buttons have a 44 CSS pixel minimum. Safe-area spacing accounts for display cutouts.
- **Gestures.** Tap adjacent tiles to extend a dig. Retrace to rewind. Touch jitter is filtered. Sliding into a sheet cannot keep digging behind it. Two fingers clear the stroke and allow zoom and pan around the moving midpoint. A completed preview survives a resize. The input tests cover raised rock faces at all four angles.
- **Rendering.** Measured opening terrain fell from 132,640 to 28,932 triangles and 27 to seven visible batches. Compact mode uses simplified bevels, planar markers, fewer particles, no screen-space ambient occlusion and fewer inactive meshes. Mobile startup also omits the shadow map. The lit yard, loaded trays, shelf response and lift animation remain active. Both detail paths retain identical picking heights.
- **Touch win.** Chromium mobile emulation at 360 × 800 and DPR 3 completed a muted H01 shift in **07:16** with 124 t moved, 8.4 plates/min, 18 seconds of queue time, no crossings, all three badges and free play. The test used touch input throughout. The route took 22 in-game taps and **zero panel swipes**, down from four swipes on the original release.
- **Layout checks.** All eight viewports passed the preview rotation and button hit tests. Sizes were 320 × 568, 568 × 320, 667 × 375, 844 × 390, 390 × 844, 768 × 1024, 1024 × 768 and 360 × 800. Checked the separate 800 × 360 pinch and resize flow and a live switch to Full graphics and back.
- **Android.** A dedicated Android 16 API 36 emulator ran SoftN Web in System WebView 133.0.6943.137, 412 × 839 CSS pixels, DPR 2.625. Native Android taps opened the actual package, previewed and confirmed a cut, selected 4×, dispatched H01, reached 1/40 stock and opened Fleet. The test-only WebView wrapper and profiling copies are excluded from the playable game.

[Portrait](dist/portrait.png) · [Landscape fleet](dist/landscape.png) · [Route comparison](dist/landscape-map.png) · [Android first plate](dist/android-first-plate.png) · [Mobile result](dist/mobile-victory.png)

### Android frame measurements

Both 60-second WebGL 2 samples used the full-map fixture below at render scale 1 in a host-accelerated emulator on the same PC. The SDK quality field denotes renderer scale and quality. The game’s Mobile setting separately simplifies its geometry and effects.

| Game detail | Frames | Median / p95 interval | Median update | Median / p95 submit | Mean fps |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mobile, first measurement | 3,590 | 16.7 / 16.8 ms | 1.1 ms | 2.7 / 4.8 ms | 59.8 |
| Full | 3,592 | 16.7 / 16.7 ms | 1.3 ms | 3.4 / 5.4 ms | 59.9 |
| Mobile, delivery source | 3,593 | 16.7 / 16.7 ms | 1.1 ms | 2.8 / 5.1 ms | 59.9 |

The main improvement is reduced work per frame. Both modes ran close to the emulator refresh rate. These results do not predict sustained phone performance, battery use or thermal throttling.

## What happened in the exported game

During the initial release I opened the package in SoftN Web and played via a browser controller, choosing the inputs from the live screens. I dragged the starter cut, assigned H01 to Auto, planned the quiet bypass, kept eight plates in reserve, parked H01 and used Ship now. That build showed **52 delivered, 8 held and +20 kW** with a prompt to send the stock. The lift came online at **08:09**. The result card awarded Silent Shift, Fast Lift and Lean Crew together. Replay seed and a second restart both reset the yard. This was an interactive, tool-assisted playthrough. No game state was injected.

A separate automated browser run started muted, hired H02, built a generator, sent two trucks over the short route and waited for the 50% crusher alert. The quiet diversion let the shelf recover. After victory, the test continued in free play, opened New seam, saved, resumed the generated map and exited. The automated run passed again on the mobile update. Both runs used normal gameplay controls and 4× speed. Times below are the shift clock.

| Run | Lift online | Ore moved | Plates/min | Fleet wait | Peak | Crossings |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Interactive, H01, original release | 08:09 | 124 t | 7.6 | 00:18 | 0% | 0 |
| Automated, two trucks, final export | 09:20 | 184 t | 8.6 | 03:50 | 73% | 8 |
| Interactive, H01, earlier build, zero reserve and crusher off | 08:10 | 132 t | 7.8 | 00:18 | 0% | 0 |

[First cut](dist/first-cut.png) · [Loaded convoy](dist/convoy.png) · [Resonance](dist/resonance.png) · [Bypass](dist/bypass.png) · [Power countdown](dist/countdown.png) · [Two-truck result](dist/results.png) · [Quiet result](dist/quiet-result.png) · [Seed card](dist/seed-card.png)

![A loaded hauler crosses the glowing shelf and the route planner offers a bypass](dist/resonance.png)

## Milestones completed

**A · Native project and container.** Inspected the current checkout’s schema, SDK, fixtures, editor and exporter. A native scene uses 100 named nodes with stable IDs, six lights, 37 distinct original glTF assets and 14 embedded WAVs. Prefixes group related objects in Studio’s flat tree. Four preview terrain sections and markers make the scene readable before Play. The game replaces those previews with instanced terrain using the same scenario. The bundled `start` and `update` hooks use the host Three.js bridge and projected ground and slab picking. The 72,244-character hook bundle is built from readable modules. No shared engine changes, external art loads or standalone launcher are needed.

**B · Economy.** Echo Basin has the specified 32 × 24 sealed grid, permanent roads, two solid iron seams, ordered connected dig strokes, cancellation and a three-second cutter. Dispatch reserves up to four ore. The 24-ore hopper, six-second crusher, four-plate output, powered belt, 40-plate stockroom and capped lift apply backpressure with no lost material. Surplus shipping, a configurable 0–20 reserve and Ship now support different strategies. Orders apply by tick and sequence with validation on execution. The simulation advances at 10 Hz, retains excess time beyond eight steps per frame, interpolates motion and pauses on lost focus.

**C · Dispatch and living cave.** Three haulers support Auto, A, B and Park. The planner uses cached cardinal paths, estimated round-trip cost, FIFO staging and material reservations. Fleet shows payload, ETA, last cycle, wait cause, time use and throughput. Movement, service, queue and idle counters reflect the operational vocabulary of [pit.management](https://github.com/f2i-com/pit.management). The game runs independently of the live FMS. A single priority grid powers machines and vehicles. Generators require a safe road cell and refund six plates. Parked optional haulers can be scrapped. The original plant is locked. Generators are the only removable building and contain no material buffer, so a separate return-to-stock action has no applicable object in this release.

The shelf reacts once per loaded entry with a wave and a warning. Disturbance cools one point every two seconds. At 60 the crusher drops to half speed until the shelf reaches 30. Both suggested routes and freehand cuts work. A per-seam quiet return waits for a safe route before switching. The power goal uses requested demand. It requires 150 consecutive qualifying ticks and resets on a deficit. Auto standby is available after the last shipment.

**D · Complete shift.** The interactive title, help, contextual hints, focusable alerts, side inspector, phone sheet, pause planning, touch controls and four camera rotations are in place. Vehicles articulate their wheels, loaded trays and tipping motions. Machinery, lamps, the crusher jaw, moving plates, salt and dust, the power countdown and the rising lift reflect simulation state. The original sound bank includes motors, excavation, reversing and cave cues. Players can mute, lower detail, reduce motion and skip hints. Results include time, tonnage, throughput, wait, shelf condition, three badges and next-run advice. Replay, free play and a new seed are available.

**E · Replay and performance.** Seeded challenges preserve the yard and A, vary B and the shelf, and separate cosmetic geology from the rules. The generator checks build space, resources and two playable routes before accepting a map, then falls back to Echo Basin after 16 failed attempts. The local snapshot stores the seed, generated map, version, orders, work in progress, traffic, settings and stats. Graphics settings affect presentation only. There is no account, cloud service, multiplayer, paid content or cross-shift advantage.

## Simulation evidence and tuning

The repeatable no-grant run produced its first plate at 20.2 s and first automatic shipment at 71.1 s. With a quiet cut, the normal eight-plate holdback and H01 parked after shipment 60, it won at 543.6 s. Another test verified exactly 156 ore pays for 60 shipments, H02, one generator and eight stock plates.

Each pair below used identical commands except the B cut. All values are simulation seconds, except peak and crossing count. Queue time sums truck-seconds and can exceed elapsed time. The multiple-truck strategies buy a generator. All three pairs request standby.

| Fleet | B route | First shipment | Finish | Peak | Crossings | Crusher slowed | Fleet queue |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| H01 | Short | 71.1 | 484.7 | 85% | 14 | 92.4 | 18.0 |
| H01 | Quiet | 71.1 | 533.4 | 0% | 0 | 0 | 18.0 |
| Two | Short | 131.1 | 720.4 | 100% | 25 | 458.6 | 734.3 |
| Two | Quiet | 131.1 | 500.0 | 0% | 0 | 0 | 165.3 |
| Three | Short | 179.1 | 828.4 | 100% | 30 | 578.6 | 1553.2 |
| Three | Quiet | 179.1 | 548.0 | 0% | 0 | 0 | 529.4 |

The initial +35 made the shortcut lose on finish time and shelf condition even for a lone truck. I set the cost to **+15 per loaded crossing**. A lone hauler now saves 48.7 seconds by risking resonance. For two trucks, going quiet saves 220.4 seconds. The six-second crusher cycle, three-second cut, disturbance thresholds and badge criteria remain unchanged. These are repeat runs with known strategies. No external first-time player study was run.

## Test outcomes

| Check | Evidence |
| --- | --- |
| Game tests | **48 passed**. Conservation, exact reservations on a five-ore tail, invalid commands, cut cancellation, route invalidation, FIFO, prioritised loads, stalled machinery, safe refunds, warehouse saturation and recovery, parking and reactivation. |
| Replays and boundaries | Matched snapshots at 30 and 60 fps for 1×, 2× and 4×. Entered resonance at 60 and cleared at 30. Compared the next 600 ticks after restoring within unloading, half-speed work and tick 149 of the power hold. A deficit on tick 150 prevented victory. |
| Long runs | 40 shifts, 640,000 ticks and 2,160 snapshot checks. All 100 generated seeds supported both routes, yielding 200 simulated wins, 15 B locations and 99 distinct shelf outlines. Forced the 16-attempt fallback. |
| Studio round trip | Opened JSON, exported through the editor, reopened the download in a clean editor context, exported again and ran Play from both. All 46 entries matched after parsing the scene JSON. Model payloads, hook, SDK, backend and sound content were retained. |
| Picking and touch | Selected (8,13) after pan, wheel zoom and each quarter turn in Studio and Web. A real pointer drag planned two cuts while paused, then produced a plate. A two-contact Chromium touch sequence cancelled a dig preview with no accidental cut. Inspected 360 × 800, 800 × 360 and 1440 × 900. |
| Sound and visual alerts | All three machine and ambient loops started on both hosts. Web played all three opening cues. In Studio the first tap can be cut short by the title-to-shift audio reset. The browser recorded an AbortError when that cue was paused. Subsequent cues played. Mute stopped all loops and a subsequent Fleet click started no audio. Checked visible slowdown, recovery and victory in a muted playthrough. |
| Workspace | `@softn/game` passed 556 tests across 64 files. `@softn/game-editor` passed 315 across 48 files. Editor build passed with a chunk-size advisory. The isolated site build with demos passed. |
| Studio integration | 87 passed, 12 skipped, 1 failed. The same example-navigation failure recurred in a focused rerun. Details below. |

### Local XDB save verification

The private slot uses GET and PUT `/api/shift`. End-of-tick writes are frozen and serialized, versioned, validated and revision checked. The previous good revision remains recoverable. Tests exercised bad schemas, bad lengths, newer formats, stale requests, interrupted transactions, damaged records and a lost acknowledgement. A failed read cannot silently replace an existing slot.

| Host reopened in the same browser profile | Manual Save & Exit | Autosave with no manual exit |
| --- | --- | --- |
| Studio Play, same draft | 00:22 restored with 1/40 stock and Iron A at 80. Production advanced to 2/40 at 00:28. | 00:30 restored with 2/40 stock |
| SoftN Web, same package | 00:22 restored with 1/40 stock and Iron A at 80. Production advanced to 2/40 at 00:28. | 00:30 restored with 2/40 stock |

Both retained mute and respected cancelling the replacement prompt. A Web seed run also returned through Resume. Reimporting a project starts a fresh Studio database. Clearing browser data, switching profiles or origins, and replacing an installation can make saves inaccessible. No cross-device sync is provided.

## Desktop performance before the mobile update

Ran the full map in SoftN Web with **653 road tiles and three active haulers**, full quality and render scale 1. The fixture earns its state through ordinary commands. A temporary in-memory profiling copy loads that state and records SDK frame timings after warm-up. Profiling code and fixtures are excluded from the delivered game. Hardware was an AMD Ryzen 9 9950X3D with a GeForce RTX 5090 on Windows, ANGLE D3D11, headless Chromium 153.0.8010.12. Each measurement covered at least 60 seconds.

| View and renderer | Frames | Median interval | p95 interval | Mean fps |
| --- | ---: | ---: | ---: | ---: |
| 1440 × 900 WebGPU, original build | 3,367 | 17.995 ms | 18.040 ms | 56.1 |
| 1440 × 900 WebGL 2 fallback | 3,364 | 17.995 ms | 18.045 ms | 56.1 |
| 800 × 360 WebGPU, touch emulation on desktop | 3,366 | 17.995 ms | 18.050 ms | 56.1 |

Renderer submission was the largest measured work item. Detaching 54 unused generator objects and static preview meshes, reducing buffer updates and reusing geometry brought median WebGPU submission from 3.960 to 3.405 ms. The p95 was 5.350 ms before and 6.185 ms in the final run. Frame cadence remained near 18 ms. Terrain is instanced in chunks, selection updates invalidate nearby sections and effects are pooled. In the separate CPU preview benchmark, median update time fell from 0.443 to 0.202 ms at the start and 0.191 to 0.073 ms in the largest mine. The fallback and touch samples preceded the final guidance changes. These desktop figures are the original baseline. The Android measurements above cover the mobile update.

## Remaining issues and reproduction

1. **Performance on real devices is the largest open question.** The measured desktop interval misses the 16.67 ms budget for 60 fps. Run `node tests/profile.mjs` against SoftN Web to reproduce with all roads exposed. Check the same map on a physical phone before treating the 30 fps mobile target as met. Touch emulation used the desktop GPU. Safari, low-end Android and audible speaker quality have not been verified.
2. **One shared Studio integration test fails.** From a fresh editor press Ctrl+K, type `xdb` and press Enter. The test expects Amber Run but the menu still reads Maple Shrine after 15 seconds. It fails at `e2e/tests/game-studio-workspace.spec.ts:92` without loading Deep Shift. The focused rerun reproduced this. The cause is unconfirmed. Opening Deep Shift directly and round-tripping it both pass. No shared Studio changes were made to mask this failure.
3. **Minor presentation limits.** Zoom in on the unloading pad with several trucks arriving together to see possible temporary visual overlap during staging. FIFO and material transfers remain independent of truck meshes. At 800 × 360, the fleet assignments and Cancel are directly accessible. Swipe within the inspector to see additional statistics.
4. **Playtesting.** No outside players were contacted. Time to first unexplained stall, unaided completion rate, voluntary retries and the 10–15 minute novice target remain unmeasured. There is no telemetry. An opt-in study could record first shipment, first unexplained stall and voluntary second runs.

## Reproduction commands

Use the repository’s Node 24.19.0 environment. The prepared workspace already had dependencies. For a new checkout run `npm ci` and `npm run build:packages` first. Start the two hosts as described in [README.md](README.md). Install Playwright Chromium if missing. Browser tests accept `WEB_URL` and `STUDIO_URL` overrides.

From the game directory in PowerShell, run these independent checks as needed. Captures use shared filenames. Running more tests may replace earlier captures.

```powershell
npm run build
npm test
node tests/roundtrip.mjs
node tests/persistence.mjs
node tests/mobile.mjs
node tests/mobile-layout.mjs
$env:MUTED='1'
node tests/play.mjs web
Remove-Item Env:MUTED
$env:INPUT='1'
node tests/play.mjs studio web
Remove-Item Env:INPUT
$env:SIZES='1'
node tests/play.mjs web
Remove-Item Env:SIZES
$env:AUDIO='1'
node tests/play.mjs studio web
Remove-Item Env:AUDIO
node tests/terrain.mjs
node tests/profile.mjs
node tests/profile.mjs --gl
node tests/profile.mjs --phone
npm run handoff
```

The extra Android checks use a disposable `DeepShiftLocal` AVD at `emulator-5582`, Android 16 API 36, host GPU acceleration, build-tools 35.0.0, Android Studio’s JBR and the local Web host on port 1420. The scripts verify the AVD name, serial and API level before installing the debug harness. They are optional Windows tests. The Android profiling variant places an instrumented copy in the disposable harness only.

```powershell
$env:DEEP_SHIFT_TEST_AVD = 'emulator-5582'
node tests/android.mjs
node tests/profile.mjs --android
node tests/profile.mjs --android --full
```

From the repository root, the workspace and integration checks were run against an isolated site build.

```powershell
npm run test -w @softn/game
npm run test -w @softn/game-editor
npm run build -w @softn/game-editor
npm run build:site -- --with-demos --out-dir .cache/deep-shift-gate
$env:SOFTN_TOPOLOGY_ROOT = Join-Path (Get-Location) '.cache/deep-shift-gate'
$env:SOFTN_E2E_PORT = '1467'
npm run e2e -- game-studio
npm run e2e -- game-studio-workspace.spec.ts:76
```

The handoff ZIP contains the `deep-shift` example directory. To rebuild outside this workspace, extract it under `examples/game-studio` in a compatible SoftN checkout. The standalone project and playable package can be opened directly through their hosts.
