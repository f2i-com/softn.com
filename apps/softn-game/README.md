# Game Studio agent simulation

Game Studio can run an opted-in game with manual time in the same isolated ZIPP runtime used by the web player. Ordinary **Play** still starts a rendered game. The 3D editor uses WebGL 2. On a phone, the editor requests a smaller drawing buffer at one pixel per CSS pixel and skips multisampling and the separate 3D thumbnail renderer. The editor tries one fresh, low-power context with shadows off if graphics startup or drawing fails or the graphics context is lost.

## If a phone cannot start 3D

1. Open **Details** for the startup stage and any reason the browser provided. A scene setup exception can occur even with working WebGL.
2. Use the **2D map** to tap an object or choose it from the list. Its coordinates and selection come from the current project. Switch to **Inspector** to edit it. The list includes hidden and overlapping objects. Save a copy or export as usual.
3. Close other graphics-heavy tabs and choose **Retry 3D**. This keeps the current edits. If the browser still denies WebGL 2, use the map and the project menu. For opted-in games, **Agent simulation** can exercise gameplay without graphics.

The map plots object origins on X and Z. Meshes, lighting, surface tools and rendered **Play** need working graphics. To report a persistent failure, include the phone model, Chrome version, the text under Details and whether it happens in the starter scene. No project or device details are uploaded automatically.

After installing Chromium with `npm run e2e:install`, run `npm run test:game-mobile` at the repository root. This uses touch and high-density viewport emulation, real software WebGL 2 context loss and injected context denials. Verify again on the target Android device for hardware and driver behavior.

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
6. Click **Export** to download the playable `.softn`. Open the file in the standard SoftN player and explicitly grant the requested access. Studio previews never register WebMCP tools.

## Adapt an existing project

Assign a player, then use **Gameplay → Interaction** on a scenery object to set its radius, objective ID, message and optional prerequisite. The player can press **E** in range. The agent sends `game.interact` with the same object's ID as `target`. Both use the game's interaction rules.

In **Project menu → Agent simulation**, select **Enable agent simulation in exports**. This saves `"agent": true` in the editable project. The exporter generates the versioned manifest, fixed public fields and scopes, with a guest adapter in `sdk.js`. An unknown version or restricted manifest will not silently regain permissions on import. Build an offline, backend-free project with embedded levels for the preview.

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

Keep public state small and free of secrets. Use `game.random()`, `game.time`, `game.after(seconds, callback)` and `game.temporary` for simulation logic. Direct network access and persistent saves are unavailable. External clocks or randomness can invalidate replay. Studio flags common script patterns, but a static scan cannot establish determinism. Linked levels support transfer and reset, with replay comparison disabled. A script that requires graphics readback can declare `export const requires = ['gpu-readback'];` so the headless driver refuses startup. Other supported requirement IDs are `unmanaged-dom` and `collision-data`.

## Repeat the checks

```sh
npm test -w @softn/game-editor
npm run e2e:install
node --test apps/softn-game/scripts/check-agent-preview.mjs
node apps/softn-game/scripts/build-agent-game.mjs
```

The browser check starts an ephemeral local editor, forces graphics failure, exports and reopens Sinder, verifies interaction and replay, transfers to an embedded level and resets home. Expected WebGL errors come from the viewport and the deliberate normal Play attempt. The final command builds `.cache/agent-check/Sinder.softn` through the editor exporter. Pass a local project path and output `.softn` path to build another opted-in project.
