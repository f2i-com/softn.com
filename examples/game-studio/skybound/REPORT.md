# Skybound — implementation and verification

Visual revision · Local release candidate · 15 December 2026 · Windows · SoftN 0.0.61 at 868b714a8d30797d15f477c03fd646d613619776 with the accompanying changes. Node 24.19.0. No remote upload or public deployment.

## What shipped

The parent runs the whole story in the SoftN Web universal player. A clean, recorded keyboard run through the exported file took just under two minutes including loading. It used New Game, walked the village, spoke to Mara, Tavi and Oren, collected the three parts, repaired the ship, crossed five gates, restored the beacon, rang the harbour bell and selected Explore. It used the normal N coordinate readout, default flight assist and no hints. The ending reported 27.7 seconds of flight. No checkpoint, teleport, database injection or debug level picker was used for that run. A second complete clean run switched assist off in Settings and steered with normal keyboard input, using only visible navigation and coordinates. It finished with 27.8 seconds of flight and zero hints. The route was known to the automation. This does not measure first-time discovery.

| Export | Bytes | Studio nodes | SHA-256 |
| --- | ---: | ---: | --- |
| Skybound.softn | 6,365,883 | 142 | 13e2d03ee6a66fa35e4eaa202391b4115e84972682164c885df5df0cdf963221 |
| Bellspire.softn | 2,841,646 | 95 | 2b4e28a35c7bbfc403fa862763a54563c43c6e4d824c70cf0f2824e8fe99989c |

The files are 6.07 MiB and 2.71 MiB. Both fit their 20 MiB and 10 MiB budgets. The child inside the parent is byte-identical to the separate download. Bellspire opens alone in session-only mode for editing and dungeon testing. The return flight and local journal require the parent.

### Visual revision

Open Skybound-Compare.html in a browser to inspect eight pairs of in-game captures. Each scene compares the two releases at matching story beats. All eight pairs and slider controls passed at widths of 390 and 1366 pixels. Camera changes and the timing of animation mean the two images do not always align.

- The port now has jointed paving, sculpted canopies, dock inlay, a rebuilt mill, planted verges and individually detailed roofs. The camera frames the two travellers to one side so the ship and silent beacon read together.
- New canvas stitching, brass guards, tail fins, crest, cockpit and propeller wash make the airship easier to follow. The compass appears on the airship, quay, chamber floor and title. Sinder and the villagers have revised faces, blinking and clothing or collar details.
- Bellspire has new arches, lanterns, planted stonework, banners and a gilded roof. Stone buttresses, layered rock, overhanging moss and vines break up the tower and cliff walls seen from the air. The sky uses an original baked HDR panorama, smooth moving cloud groups and a cooler shadow palette. The lens sequence changes the light and the sky. Distant islands include aqueducts, rocky pinnacles and pines.
- The new artwork increased the parent from 3.54 to 6.07 MiB. Shared glTF groups replace repeated primitive puffs. Static joinery and detail share colour batches within each object. This reduces the authored node count. Extra shadow draws still cost GPU time.
- The new lens supersampling option in Studio renders up to 1.5× per axis at full quality within the existing post-processing budget. Other projects retain their previous sampling rate. Both backends fade contact shading before distant depth data becomes too coarse. During walking and flight the camera uses the normal grading pass. Close shots of the washer, dialogue and sleeping cat use selective focus.

### Implementation choices

- The editable JSONs contain Studio nodes, model data, animation clips, weather, sounds and prefab instances. Art uses original, vertex-painted glTF meshes. Layered clouds, mist, animated silhouettes, waterfall geometry, planted slopes and contact shadows give depth. The clouds are geometric. There is no external texture pack to transcode. The 21 local music and effects files were synthesised for the project.
- Story facts drive the villagers, repair card, marked bells, raised stairs, lens, supply ship and ending. Practice at the loom sends Sinder to the patch. The patch remains physically accessible. Q asks for the next reachable target. The companion has a separate pathfinder, recovery, idle and sniffing, flight perch and final curled pose.
- The courier uses camera-relative movement, body clearance, ground probes and a shortening camera arm. Walkable heights use the same metre-scale functions as the authored terrain. Major terrain edits require corresponding changes to src/ground.ts. The approach to the upper lens is a straight gated ascent. A shot reveals the restored sky. The ship uses substeps, bank, player-controlled throttle, yaw and lift within the route. It can reset to the previous hoop. Guidance starts on and can be turned off.
- Studio's normal bundleGame builds the child then the parent. The script hooks start(game) and update(game, dt) use game.objects, game.keys, game.camera, the worker UI and game.travel. Only the root owns the XDB backend. GET and POST /api/save validate bounded versioned data. Bound SQL, a previous record, expected revisions, a serial queue and storage acknowledgement protect the checkpoint. Departure commits before travel, arrival after safe scene setup. The save is per installation.
- Shared improvements include manual Player control, pause while sampling input, clearInput, per-frame timing hooks, validated project sounds, per-handle gain using the existing first-gesture recovery and optional SQLite flush acknowledgement. See packages/@softn/game/README.md and tools/softn-sdk.patch. The project runs in the existing ZIPP sandbox. The site and example selector changes live in the full checkout.

## Acceptance evidence

| Check | Result |
| --- | --- |
| Clean baseline | npm ci and build:packages passed. 553 SDK tests passed before changes. Maple Shrine and the Wildlight round trip with eight lights worked in preview and export. See BASELINE.md. |
| M0 exported rooms | D steered a visible ship and follow camera. E at the prompt sent 7 to bellspire. The child saved 8 via the root handler. Closing the tab and reopening in the same browser context restored 8 in the child. Returning showed Home 8. See evidence/room-*.webm. |
| M1 greybox | Complete exported journey from a clean slot to Explore with zero hints. See evidence/grey.log. The release exports contain the finished art. |
| Skybound checks | Type-check plus 27 passing tests. Added checks for the HDR seam and highlight range, cloud normals and cosmetic layers. All six item orders, duplicates, early repair, all 27 triples, solved latch, repeated lens, contact, camera obstruction, cat path and recovery, gate direction, skips, misses, boarding, reset, 15 fps, audio and models. Validated save limits, stale, corrupt and future records, failed writes, double travel and interrupted arrival. |
| Repository checks | 556 game SDK tests, 315 editor tests, 265 site tests and 691 container tests passed. Five Chromium site-games scenarios passed on the first pass and both preview scenarios passed again after the graphics changes. Site and Web production builds passed. The local cards opened the game and editor, downloaded the creator ZIP and played a muted preview. |
| Recovery | Muted, reduced-motion journey with five fresh tabs after one coil, repair, two notes, lens activation and ending passed. The final Continue went straight to free exploration. A separate deliberately broken child fixture reached Retry and safe dock recovery, with progress intact after restart. An early test found a WebGPU shadow disposal error on recovery. After the fix, WebGPU stayed active through recovery and four live changes of effect quality. F3 tracked each change. |
| Browser input | Chromium keyboard and emulated 844 × 438 touch movement with separate camera drag, Chart, Cat, pause and touch cancellation passed. A tab switch with W down stopped movement. The courier stayed still after focus returned. A live resize from 1280 × 720 to 720 × 360 retained controls. The smallest menus scroll. |
| Flight | A separate pair of disposable cockpit fixtures exercised simultaneous touch steering, throttle, rise and dive, manual keyboard gate crossings on both legs and reset after hoop one. Only these fixtures exposed motion telemetry. |
| Audio | HTML media playback advanced. Four pause cycles stopped and restored the two village loops without stacking. Music, effects and master mute worked independently. A simulated first-play rejection retried on gesture. These checks measure media state, not acoustic quality. |
| Creator | Imported clean copies, moved bell_feather from (0, 3, −15) to (2, 3, −15) in the inspector, saved and exported, replaced the parent link and exported again. The new embedded child matched the Studio export. At (−1.5, −13.7) the old interaction disappeared and Q indicated 4 m right. Sinder went to the moved bell. The prompt worked beyond the old radius. That export also reached Explore. Authored files retained their original hashes. |
| Offline library | Opened the exported file on a local production Web build. Waited for Offline ready, closed the server and disabled network in the disposable test context. Two new tabs loaded via service worker. Collected one coil offline and confirmed 1/3 on Continue in the second tab. The local origin received no further requests after disconnection. A separate offline run from New Game through both crossings and Explore also restored the finished game in a fresh tab. See evidence/offline.json and offline-walk.json. No browser shortcut was installed. |
| Visual review | Reviewed title, dialogue, village, player and cat, hull, both flight legs, arrival, chamber, restored sky and homecoming in Chromium. Iterations corrected deck and stair heights, camera obstruction, actor framing, Sinder's approach, HUD overlap and input cancellation. |

## Performance

Windows workstation with AMD Ryzen 9 9950X3D, NVIDIA GeForce RTX 5090 and integrated AMD Radeon Graphics. Playwright Chromium 153.0.8010.12. Each location ran for five seconds of warm-up, then three consecutive 60-second windows. All times below are frame intervals in ms. The three numbers in each column follow run order. The reports contain the active renderer, render scale and quality returned by the worker. There was no adaptive reduction in these samples.

The RTX 5090 runs used the revised artwork and lighting before the final opening camera offset, cinematic focus and weather update cadence. They ran in parallel with other release checks. The original Radeon measurements used build 62c5d784. The table, submission counts and ten-trip soak predate the last Bellspire exterior detailing, the F3 readout fix and changes to Performance lighting. See the separate final chamber measurement below. The Radeon run used a process-local Vulkan driver filter for Chromium's ANGLE implementation. All three 720p WebGL 2 scenes reported AMD Radeon(TM) Graphics rather than a fallback. Profiling exports use test-only initial conditions and looping flight. The real story runs use the unmodified release.

| Device and renderer | Location | Median | p95 | Peak | Frames over 100 ms |
| --- | --- | --- | --- | --- | ---: |
| RTX 5090 · 1080p WebGPU full | Quay | 17.94, 17.98, 17.98 | 18.05, 18.06, 18.11 | 35.68, 36.07, 89.42 | 0 |
| RTX 5090 · 1080p WebGPU full | Flight | 17.98, 17.99, 17.99 | 18.30, 34.96, 35.55 | 36.55, 53.42, 54.01 | 0 |
| RTX 5090 · 1080p WebGPU full | Lit chamber | 17.97, 17.93, 17.80 | 18.04, 18.04, 18.04 | 36.00, 35.65, 34.56 | 0 |
| RTX 5090 · 720p WebGL 2 performance | Quay | 17.93, 17.97, 17.98 | 18.05, 18.05, 18.08 | 36.00, 35.87, 36.09 | 0 |
| RTX 5090 · 720p WebGL 2 performance | Flight | 17.98, 17.97, 17.98 | 18.07, 18.09, 18.10 | 35.99, 54.06, 54.04 | 0 |
| RTX 5090 · 720p WebGL 2 performance | Lit chamber | 17.97, 17.93, 17.89 | 18.04, 18.04, 18.05 | 35.56, 34.19, 35.92 | 0 |
| Radeon integrated · 720p WebGL 2 performance | Quay | 16.67, 16.68, 16.67 | 33.35, 33.35, 33.35 | 50.02, 50.02, 50.02 | 0 |
| Radeon integrated · 720p WebGL 2 performance | Flight | 16.67, 16.67, 16.67 | 16.68, 16.68, 16.68 | 50.02, 50.02, 50.02 | 0 |
| Radeon integrated · 720p WebGL 2 performance | Lit chamber | 16.68, 16.68, 16.68 | 50.02, 50.02, 50.02 | 83.37, 83.37, 83.37 | 0 |

**Desktop missed the 16.7 ms median target.** Two 1080p flight windows also exceeded the 25 ms p95 target. In a separate blank-tab measurement, Chromium itself delivered requestAnimationFrame at 17.8 ms median on the RTX configuration. The similar median suggests a presentation limit, but does not explain the flight spikes. The Radeon low budget is 33.3 ms median and 50 ms p95. The first two scenes on the integrated device met it. In the original chamber test the p95 missed by 0.02 ms. These data do not establish performance on a phone or a reference midrange desktop.

### Final chamber check

On the integrated Radeon, disabling bloom alone still produced three p95 values of 50.020 ms. The final build also leaves the two side votives unlit at Performance quality, retaining the central light, the beacon and the new cliff geometry. Three further 60-second windows at 720p WebGL 2 produced 2,712, 2,732 and 2,783 frames. All three medians measured 16.675 ms. The p95 values were 50.015, 33.355 and 50.010 ms, with peaks of 83.365, 83.365 and 66.695 ms. No frames exceeded 100 ms. Two windows still missed the strict 50 ms limit. The tests shared the workstation with other browser runs and cannot isolate the effect of each individual lighting change. See evidence/amd-bloom-off.json and evidence/amd-chamber.json.

### Rendering cost

Separate native graphics API probes counted actual draw and indirect draw submissions including extra passes. These windows were ten seconds each, following five seconds of warm-up. The table gives median draw submissions with p95 in parentheses. Dispatch to reply includes the message round trip, simulation and CPU submission. It excludes GPU completion. See evidence/draws.json.

| Location | WebGPU full draws | WebGL 2 performance draws | Median reply, full / performance |
| --- | ---: | ---: | ---: |
| Quay | 352 (357) | 178 (181) | 11.00 / 8.52 ms |
| Flight | 191 (201) | 47 (57) | 10.67 / 10.01 ms |
| Lit chamber | 184 (188) | 83 (85) | 9.54 / 6.93 ms |

The detailed directional shadow adds a substantial pass at the quay. Low detail keeps contact meshes and omits the shadow pass, supersampling, bloom, propeller wash, two side lights in the chamber and some decoration. The central light and the beacon remain. Cloud banks now share authored glTF geometry instead of the former primitive puffs. Studio’s primitive instancing switch is enabled, but the counter reported zero primitive instances at these sampling points. Model reuse, streaming cells, culling, animation LOD and combined vertex-colour meshes remain active.

### Loading and stability

| Local Web observation | Time |
| --- | ---: |
| Fresh context, workspace through title | 3,721 ms |
| File selection through title, then New Game with Skip to control | 1,749 + 749 ms |
| Warm workspace through title | 3,110 ms |
| Warm file selection through title, then Continue to control | 1,798 + 96 ms |
| Flight HUD departure to new objective, Bellspire / home | ~1,228 / 1,105 ms |
| Gate frame dispatch to visible loading layout, Bellspire / home | 33.15 / 26.03 ms |
| Gate frame dispatch to captured loading surface, Bellspire / home | ≤163 / ≤92 ms |

File-open timings use 30–80 ms polling. The files were opened locally. Network transfer, decode and scene preparation were not separately isolated. Both captured images show Land in sight. Those times include capturing the composited surface as a PNG, so both are within the 250 ms budget. Warm control was within five seconds.

In the ten-trip test with the full art, sound, XDB and real transfer scripts, the test driver requested travel at the dock. Median objective times were 1,294 ms out and 1,198 ms back. Each sample retained two workers, two playing loops and 249 listeners. Same-dock heap bytes after collection were 13,204,912 → 14,460,132 on the page, 15,521,876 → 15,472,400 in the container worker and 12,149,936 → 12,289,560 in the backend. This covers ten trips. It does not measure retained GPU allocations or demonstrate a leak-free session of arbitrary duration. Evidence also includes the earlier ten and thirty round trips through the simpler room fixture.

## Repeat the checks

Follow README.md to install, build and run npm test. From the repository root, use the following workspace checks. Install Playwright Chromium first with `npx playwright install chromium` if needed.

```sh
npm test --workspace @softn/game
npm test --workspace @softn/game-editor
npm test --workspace @softn/site
npm test --workspace @softn/container -- --maxWorkers=6
```

For Web checks start the two dev servers from BASELINE.md. Run these commands in examples/game-studio/skybound with Node 24.19.0. WEB overrides the origin of the /web/ server. EDITOR overrides the full /game/ URL. The browser scripts use Playwright and the repository's e2e helper. They write evidence and disposable test fixtures in dist. They never inject test checkpoints into the shipping files.

```sh
npm run build
node tests/rooms.mjs
node tests/prove.mjs
node tools/build.mjs --grey
node tests/walk.mjs Grey-Skybound
npm run walk
node tests/walk.mjs Skybound --manual
node tests/resume.mjs
node tests/interrupt.mjs
node tests/quality.mjs
node tests/focus.mjs
node tests/touch.mjs
node tests/touch-flight.mjs
node tests/audio-smoke.mjs
node tests/audio-smoke.mjs --block
node tests/creator.mjs
node tests/startup.mjs
node tests/cycles.mjs
node tests/cycles.mjs --long
node tests/profile.mjs
```

Set GL2=1 in the environment for the second profile run. In PowerShell use `$env:GL2='1'` then `node tests/profile.mjs`. Set RECORD=1 before npm run walk for dist/Skybound-playthrough.webm. For a labelled integrated run launch the profiler with AMD_GL=1 on Windows with an AMD Vulkan driver. It records the WebGL renderer and fails if it cannot confirm Radeon integrated graphics. Use SCENE=chamber to repeat just the chamber measurement in amd-chamber.json. Set REQUIRE_WEBGPU=1 for tests/quality.mjs to require WebGPU. See tests/graphics.md for draw, offline, loading and full scene soak checks. Tests poll the visible destination objective so a short loading title can pass between samples. A 404 in dev player logs was traced to the workspace's optional /api/apps?sort=trending&perPage=6 directory lookup. The child startup error in interrupted.log is deliberate.

## Remaining validation

1. Repeat the profiles on a midrange desktop at a known refresh rate. Record presentation timing, GPU memory and a frame trace. The heap and loop tests cannot rule out retained graphics resources.
2. Run the normal exported route on a physical touch device. Verify stick plus altitude, backgrounding, resume and the shortest landscape menu. Browser emulation does not test a phone GPU. Verify WebGL 2 on another browser with worker OffscreenCanvas support. The native desktop distribution and OS-level PWA installation remain unverified.
3. Time three first-time players from New Game to the harbour bell, logging each pause at the loom, gates and bells. The 15–20 minute first-play median is unverified. Flight assist can steer the entire course with only throttle input. The timed automation therefore represents an experienced fast route.
4. Use the updated player and SDK together. Compatibility with an older production guest was not assumed.

## Handoff

In the checkout, the release is under examples/game-studio/skybound/dist. The combined archive is Skybound-Release.zip. The following paths are relative to its root.

| File or folder | Contents |
| --- | --- |
| Skybound.softn, Bellspire.softn | Self-contained parent and separately exportable level |
| Skybound-Source.zip | Extract skybound/ into examples/game-studio. projects/ holds both Studio JSONs. assets/ contains reusable prefabs and original audio. src/ contains the hooks, quest, navigation and presentation modules. backend/ contains index.ts and schema.sql. tools/ contains the art, music, build and SDK patch sources. tests/ contains verification scripts. |
| README.md, PLAN.md, BASELINE.md, REPORT.md | Controls, route, build and editor instructions, milestone log, verification and open risks |
| LICENSE, NOTICE, LICENSES.md | Licence and redistribution inventory |
| manifest.json, SHA256SUMS.txt | Export metadata and checksums for the distribution |
| screenshots/ | Exported gameplay, creator edits and small-screen captures |
| evidence/ | Room recordings, run logs, recovery, timing, touch, audio and memory evidence |
| Skybound-playthrough.webm | Uncut silent browser recording of the assisted run |
| Skybound-gameplay.mp4 | 55-second gameplay edit scored separately using the original village, flight, tower and finale recordings |
| Skybound-Compare.html | Standalone drag comparison of eight stages before and after this visual pass |
