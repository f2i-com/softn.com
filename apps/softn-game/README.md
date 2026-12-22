# Game Studio agent simulation

Game Studio can run an opted-in game with manual time in the same isolated ZIPP runtime used by the web player. Ordinary **Play** still starts a rendered game.

## Create a game with a browser agent

Choose **Project menu → Studio agent** or open `/game/?agent=1` in a top-level tab. Explicitly enable WebMCP for a new private design. The agent can test the exported game, adjust its design and repeat. The optional owner review flow sends one completed game to the directory with a generated cover. See [the walkthrough](../../docs/engineering/STUDIO_AGENT.md) and run `npm run test:studio-agent` from the repository root.

Choose **Campaign** or open `/game/?agent=1&mode=campaign` for multiple levels, shared glTF models, JavaScript or TypeScript gameplay and a local API. **Allow private project checkpoints** lets an owner select a server project for source saves and restores. The source ZIP includes optional `STUDIO.md` handoff notes and the original script fragments. The playable export excludes the notes. Run `node --test apps/softn-game/scripts/check-skybound-sources.mjs` for an independent round trip with the actual Skybound and Bellspire projects.

## Skybound and mobile graphics

Open `/game/?example=skybound` to edit Driftwood. On a touch-first device the editor uses WebGL 2 at one pixel per CSS pixel. It skips multisampling, shadow maps, environment lighting, reflected views, post-processing and the extra renderer for asset thumbnails. Automatic animations run at up to 30 frames per second. Edits and camera gestures request a draw immediately.

Mobile **Play** and example previews start the first scene at half the usual width and height in performance mode. That reduces the load before adaptive quality can react. These settings affect the preview copy only. The saved project, desktop view and export keep the authored settings. Scripts can still change effects at runtime and linked levels use their own settings.

### If Chrome blocks WebGL

1. Choose **Software 3D** above the map. If the tab closes during startup, open `/game/?example=skybound&graphics=software` directly. This skips WebGL initialization, including thumbnails. The camera menu also offers **Software 3D** while WebGL is working.
2. Drag to orbit, pinch to zoom and tap a model to select it. Use **Inspector** for edits. The CPU draws the real scene geometry on demand with simple lighting. Textures, custom shaders, transparency, animated skin deformation and interactive transform handles are unavailable. Large scenes may show only part of the geometry because each frame has pixel and triangle limits.
3. The **2D map** shows object origins on X and Z. The list lets you select hidden or overlapping objects. **Retry 3D** requests WebGL again without discarding edits. Save a copy before reloading or closing the tab, especially for large examples that exceed local storage.
4. The material, GLSL and rig dialogs open without their 3D preview. You can still edit and apply. GLSL is compiled later, in **Play**.
5. **Play** needs a working WebGL 2 or WebGPU renderer. For opted-in games, **Project menu → Agent simulation** can run the gameplay without graphics.

**Details** shows the startup stage and browser message. The editor makes at most one automatic low-power retry for a transient graphics failure. If the browser explicitly blocks WebGL, Studio stops requesting new editor contexts until you choose to retry. Switching tabs in Studio preserves the chosen fallback.

After installing Chromium with `npm run e2e:install`, run `npm run test:game-mobile` at the repository root. It launches Skybound in high-density phone emulation, taps **New Game**, checks the first objective and tests rotation and recovery. It covers actual SwiftShader context loss, an injected browser block and a separate Chromium process with GPU acceleration and WebGL disabled. Use a physical Android device to check its driver behavior.

## Try the Sinder example

From the repository root, build the workspace packages and start the editor.

```sh
npm ci
npm run build:packages
npm run dev:game
```

1. Open the printed `/game/` URL. Choose **Project menu → Open project** and select [Sinder.game.json](../../examples/game-studio/sinder/Sinder.game.json).
2. Choose **Project menu → Agent simulation → Start isolated simulation**. Check that the observation shows tick 0 and that Sinder is out of range.
3. Keep **forward** selected and click **Advance** with 60 ticks. The player moves to about −1.975 on Z. Time remains fixed between commands.
4. Click **Interact with sinder**. The public objective list gains `meet_sinder`, and the greeting appears once in the event list. Click **Replay 2** to restart at seed 42 and compare both receipts against their public state hashes.
5. **Save replay** writes a JSON recording with the bundle digest, runtime build, seed, tick rate, commands and hashes. **Stop simulation** discards temporary data. Closing the dialog or hiding the page also stops the preview.
6. Click **Export** to download the playable `.softn`. Open the file in the standard SoftN player and explicitly grant the requested access. The manual **Agent simulation** dialog never registers WebMCP tools. **Studio agent** has its own grant and separate draft.

## Adapt an existing project

Assign a player, then use **Gameplay → Interaction** on a scenery object to set its radius, objective ID, message and optional prerequisite. The player can press **E** in range. The agent sends `game.interact` with the same object's ID as `target`. Both use the game's interaction rules.

In **Project menu → Agent simulation**, select **Enable agent simulation in exports**. This saves `"agent": true` in the editable project. The exporter generates the versioned manifest, fixed public fields and scopes, with a guest adapter in `sdk.js`. Embed all levels before exporting. An external level disables agent support.

One `.softn` file supports both ordinary play and an authorised simulation. Keep your sound clips, embedded levels and Game Studio JavaScript or TypeScript backend in the project. The **Backend** tab's local `/api/` routes work in both modes.

- Regular play uses the usual persistent `game.db`.
- For projects with a backend, the exporter adds `"backend": "temporary"` inside `manifest.agent`. The agent host starts an isolated backend with a fresh database seeded from `backend/schema.sql`. Reset starts over, and closing the session discards the data. Backend projects disable replay comparison.
- Importing an older backend game without that declaration leaves agent simulation disabled. Review the script and enable it in **Agent simulation** before exporting again. Unknown and restricted declarations also remain disabled. Remote backends, server-rendered pages and extra backend environment variables are unsupported for simulation.

Custom scripts can export the usual game hooks or create fresh closures for each run. For example, attach this code in the Script tab.

```js
export function createHooks() {
  let greetings = 0;
  return {
    start() { greetings = 0; },
    interact() { greetings++; },
    publicState() { return { greetings }; }
  };
}
```

Ordinary **Play** and exported games use `createHooks()` too, with agent simulation on or off. When a script exports it, hooks exported by name are ignored.

Keep public state small and free of secrets. Use `game.random()`, `game.time`, `game.after(seconds, callback)` and `game.temporary` for simulation logic. Direct network access and persistent saves are unavailable. External clocks or randomness can invalidate replay. Studio flags common script patterns, but a static scan cannot establish determinism. Linked levels support transfer and reset, with replay comparison disabled. A script that requires graphics readback can declare `export const requires = ['gpu-readback'];` so the headless driver refuses startup. Other supported requirement IDs are `unmanaged-dom` and `collision-data`.

## Repeat the checks

```sh
npm test -w @softn/game-editor
npm run e2e:install
node --test apps/softn-game/scripts/check-agent-preview.mjs
node apps/softn-game/scripts/build-agent-game.mjs
```

The browser check starts an ephemeral local editor, forces graphics failure, exports and reopens Sinder, verifies interaction and replay, checks that reset discards a TypeScript leaderboard entry, transfers to an embedded level and resets home. Expected WebGL errors come from the viewport and the deliberate normal Play attempt. The final command builds `.cache/agent-check/Sinder.softn` through the editor exporter. Pass a local project path and output `.softn` path to build another opted-in project.
