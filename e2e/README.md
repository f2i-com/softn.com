# Browser gates

Run these browser journeys after changing the editors, app hand-off or site.
They cover the built deployment in Chromium, Firefox and WebKit, with additional
phone and zoom checks. Every release tag runs the Chromium gate
(`.github/workflows/release.yml`) unless it is left out on purpose, and the whole
matrix runs every night (`.github/workflows/nightly.yml`). A release whose ZIPP or
XDB is not the one before's also has to pass the tests marked `@engines`, on the
packaged website, whatever else is left out.

```sh
npm run build:packages
SOFTN_WITH_DEMOS=1 npm run build:site
npm run e2e:install          # Chromium, once
npm run e2e                  # the smoke gate: Chromium, ~10 s
npm run e2e:install:matrix   # Firefox and WebKit, once
npm run e2e:matrix           # every engine, mobile widths, 200 % zoom
npm run e2e:engines          # apps' data on ZIPP and XDB: what changed engines have to pass
```

A test in that last suite says what it covers in an annotation, and
`scripts/checks/playwright-report.mjs` has the list of what has to be covered. It
reads Playwright's JSON report (`SOFTN_E2E_JSON=<file>`; in CI `e2e/results.json`)
and fails when a point is not covered, a project ran nothing, or a test of that
suite was skipped:

```sh
SOFTN_E2E_JSON=run.json npm run e2e:engines
node scripts/checks/playwright-report.mjs run.json --projects chromium --covers engines
```

A test that plays a game, or draws a 3D scene, asks `needs3D` (`e2e/helpers/graphics.ts`)
whether this browser can, and is left out with the reason where it cannot. Playwright's
WebKit draws no 3D in a worker, so it plays no games. Firefox needs a screen for WebGL, and
a sound output for Web Audio; on a server, `xvfb-run` and a PulseAudio null sink are enough,
as the nightly run has them. `SOFTN_E2E_3D=required` makes a browser without 3D a failure
instead, so that a machine without graphics does not pass by playing nothing.

To run it on a release's own website, unpack `softn-website-<tag>.zip` and set
`SOFTN_TOPOLOGY_ROOT=<folder>` and `SOFTN_TOPOLOGY_WITHOUT_DEMOS=1`.

`scripts/dev/serve-topology.mjs` serves the built `dist/` as one origin — site,
runtime, Studio, Builder and the directory API on a disposable data dir —
and the specs run against it. Traces and per-page console output land in
`e2e/test-results/` on failure.

To point the specs at a server that is already running, set `SOFTN_E2E_URL`;
nothing is started then. The quick smoke specs — Python logic in the runtime,
the undeclared-torch refusal, `/docs/` and its 404, Studio's first visit and the
product bar at 390 px — also pass against `npm run dev`:

```sh
SOFTN_E2E_URL=http://localhost:1420 npx playwright test -c e2e/playwright.config.ts --project=chromium   e2e/tests/python-runtime.spec.ts e2e/tests/docs-and-bar.spec.ts e2e/tests/studio-onboarding.spec.ts
```

The other journeys expect the built site's seeded directory. A new spec file
runs only once its name is added to `desktopSpecs` (or a mobile/zoom pattern)
in `playwright.config.ts`.

If the development API already uses port 1425, set `SOFTN_E2E_PORT=1430` for the
test run. In PowerShell, use `$env:SOFTN_E2E_PORT='1430'` before
`npm run e2e:matrix`.

The Builder export tests also exercise dragging an ER connection, linking a
record, changing cardinality, exporting and reopening the app, and removing
relationships without deleting their fields or data. Directory checks cover
search sort persistence, removable filters and narrow-screen controls.
