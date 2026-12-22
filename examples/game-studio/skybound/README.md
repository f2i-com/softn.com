# Skybound — The Shattered Isles

A courier, a grounded airship and a black cat named Sinder have one afternoon to bring the supply route back to Driftwood Quay. No countdown. One local journal.

## Play

Open **Skybound.softn** in the updated SoftN universal player using **Open file**. The parent already contains Bellspire. For a side-by-side view of the original and revised graphics, open Skybound-Compare.html from the complete release in your browser and choose Compare. Opening **Bellspire.softn** alone starts a session-only dungeon visit with a repaired ship and chart. Use the parent for the full journey and persistence.

Use this repository with the accompanying SDK, Game Studio and container changes. Game Studio needs WebGL 2. Play needs workers and OffscreenCanvas. Use localhost or HTTPS for WebGPU. F3 shows the active renderer, effect quality and resolution scale. For a slower machine enable Low detail in Settings. This omits the west light’s full moving shadow, reduces ground cover and chamber lighting, and disables supersampling, bloom and propeller wash. Studio also exposes Play resolution, renderer and effects in Scene settings → Environment.

### Controls

| Action | Keyboard and mouse | Gamepad | Touch |
| --- | --- | --- | --- |
| Move, run, jump | WASD or arrows, Shift, Space | Left stick, a shoulder button, A | Stick, Run, Jump |
| Look, face north | Click the scene and move the mouse, F | Right stick, press it | Drag on the right, North |
| Use, advance, skip | E or click the prompt | X | Use or tap the prompt |
| Ask Sinder, journal | Q, C | Y, View | Cat, Chart |
| Pause, settings | P then O. Escape backs out in the player | Start, then Settings | Pause then Settings |
| Menus | The letter on the button, or click | D-pad or left stick, A chooses, B goes back | Tap |
| Flight | W/S throttle, A/D yaw, Space/Shift climb/dive | Left stick, A climbs, a shoulder button dives | Stick, Rise, Dive |
| Reset flight | E | X | Reset |
| Coordinates, restart, statistics | N, R, F3 | Use pause for journey options | Use pause for journey options |

The scene holds the mouse until Escape, which also opens the pause. A menu gives the mouse back and takes it again when it closes. Where a browser does not lend it, drag the scene to look. Hints name the buttons of what was used last. On a PlayStation controller A, B, X and Y are Cross, Circle, Square and Triangle, and View is Share.

In editor Play, Escape may stop preview. Use P there. Release movement keys after boarding. The ship coasts to cruise speed. Flight assistance is on by default. Turn it off in Settings for direct steering. Reset preserves crossed hoops. Settings also control master, music and effects volume, optional captions, contrast, motion and touch buttons.

**Saving.** Wait for Saved before closing. Continue loads a safe checkpoint. In-flight reload returns to the departure dock. Only completed flights count towards the ending time. Retry failed writes or explicitly choose Session only. Pause → New Game → Replace save resets progress. Editor test data is separate from an installation. Do not clear site data if you want to keep the journal.

### Route and solution

1. Talk to Mara. Collect the two coils beside the quay trolley and behind the mill, and the sail patch at the orange loom, in any order. Tavi’s practice bell calls Sinder to the patch. Q points towards an outstanding objective.
2. Repair at the tool case under the stern. Oren and the wheel are on the port side. Talk to Oren or board to receive the chart. Fly through three hoops. Steer towards the next marker and adjust altitude.
3. Cross the bridge on Bellspire. The side overlook leads to the sky ray. Play the practice bell or read the chart. Ring **Arch → Feather → Sun**. A wrong note clears only the current tune. Climb the completed stairs and turn the lens.
4. Return to the wheel on the landing shelf. Cross two hoops. Meet the villagers again and ring the harbour bell. Explore or open Credits. Continue after completion resumes exploration.

## Reproduce

Base revision `868b714a8d30797d15f477c03fd646d613619776`, SoftN 0.0.61, Node 24.19.0 as pinned by the repository. Run from the SoftN checkout containing these changes. When starting with the creator ZIP, extract its skybound directory into examples/game-studio. For a clean copy of the pinned base without these SDK changes, apply the included engine patch once from repository root with `git apply examples/game-studio/skybound/tools/softn-sdk.patch` before building. The patch covers engine features required by the game. The selector and website are part of the full repository changes.

```sh
npm ci
npm run build:packages
cd examples/game-studio/skybound
npm test
npm run build
```

The test command type-checks the game and runs the Node tests. Build uses esbuild for the hooks and handler, Studio’s real Vite virtual guest, validateProject and bundleGame. It exports Bellspire first, embeds its bytes under levels/bellspire.softn, verifies equality, writes both editable files and manifest.json, and generates dist/Skybound.softn, dist/Bellspire.softn and dist/Skybound-Source.zip. No Blender or remote assets are required. Optional audio regeneration uses `node tools/compose.mjs` and FFmpeg with libmp3lame before fresh authoring.

### Play and test the same campaign

The regular **Skybound.softn** export supports both rendered play and an authorised, isolated simulation. Both editable projects opt in with `agent: true`. The parent contains Bellspire, the sound banks and the local TypeScript ZIPP journal. Normal play uses the persistent journal. Keep your previous bundle if you have a save there. A player that identifies installations by bundle digest can give a rebuilt archive a fresh journal.

The parent manifest declares `agent.mode` as `headless` and `agent.backend` as `temporary`. In a granted simulation, the game starts at a new journey, skips the title screen and keeps checkpoints in memory. Its `createHooks()` uses the same navigation, interactions, puzzles and flight rules as rendered play. It does not read or write the player's journal.

For a local test build, run these commands from the repository root after `npm run build:packages`.

```sh
node examples/game-studio/skybound/tools/agent.mjs
node --test examples/game-studio/skybound/tests/agent.test.mjs
```

The compatibility command `tools/agent.mjs` uses the regular campaign assembler. It writes both archives, project copies and their build manifest under `.cache/agent-check/`. Pass a separate output directory as its first argument to keep builds apart. Your authoring files and `dist/` stay untouched.

Open **Skybound.softn** in the player's agent mode. Grant observe, act, simulate and reset, then start the isolated simulation. The opening cinematic offers `game.interact` with target `skip`. Use `sinder` for the same hint as **Q**. A 54-tick right movement followed by 100 forward ticks reaches Mara at approximately [4.05, 2, 6.50]. Interact with `mara`, then `continue`. Moving right for 103 ticks then forward for 40 more reaches `repair_coil_a`. Interact to collect it. Observe `publicState.parts` and reset with seed 42.

The Node tests also complete the round trip through Bellspire using the SDK's level callbacks. For a browser check, install Playwright Chromium and start SoftN Web with `npm run dev -w @softn/web` on port 1420 or set `WEB` to its origin. Run `node examples/game-studio/skybound/tests/agent.mjs` to drive the player panel through the first pickup and reset with GPU access disabled. Repeat with `--journal` to allow software rendering in a separate page of the same browser. This verifies that the isolated run leaves the human journal empty and that New Game saves and Continue works after reopening. Either check accepts an explicit path to the full archive. These are local browser tests and do not exercise an external AI client.

### Edit

Start `npm run dev:game` from repository root. Use Project menu → Open project or the bundled Skybound and Bellspire examples. Save a local copy with Ctrl+S. The projects can exceed browser autosave quotas. Keep the two JSONs together.

- Move a bell with the inspector and export Bellspire. In Driftwood open Scene settings → Linked levels. Replace bellspire with the new child and leave Show Levels menu off. Save the parent and export. Replacing the separate file alone leaves the old embedded island in place.
- The JSONs own transforms, scene settings, materials, prefabs, animations and audio. Keep IDs stable. Lighting and model edits survive normal builds. The standard build replaces gameplay hooks from src/game.ts, the root backend from backend/index.ts and schema.sql, and the home link. Port any edits made to generated hooks or backend in Studio into their TypeScript sources first. Direct Studio export preserves Studio edits.
- **npm run author regenerates both projects and prefabs from scratch.** Use only in a disposable copy or after backing up edits. tools/paint.ts creates vertex-painted glTF geometry, tools/actors.ts rigs characters and props, and tools/world.ts, scenic.ts, ornament.ts, isles.ts and shots.ts assemble the islands. tools/skylight.ts generates the HDR panoramas and cloud meshes. Studio’s Lens and colour panel now has an opt-in Supersampling control. All resolution and memory limits still apply. src/ground.ts defines walkable slopes shared with the controller. Update it alongside structural changes to terrain. Import reusable .prefab.json files from assets in the prefab library.
- To extend the campaign, create a new project with one Player, export it and register another lowercase ID on the home project. Extend the assembler’s link list, allowed checkpoint pairs and transfer rules, then add an authored gateway and an arrival handler. The root supplies the SDK, permissions and database. Never embed home in a child.

### QA and distribution

See REPORT.md for measured results and commands, PLAN.md for the milestone record and LICENSES.md for redistribution. The local showcase uses /#game-skybound, /game/?example=skybound and /game/?example=bellspire. The site build produces /examples/Skybound.softn and /examples/Skybound-Source.zip. Build and inspect locally before any separate publishing decision.

The editable ZIP is built by npm run build. The optional distribution step `node tools/release.mjs` packages both exports, the creator ZIP and reviewed media. It expects the evidence/, screenshots/ and the two videos and comparison HTML from the distribution under dist/. The optional tools/reel.mjs edit uses FFmpeg with the recorded release playthrough. Adjust the cut times before using another recording. tools/compare.mjs needs the previous screenshots under dist/first/screenshots/ and the latest in dist/. Replace those captures when preparing a new release. The script checks both export hashes, the embedded child, the source ZIP and each entry after packing.
