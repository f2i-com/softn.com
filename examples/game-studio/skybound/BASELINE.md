### Editor and universal player baseline

At commit 868b714a, Node v24.19.0, Playwright Chromium 153.0.8010.12, 1280 × 800 headless, WebGL 2 fallback (SwiftShader), the following passed in local Game Studio Play and again after downloading each unchanged export and opening it via SoftN Web’s Open file picker.

- Maple Shrine spawned with 0 / 5, holding W collected the first token.
- Wildlight Trail had the embedded ridge link in Scene settings. Holding W collected 4 / 4. Space opened Wildlight Ridge at 0 / 4 with 4 lights. W collected 4 / 4. Space returned to Trail at 0 / 4 with 8 lights.
- F3 showed active terrain streaming with nine tiles. No WebGPU adapter was selected in this baseline run.

To repeat, run npm run dev:game with VITE_PORT=5173 and npm run dev -w @softn/web with VITE_PORT=5195 and VITE_BASE=/web/ in separate terminals. Start Maple Shrine in /game/, play, stop and export. Repeat with Project menu → Wildlight Trail. In /web/ use Open file to repeat each run. Automation followed e2e/tests/game-studio-levels.spec.ts and e2e/helpers/container.ts. Dev-server runs exercised gameplay and opening the downloaded archive. Offline installation requires a built site with a service worker.
