# Browser graphics checks

Run from `examples/game-studio/skybound` after `npm run build`. Use this checkout’s universal player and Playwright Chromium. Start the Web dev server from the repository root with `VITE_PORT=5195`, `VITE_BASE=/web/` and `npm run dev -w @softn/web`. Set `WEB` to another local player origin if needed. Run measurements separately on an otherwise idle machine. Keep the same browser, viewport and graphics adapter for comparisons.

| Command | Default output under dist | What it measures |
| --- | --- | --- |
| `node tests/draws.mjs` | `draws.json` and `draws/` | Blank-tab frame cadence, six real-art scenes, graphics API commands and worker reply latency |
| `node tests/loading.mjs` | `loading/timing.json`, `loading/bellspire.png`, `loading/home.png` | Loading feedback at both final hoops during a normal exported journey |
| `node tests/soak.mjs` | `soak.json` | Ten round trips with the full islands, XDB, animations and music |

Each command uses disposable files. To preserve earlier runs set an individual `LABEL` per command, for example `$env:LABEL='draws-second'` in PowerShell. The loading test copies the release unchanged and adds a browser observer to the keyboard driver in `walk.mjs`. The two synthetic checks use separate test exports.

- **Draws.** Quay, repeating flight and lit chamber run at 1920 × 1080 full on WebGPU and 1280 × 720 performance on WebGL 2. Each window starts after five seconds of warm-up and runs for ten seconds by default. Set `DRAW_MS` to change this. Use `--profiles` to read existing `Profile-*.softn` files from both `profile.mjs` runs. Each draw or indirect draw issued on a GPU render pass or WebGL 2 context counts once, including extra passes. An indirect call may process zero instances. Bundle playback fails the check. Dispatch to reply includes message handling, game work and submission, and excludes GPU completion. Counter overhead makes these samples diagnostic. Use `profile.mjs` separately for the frame budget.
- **Loading.** Inspect both screenshots for visible loading feedback. `capturedMs` starts when the host sends the final hoop animation frame and ends after Chromium returns the composited surface as a PNG. This conservative bound includes readback. Compare against 250 ms only after checking the image. `domMs` ends at visible layout and provides a separate diagnostic.
- **Soak.** A test-only J key calls the game’s normal transfer at each dock. The driver waits for the next objective and the save acknowledgement. It then samples active audio loops, listener and worker counts, and post-collection V8 heaps using DevTools. Travel times include polling. Compare the same island after similar warm-up. Backing buffers are reported separately. These figures do not cover GPU allocations. Set `TRIPS` for a longer run or `GL2=1` to test WebGL 2.

## Offline installation

Build the production Web player from the repository root. Run the following in PowerShell with the same checkout and an existing `dist/Skybound.softn` export.

```powershell
$env:VITE_BASE='/web/'
npm run build -w @softn/web -- --outDir ../../.cache/sky-offline/web
node examples/game-studio/skybound/tests/offline.mjs
node examples/game-studio/skybound/tests/offline-journey.mjs
```

The script starts its own loopback server, installs Skybound via Open file and checks the library card for “Offline ready”. It closes the server, disconnects the disposable Chromium context and opens the library in a new tab through the service worker. Continue restores zero parts. The player collects the quay coil, waits for Saved and opens a second disconnected tab to restore one part. Inspect `dist/offline.json` and `dist/offline-*.png`. The test leaves the system browser, network settings and OS shortcuts untouched.

The second command starts a separate installation and disconnects before New Game. It runs the keyboard route in `walk.mjs` through both flights and Explore, then opens a new offline tab to check that Continue preserves the completed route. See `dist/offline-walk.json` and `dist/offline-walk-*.png`. Both checks use an unmodified copy of the current exported game.
