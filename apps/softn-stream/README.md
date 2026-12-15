# SoftN Stream

Run a private `.softn` file on this machine and interact with it from a browser.
Each viewer gets a fresh, sandboxed Chromium process running the SoftN container.
The viewer receives a small player, session metadata and a picture of the guest
viewport. The app archive, runtime, app DOM, database and source stay on the host.

## Quick start

From the SoftN repository root with Node 24.19 or later, prepare a fresh checkout once.

```sh
npm ci
npm run build:container
npx playwright install chromium
```

Choose a trusted local app. For example, with the showcase bundles built, run

```sh
npm run stream -- --app examples/container-showcase/bundles/compiled-kanban.softn --title "Kanban"
```

Open [the viewer](http://127.0.0.1:5190/). Use the exact IP and port printed by
the host. Click inside the picture to send input. The full-screen control expands
the player. **End session** discards the guest, and **Start a new session** starts
over. Ctrl+C in the terminal stops the server and its sessions. Run a second
host on a different port for a different archive.

### Command options

| Option | Default | Meaning |
| --- | --- | --- |
| `--app` | Required | Local path to the private archive, selected at startup |
| `--title` | SoftN | Public viewer title |
| `--port` | 5190 | IPv4 loopback port, or 0 for an available port |
| `--site` | None | Directory containing an optional public home page |
| `--path` | Manifest entry | Virtual route inside the app, such as `/?embed=1` |
| `--views` | None | Comma-separated allowed `view` values for links into the app |
| `--sessions` | 2 | Maximum simultaneous Chromium sessions, from 1 to 16 |
| `--idle` | 300 | Seconds without input before automatic disposal |
| `--lifetime` | 900 | Maximum session age in seconds, including startup |
| `--fps` | 20 | Maximum frame delivery rate, from 1 to 30 |
| `--transport` | auto | WebRTC with JPEG preview and fallback, or force `jpeg` or `webrtc` |

### Using a landing page

With `--site`, the home page lives at `/` and the viewer at `/demo/`.
Use an ordinary link or create an iframe on demand. Remove the iframe when the
visitor closes it. To let a same-origin dialog use the player's close button,
place the iframe directly inside the dialog and give it the `data-softn-dialog`
attribute. The player marks the frame with `data-streaming` once attached.

```html
<a href="/demo/?view=dispatch">Try dispatch</a>
```

Only `index.html`, `site.js`, `site.css`, `styles.css`, `robots.txt`,
`sitemap.xml` and image or font files under `assets/` (WebP, PNG, SVG, JPG,
ICO and WOFF2) are eligible for serving. Review those public files before
use. The host always owns `/demo/`, even if the directory includes a legacy
downloadable demo. Keep archives outside the site directory.

## Session and privacy boundaries

- A fresh profile runs the guest with worker isolation and ephemeral storage.
  The shell, archive and runtime load through an intercepted, internal
  `https://guest.invalid/` origin. There is no guest HTTP listener. A separate
  encoder context sees just rasterised frames. Only the guest viewport is captured.
- The control WebSocket accepts the local viewer origin. It carries signalling,
  bounded pointer, scrolling and text input, and JPEG frames until WebRTC plays.
  There is no arbitrary file, URL, browser command or console interface.
  Simultaneous sessions, starts per minute, input rate and frame size are limited.
- The host denies external guest requests, file selection, downloads, popups,
  nested apps and clipboard forwarding. Use self-contained apps supported by
  the installed browser runtime. Native integrations, extension runtimes and
  permission-dependent workflows may be unavailable. Audio, OS dialogs and
  multi-touch gestures are outside the player. The viewport is chosen at launch
  and scales to fit if resized.
- Everything an app displays can be read or recorded. Use sample data and
  limited demo accounts. Review diagnostics, settings and screens that display
  secrets. Streaming cannot protect files separately published via Git, another
  web server or a static archive.
- This is a local host for operator-selected apps. It binds only to
  `127.0.0.1` and uses direct WebRTC without a relay. Keep it local. A public
  service needs a server that can run Node and Chromium, HTTPS/WSS and origin
  configuration, admission and abuse controls, restricted outbound traffic,
  isolated workers with OS-level CPU and memory limits, and a media connectivity
  plan. The Chromium JavaScript heap setting is not a total process memory limit.

## Tests

Run `npm run test:stream` for routing, session limits, input validation and
guest isolation checks. To include real Chromium sessions, build the runtime
and install Chromium first, then run in PowerShell

```powershell
$env:SOFTN_STREAM_LIVE = '1'
npm run test:stream
```

The live check generates a temporary app, sends a click through the streaming
protocol, verifies the picture changes and checks independent concurrent sessions.
For a manual WebRTC check, open the viewer, wait for **WebRTC** in the toolbar,
interact with the app, end the session and reopen it.
