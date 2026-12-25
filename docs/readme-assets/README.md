# README screenshots

Direct screenshots of the real SoftN Agent, Builder, Game Studio and Runtime, and
frames of the example games. No picture is retouched or composited.

## Example games and Game Studio

The games are the ones in [`examples/game-studio`](../../examples/game-studio). They play
themselves behind their titles. Each picture is one frame of the game's own canvas, cut to
the part that moves.

| Asset | Pixels | View |
| :---- | :----- | :--- |
| `game-offshore.jpg`, `game-snowcap-sprint.jpg`, `game-dune-rally.jpg`, `game-skyport.jpg`, `game-tilt-garden.jpg`, `game-motor-works.jpg`, `game-cargo-drop.jpg` | 1120 × 630 | A frame of the game, packed as it is for the website. |
| `game-studio.jpg` | 2160 × 1350 | Game Studio with Maple Shrine, the scene it opens with. |
| `game-studio-skyport.jpg` | 2160 × 1350 | Game Studio with Skyport from its examples. |

Reproduce with a build that has the examples in it. The games are drawn on the graphics
card, and the script takes the frames at fixed seconds, so no two runs give quite the same:

```sh
npm run build:site -- --with-demos
node scripts/dev/serve-topology.mjs --root dist --port 1420
SOFTN_E2E_URL=http://127.0.0.1:1420 node docs/readme-assets/capture-games.mjs
```

Names after the command take only those pictures: `Offshore`, `studio`. `CAPTURE_TO` puts
them in another folder.

## Full-stack browser sandbox (`Order Desk`)

Captured from a self-contained full-stack PHP 8 + SQLite 3 v2 Web Container
running inside SoftN Agent completely in the browser (no backend server):

| Asset | Pixels | View |
| :---- | :----- | :--- |
| `fullstack-preview.jpg` | 2160 × 1380 | Preview running `Order Desk` live on PHP 8.4 (ZIPP WASM) + XDB SQLite 3 after submitting a real `POST /api/orders` record, with the project tree open on the left. |
| `fullstack-backend-code.jpg` | 2160 × 1380 | Code view showing `backend/index.php` (`new PDO('sqlite:app.db')`) alongside the frontend and schema files. |
| `fullstack-sqlite-data.jpg` | 2160 × 1380 | Data view with the `orders` table (`Browse`, `Structure`, `Add a row`, `SQL`, `Write to SQL file`, `Download .db`). |

Reproduce after `npm run build:site` (serves `dist/` directly, or set `STUDIO_URL`):

```sh
node docs/readme-assets/capture-fullstack.mjs
```

## Classic `.ui` + `.logic` (`Fieldnotes`)

Captured from [Fieldnotes](../../examples/fieldnotes), using the checked-in
[bundle](../../apps/softn-site/public/examples/Fieldnotes.softn). Its `.ui` is
rendered by SoftN and its `.logic` runs on ZIPP.

| Asset | Pixels | View |
| :---- | :----- | :--- |
| `builder-preview.jpg` | 2160 × 1500 | Builder Preview, Fieldnotes in light mode with an unfinished task in the form. |
| `builder-data.jpg` | 2160 × 1500 | Builder Data, the task collection's schema and five sample records. |
| `app-dark.jpg` | 2160 × 1500 | The same bundle running in Runtime in dark mode. |
| `app-mobile.jpg` | 585 × 1266 | Runtime at 390 × 844 CSS pixels, dark mode, with the runtime bar hidden using its own control. |

## Reproduce

Build the shared packages and start the local site with `npm run dev`, then run
from the repository root:

```sh
node docs/readme-assets/capture.mjs
```

`BUILDER_URL` and `RUNTIME_URL` override the default addresses at
`http://localhost:1420/builder/` and `http://localhost:1420/web/`.

The script opens a fresh Playwright Chromium context, uses the actual checked-in
bundle and captures the visible page at device scale factor 1.5. It waits for
loaded fonts, the real app and the import notice to disappear. Images are JPEG
at quality 90, with animations disabled. No image is retouched or composited.

The capture also checks actual task creation/completion, updated totals,
preview isolation from exported seed records, the dark palette and mobile
overflow. All five starting tasks are fictional examples from
[`build.mjs`](../../examples/fieldnotes/build.mjs). The unfinished draft and test
tasks exist only in disposable browser storage. No account, AI provider or
connected FormLogic/OAIY session is used.

Refresh these images when Fieldnotes or the workspaces change. The screenshots
illustrate the app's real layout; its interactive source remains available in
the bundle and example directory.
