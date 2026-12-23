# Frame time in SoftN Game Studio

## Check a game

Press **F3** while playing to see average, p95 and peak frame times, update, physics, render submission and drawing scale. Repeat with **Scene settings → Environment → Play resolution** set to Full and then 50%. The editor viewport is independent. **Play effects** can also lock shadow and sampling quality. F3 includes the current effects setting and reports how often ZIPP reused an existing frame.

For a scripted check, run the commands below from the repository root with the editor running on port 1425 and Playwright Chromium installed. Set `SOFTN_GAME_URL` to use another local Studio build. Run one benchmark at a time with other tests stopped.

```sh
node packages/@softn/game/bench/browser.mjs "Manta School" --webgpu --route --summary
node packages/@softn/game/bench/browser.mjs "Cloud Post"
node packages/@softn/game/bench/browser.mjs "Cloud Post" --webgpu --route
node packages/@softn/game/bench/browser.mjs "Cloud Post" --webgpu --route --no-cache
node packages/@softn/game/bench/browser.mjs "Cloud Post" --webgpu --route --complete-start
node packages/@softn/game/bench/browser.mjs "Neon Run" --webgpu
node packages/@softn/game/bench/browser.mjs "Cloud Post" --resident --no-lod --no-culling
node packages/@softn/game/bench/browser.mjs "Slalom Course"
node packages/@softn/game/bench/browser.mjs "Slalom Course" --no-instancing --sweep
node packages/@softn/game/bench/browser.mjs "Slalom Course" --no-instancing --tree
node packages/@softn/game/bench/browser.mjs "Slalom Course" --sweep
node packages/@softn/game/bench/browser.mjs "Stunt Lab"
node packages/@softn/game/bench/browser.mjs "Stunt Lab" --full
node packages/@softn/game/bench/browser.mjs "Silk Sky" --webgpu --restart
node packages/@softn/game/bench/browser.mjs "Silk Sky" --warm-shaders
node packages/@softn/game/bench/browser.mjs "Stunt Lab" --full --performance
node packages/@softn/game/bench/browser.mjs
```

Use `--summary` to average the CPU times from each F3 window and show the largest frame interval. Newer players also report the number of intervals over 25 ms across the sampled windows and the busiest CPU tick (Update plus Submit). Compare the fraction of long intervals across runs at the same refresh rate. The longest interval can follow a different tick, and neither measure isolates GPU execution time. **Cull** measures camera visibility checks. **Draw list** includes level selection and instance batching. **Renderer** measures the renderer call, including transfer through ZIPP. These three times are part of **Submit**. A high peak can also come from work outside the renderer. Use `--route` in Manta School to boost through the first pearl, turn back and exercise detail changes in both directions. The benchmark verifies that the pearl was collected.

Use `--warm-shaders` for a second WebGPU launch. The benchmark first plays the draft and waits for F3, then stops, reloads the editor and starts a new worker. Compare the **warm hits** count and time to the first frame with a separate `--webgpu` run. Slow devices can still draw before compilation finishes. The browser may also reuse its own graphics caches.

Use `--restart` to compare the initial physics setup with a restart in the same worker. The benchmark sends R, skips the F3 report that can span the restart and labels the following reports **After restart**. Compare the setup slice count and maximum slice duration. Frame intervals exclude setup time. The p95 and peak values belong to individual reporting windows.

Use `--fixed-budget` to disable adaptive scene scheduling and `--sync-physics` to measure synchronous physics startup. Compare Cloud Post with and without `--immediate-unload` to see how many batches can be reused. F3 reports the most recent physics setup slice count and longest slice separately from running physics.

Use `--full` for full resolution and full effects. Adding `--performance` keeps that resolution while reducing effects. The script opens Studio in a fresh browser context per example, warms up the game and reads six consecutive F3 reports. It releases the harness in Stunt Lab and launches the board in Slalom Course. Use `--no-instancing` to disable automatic batches and `--tree` or `--sweep` to select a collision broad phase. It runs the other examples in their initial state. Update includes physics. Submit measures CPU time spent issuing draw calls. The difference between frame time and these CPU timings also includes scheduling, presentation and any wait for the GPU.

For Cloud Post, `--route` flies to all six docks, delivers the parcels, restarts and records two more F3 reports. Compare the cache hits and the time spent submitting frames with and without `--no-cache`. Use `--complete-start` to turn off incremental activation while keeping the same cache settings. Add `--immediate-unload` to release all departing meshes at once. Use `--no-gpu-culling` to turn off the compute pass and keep occlusion checks on the CPU. Use `--no-culling` to turn off wall tests while keeping the WebGPU frustum pass. Check F3 for instances tested before comparing dense scenes. F3 reports average timings and peak queue sizes over a sampling window. Use a browser trace to measure an individual slow frame. For Neon Run, the script imports the Godot project before timing Play so that the measurement includes loading the road textures and excludes conversion.

To compare renderers, run the same game in full Chromium on the same device. The script reports elapsed time from the Play click to observing the first submitted frame and the first game message (HUD), and checks the renderer throughout the samples. Browser startup, adapter discovery, shader compilation and cache state can differ across runs. Repeat with warm caches before drawing conclusions. Use `--software-webgpu` for a separate SwiftShader compatibility check.

```sh
node packages/@softn/game/bench/browser.mjs "Stunt Lab" --webgpu --headed
node packages/@softn/game/bench/browser.mjs "Stunt Lab" --webgl2 --headed
node packages/@softn/game/bench/browser.mjs "Stunt Lab" --webgpu --hz=60
node packages/@softn/game/bench/browser.mjs "Stunt Lab" --webgpu --hz=120
node packages/@softn/game/bench/browser.mjs "Silk Sky" --webgpu
node packages/@softn/game/bench/browser.mjs "Silk Sky" --webgpu --cpu-cloth
node packages/@softn/game/bench/browser.mjs "Silk Sky" --webgpu --hz=120
node packages/@softn/game/bench/browser.mjs "Silk Sky" --webgpu --hz=120 --cpu-cloth
```

For Silk Sky, the first run checks for two active GPU cloth meshes. The second turns off the cloth option on both banners while keeping WebGPU rendering. Compare several runs with the same resolution. The Physics figure measures the CPU simulation. GPU compute work also affects total frame time. The balloon, rope and two-way bell contacts stay on the CPU in both runs.

The sample uses 60 Hz for world physics and maintains 120 Hz for GPU cloth. The last pair of commands reproduces the earlier 120 Hz world configuration. Each row below uses the median of twelve F3 samples across two Chromium runs with WebGPU rendering, the local NVIDIA adapter, 1024 × 640 and Automatic resolution on 14 December 2026.

| World tick rate | Banner simulation | CPU physics per frame | FPS |
| --- | --- | ---: | ---: |
| 120 Hz | CPU | 78.2 ms | 9.5 |
| 120 Hz | GPU | 38.8 ms | 15.2 |
| 60 Hz | CPU | 24.8 ms | 18.7 |
| 60 Hz | GPU | 14.8 ms | 22.2 |

Compare rows at the same tick rate to isolate the cloth change. A faster frame also reduces the number of physics steps due on the next update. These timings include that interaction and depend on the device and scene.

### Stunt Lab on WebGPU

On 14 December 2026, five alternating runs in full Chromium at 1024 × 640 used the local NVIDIA Blackwell adapter, Automatic resolution and three joint passes. All five landed on the mat. Across the last three F3 reports of each run, median post-landing performance was about 56 FPS with 60 Hz physics and 28 FPS with 120 Hz physics. Both groups used WebGPU. Each slow frame has more simulation time to catch up, which amplifies the cost of extra ticks. These are local measurements of this scene. Repeat on the target device and test impacts before changing the tick rate of another scene.

For the physics workload alone, use the following commands. The default holds the original nine joint passes and static bells constant for comparisons. `--examples` uses the current example settings.

```sh
npx esbuild packages/@softn/game/bench/physics.ts --bundle --platform=node --outfile=.cache/physics.cjs
node .cache/physics.cjs
node .cache/physics.cjs --examples --contacts
node .cache/physics.cjs --examples --spatial --tree
node .cache/physics.cjs --examples --spatial --sweep
node .cache/physics.cjs --spatial --snowcap
npx esbuild packages/@softn/game/bench/occlusion.ts --bundle --platform=node --alias:@softn/game=./packages/@softn/game/src/index.ts --outfile=.cache/occlusion.cjs
node .cache/occlusion.cjs
```

## What ZIPP reads fast

A getter or a method call costs ZIPP about ten times what a plain field does. On paths that run for every object on every frame or tick, the SDK reads a quaternion's own `_x`, `_y`, `_z` and `_w` (the type `Turn`), writes comparisons out, and keeps a key's rotation once it is worked out. `three-fields.test.ts` holds the copy of three.js that apps are given to those fields.

An object is also read fast only while it has a layout, and there are 4,096. See "Object layouts" in `docs/engineering/WEB_CONTAINER_BROWSER.md`: a property added to `Body` or another class the SDK makes many of needs `node scripts/build/three-layouts.mjs` run again.

## Repeatable ZIPP workloads

After building `@softn/container`, run `node packages/@softn/game/bench/zipp.mjs` from the repository root. The benchmark uses the player's ZIPP Lite engine and counts guest instructions. It excludes scene construction, browser scheduling, rendering and GPU execution. Use the same engine, bundle settings and examples when comparing revisions.

On 15 December 2026, using the same benchmark on the sources at `dab56b3b` and the optimized sources gave the following averages.

| Workload | Previous steps per tick | New steps per tick | Reduction |
| --- | ---: | ---: | ---: |
| Stunt Lab, 330 physics ticks at 60 Hz | 238,312 | 214,690 | 9.9% |
| Cloud Post, 240 visibility passes at the dock | 107,770 | 83,312 | 22.7% |
| Cloud Post, 240 visibility passes over an 8 m flight | 177,390 | 135,467 | 23.6% |

The harness released after 60 ticks and hit the pad on tick 103 in both runs. The 16:9 flight kept 237 nodes loaded, including 181 streamed nodes. Both revisions recorded 2,205 hidden and 21,427 offscreen objects over the flight. The Node occlusion benchmark now exercises this same streamed view.

For a WebGPU hitch investigation, compare F3's busiest tick with the interval distribution. Check the first appearance of streamed batches and their detail levels, especially during initial load. A browser trace of the previous player found new instance bindings in 14 of 16 renderer calls over 6 ms on one Cloud Post flight. Buffer creation took under 0.1 ms per frame in that trace. Under heavy CPU load, activation and multiple physics steps per update can still produce long intervals. Use the browser route to check actual frame pacing.

In one paired WebGPU check with heavy background CPU activity, Chromium ran at 1024 × 640 with Automatic settings. Both Cloud Post flights waited for the starting 12 cells before measuring. Mean F3 physics time in Stunt Lab went from 12.97 to 8.80 ms per update, while Cloud Post visibility went from 10.58 to 9.75 ms. Peak intervals stayed near 33.5 ms in Stunt Lab and 67 ms in Cloud Post. All 434 sampled Cloud Post intervals in the new run exceeded 25 ms. CPU contention and the number of fixed steps per update varied, so use the instruction counts above for a repeatable comparison.

## Scene activation and GPU visibility

The ZIPP benchmark now runs the same Cloud Post visibility workload with and without delegation. The compute case measures the ZIPP work that remains, including packing wall planes. It excludes bridge transfer and the actual GPU dispatch. Both runs must agree on wall and offscreen counts. The hidden count covers only the objects removed on the CPU.

| Camera | All CPU checks, steps per pass | With compute, steps per pass |
| --- | ---: | ---: |
| Stationary | 84,854 | 78,086 |
| Moving 8 m | 137,027 | 118,451 |

On 15 December 2026 the two moving passes each counted 2,880 walls and 21,427 offscreen objects over 240 frames. The new path uses 13.6% fewer guest instructions for this workload. The browser test `small sphere batch` additionally reads the real indirect draw buffer. In both projections a moving wall changes six submitted spheres to four drawn, then five, then six. No gameplay code waits for a readback.

The Cloud Post archive test in `apps/softn-game/test/cloudPost.test.ts` simulates 40 ms frame intervals with a 27 ms submission, advancing the clock 0.2 ms per timing probe. Starting after the first district settled, a 16 units/s flight spent 146 updates waiting for required cells, down from 306 with the previous scheduler. Both finished with 14 cells and 210 streamed objects. These are synthetic scheduling counts. Two live WebGPU route runs on the updated player had 15 of 946 and 35 of 925 intervals over 25 ms, with peaks around 33.5 ms. System load varied substantially between runs, so repeat on the target hardware.

## GPU detail selection and background mesh preparation

Run `node packages/@softn/game/bench/browser.mjs "Cloud Post" --webgpu --route` against the player before and after the change. The `GPU LOD` figure counts submitted instances. The separate Playwright test `GPU LOD hysteresis` checks GPU output by reading the three indirect draw ranges through a test probe. It clips an offscreen object, moves it into view and hides an earlier sibling while two spheres stay within the changeover bands.

Local Chromium measurements on 15 December 2026 covered all six deliveries and the restart. Each row covers 34 HUD samples. Draw list and Submit are averages of the sample means. The draw list is part of Submit.

| Build | Draw list (ms) | Submit (ms) | Intervals over 25 ms | Peak (ms) |
| --- | ---: | ---: | ---: | ---: |
| Previous build, 690fb343 | 2.24 | 9.54 | 45/974 | 50.0 |
| GPU detail selection, following run | 2.04 | 8.97 | 8/1,014 | 33.5 |
| GPU detail selection, separate run | 2.01 | 8.61 | 21/998 | 49.9 |

Results vary with load. The new path still had occasional missed frames. Use the motion tests and interval counts alongside averages.

After building `@softn/container`, run `node packages/@softn/game/bench/mesh.mjs` from the repository root. It checks every position, normal and UV byte and the face mappings on 1,024 nonplanar quads. The synchronous builder used 4,445,092 ZIPP Lite instructions. The streamed builder used 2,608,184 over 145 chunks, a 41.3% reduction. Its largest chunk used 37,226 instructions. A callback can run multiple chunks. This test excludes archive parsing, timer scheduling, GPU uploads and cell attachment.

## Incremental cell attachment

After building `@softn/container`, run `node packages/@softn/game/bench/activation.mjs` at the repository root. This compares direct and incremental attachment in ZIPP Lite with shared spheres, automatic LOD, instancing and occlusion enabled. The clock stays fixed to measure the work caps. Each row excludes archive I/O, parsing, GPU work and rendering.

| Spheres | Direct attachment steps | Final attachment steps after preparation | Largest registration slice | Build + registration + publish updates |
| --- | ---: | ---: | ---: | ---: |
| 128 | 203,940 | 25,622 | 73,489 | 4 + 4 + 1 |
| 512 | 723,744 | 102,092 | 73,489 | 16 + 16 + 1 |

For 512 spheres, the last attachment needs 86% fewer instructions. Preparation takes additional updates. Actual frame deadlines can shorten a slice and extend the time until the complete district appears. The Playwright test `ZIPP publishes a decoded district together` also exercises archive reads, a 1,024-quad mesh, 96 spheres, unloading and a cached return in a running player.

## Sparse movement and occlusion

These earlier local CPU measurements use Node 24, three warmups and the median of nine runs. Each physics run advances 240 fixed ticks. Each visibility run checks the 237 resident objects in Cloud Post 240 times. They exclude rendering, the ZIPP bridge and game scripts.

| Workload | Before (ms) | After (ms) |
| --- | ---: | ---: |
| Slalom Course, board travelling straight at 16 m/s | 2.70 | 0.69 |
| Town with 512 bodies | 12.35 | 3.87 |
| Gate crossings with 512 bodies | 21.53 | 13.87 |
| Cloud Post at the dock | 7.49 | 3.33 |
| Cloud Post with an 8 m camera move | 7.47 | 4.99 |

The physics index can skip stationary pairs when few bodies move. The culler reuses bounds and projection work when their inputs are unchanged. Use the browser benchmark to measure the cost of the whole game on your target device.

## Cloud Post and GPU collisions

The two Cloud Post commands measure the starting dock without moving the camera. Use `--resident`, `--no-lod` or `--no-culling` independently to disable streaming, automatic level of detail or visibility tests. Keep GPU instancing and particle collisions unchanged for this comparison.

The current demo keeps all six fountains resident. It skips spray outside a padded camera view and resumes each fountain on the same clock. Compare the F3 particle count at different docks and aspect ratios. Confetti and splash bursts temporarily add to the total.

The archived city has 497 objects. At the start, 56 resident objects and 181 objects from 12 cells were loaded. In the 1400 × 875 Studio preview, F3 reported 12 occluders and nine fully hidden objects. The LOD pass selected 37 high, 51 medium and 30 low detail objects, reducing submitted geometry by 51,700 triangles before GPU frustum culling. Camera orientation and field of view affect these counts. Streaming can split instance groups across cells, and conservative visibility checks also consume CPU time.

On 14 December 2026, Chromium with software WebGL used a 1024 × 640 viewport, device pixel ratio 1 and a stable 75% render scale. Two runs per configuration each averaged six F3 reports. The run order was off, on, on, off. The comparison kept instancing and all 4,680 fountain particles active.

| Starting dock | Three settings off | Streaming, LOD and culling on |
| --- | ---: | ---: |
| Mean frame interval | 40.35 ms | 37.91 ms |
| Mean CPU submission | 8.21 ms | 9.59 ms |
| Live scene objects | 497 | 237 |
| Instanced objects / batches | 460 / 11 | 171 / 35 |

The measured frame interval fell by about 6%. CPU submission took longer because the new work includes visibility checks and more batches grouped by cell and detail level. The result applies to this view and renderer. Test a full play session on target hardware before deciding which settings to use.

For a moving-camera check, hold D and use Space over each of six gold docks. R returns to the start. The browser test verifies 12 of 29 cells at the start, 14 at the last dock and 12 after restart. It waits at dock five so the final view retains all three cells just behind its required 11. A fast flight on a slow device can leave fewer optional cells behind. Run `npm run e2e -- game-studio-navigation.spec.ts --grep "Cloud Post"` against a built site.

For the particle tests, run `npm run e2e -- game-studio-particle-collisions.spec.ts`. The test reads the production vertex shader's results through WebGL 2 transform feedback, including tilted and thin surfaces, multiple impacts, friction, sticking, removal and gravity. The game keeps collision processing on the GPU.

## Instancing, particles and spatial queries on 14 December 2026

In the WebGL 2 pixel test, drawing a grid of 512 coloured boxes took 512 draw calls with instancing disabled and eight with it enabled. Recolouring, moving and hiding individual boxes produced the same image within two levels per 8-bit channel. A 131,072-point Nebula emitter used one draw, moved with time, disappeared when disabled and reproduced the original pixels on restart. Run `npm run e2e -- game-studio-gpu.spec.ts` to repeat the test on a built site. This comparison uses the SDK with a single orthographic colour pass. Real games also have shadows, reflections, UI and other objects.

### Slalom Course

This scene and Rally Chassis are for tests and measurements. They are in `examples/game-studio` and not in the menu of Studio. The script opens them as files.

The course starts with 340 visible instanced objects in seven batches, 125 registered bodies and 8,192 GPU snowflakes. F3 counts the instances and nonempty batches submitted before culling and reports active particle counts. Pair checks cover the latest discrete physics tick. A zero count between gates is normal because the tree excludes distant bodies.

The final runs used Playwright Chromium, software WebGL, 1024 × 640, pixel ratio 1 and Automatic resolution and effects. The game settled at 50% render scale. Each result is the arithmetic mean of six F3 reports after launching. The first and last combinations in the table ran twice in opposite order, with the two intermediate settings between the repeats. Units are milliseconds per frame.

| Rendering | Physics | Total | Physics time | Render submission |
| --- | --- | ---: | ---: | ---: |
| Separate draws | Sweep | 31.5–55.1 | 6.2–16.6 | 8.1–13.9 |
| Separate draws | Tree | 30.0 | 3.3 | 9.2 |
| Instanced | Sweep | 38.3 | 10.5 | 8.7 |
| Instanced | Tree | 27.9–38.4 | 2.8–5.7 | 6.4–10.0 |

The repeated settings both ran slower later in the session. The combined settings were faster in both paired comparisons. The variation makes an isolated FPS gain from instancing difficult to establish on this machine. Fewer draws can still process more off-screen vertices when a batch spans the edge of the camera view. Compare the intended hardware and camera path before disabling culling or changing quality settings.

### Physics in isolation

The table compares the previous sweep implementation with the spatial index. Values are milliseconds per 240 fixed ticks at 120 Hz in Node 24.19.0. Each figure averages two medians from alternating runs with three warm-ups and nine timed samples. Setup, rendering and the game's JavaScript callbacks are excluded. The cases use `--examples --spatial`. The paired commands above compare the two selectable paths in the current SDK.

| Scenario | Before | Spatial tree |
| --- | ---: | ---: |
| 128 bodies along a corridor | 13.43 | 5.61 |
| 512 bodies along a corridor | 202.10 | 27.47 |
| 512 bodies across a town | 26.30 | 16.92 |
| 512 moving bodies | 69.55 | 45.41 |
| 512 bodies with 1,792 fast gate crossings | 79.73 | 24.39 |
| 512 bodies with ray and overlap queries | 12.58 | 5.15 |

The largest gains come from pruning distant bodies. External queries still check for direct transform edits. When many bodies actually overlap, exact contact work can still grow quadratically.

## Follow-up on 14 December 2026

These figures compare the automatic settings shipped after the first investigation with the next round of physics and rendering changes. Both runs used exported ZIPP games in SoftN Web with no other tests running. Headless Chromium used software WebGL at 1024 × 640 and device pixel ratio 1. The figures are mean milliseconds per frame over 15 frames following six warm-up frames, including the first automatic quality adjustment. The Stunt Lab harness released on frame six. Other scenes ran without input. Ranges show the two Stunt Lab runs. Lower is better.

| Example | Before | After | Physics before | Physics after |
| --- | ---: | ---: | ---: | ---: |
| Stunt Lab | 119.0–119.5 | 75.6–76.2 | 43.6–43.8 | 18.1–18.4 |
| Puppet Lab | 104.0 | 77.4 | 0.3 | 0.2 |
| Rally Chassis | 85.0 | 56.1 | 7.7 | 4.7 |
| Silk Sky | 125.7 | 81.7 | 45.9 | 33.6 |
| Lantern Vale | 99.8 | 60.9 | 0 | 0 |
| Prism Port | 44.5 | 40.4 | 0 | 0 |

**Stunt Lab** went from about 8.4 to 13.2 FPS in this short software-rendered test. With resolution locked at 100% and effects on Automatic, frame time only fell from 235.4 to 219.1 ms. The earlier version took 86.3 ms on Automatic with shadows disabled for diagnosis and 112.2 ms with post-processing disabled instead. Shadow rendering was a significant cost. The new Performance setting keeps shadows at a lower resolution and uses fewer effect samples. Choosing which faces to draw at startup avoids a shader recompilation when Automatic first scales down. The first resize can still cause a long frame.

**Physics** also benefits from faster rendering because fewer 120 Hz ticks come due on each frame. To isolate solver cost, a separate diagnostic forced two ticks per frame. Stunt Lab physics then fell from 6.41 to 4.19 ms. The shipped game still uses elapsed time and retains the same solver pass count. With the Node benchmark using `--examples --contacts`, the Stunt Lab drop took 10.40 ms before and 8.03 ms after per 240 ticks. The corresponding Silk Sky times were 11.97 and 10.32 ms. These are averages of two medians over alternating runs.

**Silk Sky** now shares mesh vertices through an index buffer. Its changing mesh data fell from 41,472 to 11,376 bytes per update. Mean render submission time went from 19.8 to 8.6 ms.

Short samples include scheduling noise and do not predict hardware GPU performance. Use F3 on the intended device to compare a longer play session at the desired effects and resolution settings.

## First investigation on 14 December 2026

Short diagnostic runs of exported games in SoftN Web used headless Chromium, software WebGL, a 1024 × 640 viewport and device pixel ratio 1. Values are mean milliseconds per frame over 15 frames following six warm-up frames. The harness released on frame six. The other scenes were idle. These runs used temporary timing probes in the guest around the update, physics step and render call. The ranges include the initial runs and a repeat with the packaged SDK after the static shader optimisation. The final run was slower across all five scenes. The small samples and varying machine load limit precision. The browser script above uses the Studio viewport and longer averaging windows, so its results will differ.

| Example | Previous | Updated, automatic | Previous physics | Updated physics |
| --- | ---: | ---: | ---: | ---: |
| Stunt Lab | 597 | 120–211 | 359 | 45–83 |
| Puppet Lab | 361 | 139–165 | 3.3 | 0.4–0.5 |
| Rally Chassis | 243 | 102–146 | 13.2 | 12.2–17.0 |
| Silk Sky | 272 | 140–182 | 70.9 | 49.0–69.6 |
| Lantern Vale | 293 | 95–134 | 0 | 0 |

Stunt Lab has a connected rig with expensive joint constraints. At low frame rates a frame can advance up to 0.1 seconds, or twelve 120 Hz ticks. Skipping rendering entirely still left the previous game at about 252 ms per frame. Forcing exactly two ticks per frame in a diagnostic run reduced the previous physics work to 44 ms and the updated physics work to 8 ms. The shipped game retains elapsed-time stepping. The updated full-resolution game averaged 246 ms with normal stepping.

The solver now reuses constraint workspaces, updates collider geometry less often and skips work for sleeping bodies. The Stunt Lab scene uses three joint passes after landing tests. In separate Node tests holding nine passes constant, the median cost of 240 ticks of the drop went from 44.5 ms to 21.8 ms. Those totals cover solver work only and cannot predict browser FPS.

Lantern Vale is dominated by rendering. Halving both drawing dimensions with the old runtime brought its frame interval down to about 96 ms. Automatic scaling does this while the renderer is under sustained pressure, then restores detail gradually. Puppet Lab and Sky Courier also had unintended depth-of-field effects in the shipped copies. The copies were regenerated from their source projects.

Software WebGL is still slow on these scenes. Measure on the target device before choosing a resolution, solver budget or target frame rate.
