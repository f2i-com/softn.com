# SoftN Stream

Run a private `.softn` file locally or on an isolated host behind an HTTPS proxy.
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
| `--transport` | auto | Local `auto`, `jpeg` or `webrtc`. Public `jpeg` (default) or `https` |
| `--public-origin` | None | Exact public HTTPS origin without a trailing slash |
| `--socket` | None | Absolute private Unix socket path, required with `--public-origin` |
| `--per-ip` | 1 | Concurrent public sessions per IPv4 address or IPv6 /64 |

### Using a landing page

With `--site`, the home page lives at `/` and the viewer at `/demo/`.
Use an ordinary link or create an iframe on demand. Remove the iframe when the
visitor closes it. To let a same-origin dialog use the player's close button,
place the iframe directly inside the dialog and give it the `data-softn-dialog`
attribute. Set `allow="fullscreen"` and `allowfullscreen` on the iframe. The player marks the frame with `data-streaming` once attached.

```html
<a href="/demo/?view=dispatch">Try dispatch</a>
```

Only `index.html`, `site.js`, `site.css`, `styles.css`, `robots.txt`,
`sitemap.xml` and image or font files under `assets/` (WebP, PNG, SVG, JPG,
ICO and WOFF2) are eligible for serving. Review those public files before
use. The host always owns `/demo/`, even if the directory includes a legacy
downloadable demo. Keep archives outside the site directory.

## Public hosting

Local mode listens only on `127.0.0.1`. To host a demo on a Linux server, use a
dedicated HTTPS origin, a TLS reverse proxy and a private Unix socket. The public
mode has no TCP listener. The proxy serves the landing page and routes only
`/demo/` to the worker. A typical worker command inside the sandbox is

```sh
node apps/softn-stream/server.mjs --app /opt/private/app.softn \
  --public-origin https://demo.example.com --socket /run/softn/stream.sock \
  --transport https --sessions 2 --per-ip 1 --idle 120 --lifetime 600 --fps 12
```

- Set the proxy to preserve the original Host and Origin. **Overwrite**
  `X-Forwarded-Proto` with `https` on TLS requests and `X-SoftN-Client-IP`
  with a single verified client IP. Trust visitor IP headers only from a
  verified upstream. A gateway using one shared address shares its limits.
  Make the socket directory writable by the worker and traversable by the proxy
  group with the setgid bit. The worker sets socket permissions to 0660.
- Keep all player requests on that HTTPS origin. Preserve cookies, custom
  `X-SoftN-*` player headers, POST bodies up to 8192 bytes and query parameters.
  Disable proxy caching. Exclude headers, cookies and bodies from request logs.
  A same-origin POST grants one 20-second HttpOnly Secure cookie. Each grant
  can start one session from the same client address. Apply upstream traffic
  limits as well. This is an anonymous demo, not an authentication service.
- A host that is only full answers `Retry-After: 1`. The player asks again for up
  to eight seconds, so a reload gets its place back once the last session has
  closed. Past the start limits the answer is `Retry-After: 15`, and the player
  says at once that the host is busy.
- The default public transport sends JPEG over WSS and requires WebSocket
  upgrades on `/demo/stream`. For gateways that remove upgrades, use
  `--transport https`. The player then makes one outstanding HTTPS frame
  request, submits ordered input batches and closes its temporary channel
  on exit. The channel reference stays in memory and request headers.
  A lost client expires after 20 seconds without a frame request. With HTTPS
  polling, browsers that support VP8 via [WebCodecs](https://developer.mozilla.org/en-US/docs/Web/API/VideoDecoder)
  can receive compressed frames at up to 24 fps. The host uses a separate
  encoder context. No SDP, peer connection or guest content is sent to it
  beyond the viewport image. An unavailable encoder or decoder falls back to
  JPEG in the same session. JPEG tops out at 15 fps. Both public modes limit
  media to about 6 Mbit/s per viewer and disable WebRTC. Never provide direct
  guest or debugging ports.

### Container build

Build the runtime as in Quick start. From the repository root, create a new
empty directory and stage the pinned runtime and host files only.

```sh
mkdir stream-host
node --input-type=module -e "import { stageHost } from './apps/softn-stream/deploy/stage.mjs'; await stageHost('stream-host')"
docker build -t softn-stream ./stream-host
```

The image supplies the socket and app paths from the example. Pass the
remaining flags as container arguments. Mount a trusted, self-contained
guest read-only at `/opt/private/app.softn` and a dedicated writable socket
directory at `/run/softn`. Keep the archive outside the build context and
all web roots. Run one worker per socket directory. Use an unused non-root
UID/GID, a read-only root filesystem, `--network none`, `--init`, a writable
temporary filesystem for Chromium profiles and OS limits on CPU, memory,
processes, shared memory and log size. Drop capabilities, allow only
`SYS_CHROOT` for the sandbox, set `no-new-privileges` and apply the supplied
[Playwright seccomp profile](https://github.com/microsoft/playwright/blob/v1.63.0/utils/docker/seccomp_profile.json)
from `deploy/seccomp_profile.json`. Keep the pinned Playwright image and
package versions aligned when patching. See [Playwright's container guidance](https://playwright.dev/docs/docker).

Check the player through the public hostname, interact with the guest and
verify a fresh state after closing. Confirm requests for the archive, runtime
and backend return 404. Monitor concurrency, memory, egress and rejected starts.
The admission counters are per worker and reset when it restarts.

## Session and privacy boundaries

- A fresh profile runs the guest with worker isolation and ephemeral storage.
  The shell, archive and runtime load through an intercepted, internal
  `https://guest.invalid/` origin. There is no guest HTTP listener. A separate
  encoder context sees just rasterised frames. Only the guest viewport is captured.
- The local control WebSocket accepts the loopback viewer origin. It carries signalling,
  bounded pointer, scrolling and text input, and JPEG frames until WebRTC plays.
  There is no arbitrary file, URL, browser command or console interface.
  Simultaneous sessions, starts per minute, input rate and frame size are limited.
- Input that waits for the guest is joined: pointer moves to the latest one, and
  scrolling to one step of the same length. A viewer sends at most about 80 moves
  and scrolls a second on any screen. One that sends more than 140 messages a
  second for longer than a moment, or 40 that cannot be joined, is disconnected.
- The host denies external guest requests, file selection, downloads, popups,
  nested apps and clipboard forwarding. Use self-contained apps supported by
  the installed browser runtime. Native integrations, extension runtimes and
  permission-dependent workflows may be unavailable. Audio, OS dialogs and
  multi-touch gestures are outside the player. The local viewport scales
  to fit. Public viewers can rotate or resize and enter fullscreen without
  restarting the guest. A shared scale keeps the guest within 1600×1080
  and 1.45 million pixels. Select the top handle for fullscreen controls
  or press Escape. If browser fullscreen is unavailable the player uses
  the available page area.
- Everything an app displays can be read or recorded. Use sample data and
  limited demo accounts. Review diagnostics, settings and screens that display
  secrets. Streaming cannot protect files separately published via Git, another
  web server or a static archive.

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
