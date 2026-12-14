# ZIPP runtime review and Builder integration

Reviewed 14 December 2026 against the local sibling checkouts and the signed
`zipp-extensions` registry at sequence 18. The runtime versions below are
the pinned releases. Later local work in the Flash and iOS trees is separate.

## What works today

| Pack | Tested in the universal player | Limit to keep visible |
| --- | --- | --- |
| zipp-dotnet 0.0.3 | VB.NET Order Calc opened a WinForms UI. Budget Studio opened in the desktop and mobile hub. | Use compatible managed assemblies. Unsupported APIs and native dependencies can prevent launch. |
| zipp-flash 0.0.4 | Brick Breaker rendered in a worker-backed canvas. | Use SWF for output from the authoring editor. |
| zipp-android 0.0.3 | Notes & SQLite rendered and responded to taps. | Text entry and saved state need work. Raw DEX and JAR files are inspection-only in this adapter. |
| zipp-ios 0.0.3 | UIKit Counter and the hub's Focus Pulse launched after confirmation. | Experimental subset for authorised, unencrypted ARM64 apps. |

The combined website stages the verified packs by default. In the browser
each standalone example requested its own pack. Fieldnotes requested none.
The public core archive and the library build still exclude proprietary packs
by default. See [installation and profiles](ZIPP_EXTENSIONS.md).

## Remaining defects

### Prioritise data integrity and accurate exports

1. **Android state and input.** In `AndroidNotes.softn`, check another task,
   reload, and observe the completed count return from two to one. Type a
   task and press Add. The placeholder remains. The adapter implements
   `dispatch({type: "text", ...})` and snapshot methods, but its canvas binds
   pointer and wheel input only. SoftN's session API exposes snapshots without
   automatically checkpointing them. Use the focused EditText and snapshot
   handling in `zipp-android/web/app.js` as a reference. Wire text composition,
   save after changes while the worker is alive, and restore before starting.
   Scope checkpoints to the host's app identity and storage namespace. Honour
   disabled persistence, clearing app data and quota failures. Test a second
   app with the same display name for isolation.
2. **MQVB export freshness.** In `mqvb.com/src/app/App.tsx`, Run checks the
   project revision, but Export can reuse an older `builtArtifact`. Tie every
   build to both the project and revision. Edit after a build and check that
   the exported counter reflects the edit. In `src/storage/archive.ts`, a
   missing worker or vendor manifest can still produce an archive. A simulated
   404 produced an app missing the worker with no bundle validation errors.
   Fail a standalone export if a required asset is missing. Guard storage
   access in `src/integrations/hostAdapter.ts` for restricted browser contexts.
3. **Flash state.** In `zipp-flash/web/adapters/softn-adapter.js`, importing
   a snapshot before `load` can store it under the wrong key. The first frame
   then sees empty data. The import also writes to local storage when
   `storage.persist` is false. Keep pending state in memory until the movie
   path is known. Test both transient sessions and two distinct movies.

### Fix adapter compatibility in the next signed packs

- **Flash formats and frame timing.** Compiling a movie with
  `compileSwfToZbc` produces ZBC2. The engine loads that movie via `loadSwf`,
  but the adapter and SoftN's `runtimes/sniff.ts` recognise ZBC1 only.
  Update signature recognition and the adapter together. Keep standalone VM
  bytecode separate. With a delayed worker reply the frame loop advances
  `lastTs` even when it skips dispatch, losing elapsed time. Advance the
  timestamp on dispatch and retain the existing delta cap.
- **Android scheduling and status.** The adapter checks `needsTick` while the
  Android runtime emits `hasActiveThreads`. Pump bounded ticks while visible
  and active, then stop on pause or dispose. DEX and JAR inspection currently
  reports a running session without executing an entry method. Report an
  inspection result until explicit entry methods are supported.
- **.NET diagnostics.** Unsupported P/Invoke and API fixtures were correctly
  blocked. Per-item findings disappeared because the adapter reads
  `nativeImports` and `unsupportedApis` while
  `zipp-dotnet/crates/dotnet-wasm/src/json_ser.rs` emits `pinvokes`,
  `denied_apis` and `unsupported_apis`. Align the schema and assert that the
  blocked result includes the offending library or method.
- **Catalogue metadata.** The sequence 18 registry header still describes
  licence 1.0. The selected pack records and their manifest data use 1.1.
  Use the individual signed records. Reconcile the header in the next
  signed catalogue update.

Make adapter changes in the source repositories, publish new signed releases
through `zipp-extensions`, and refresh SoftN's lock after verification. Editing
a staged adapter would invalidate its digest.

## Proposed Builder workflow

1. **Choose a project.** Add optional MQVB and Flash Studio entries to
   Builder's New Project menu. Keep the runtime catalogue for playback and a
   separate, versioned catalogue for authorised editor and compiler packages.
   Only fetch an editor when selected. Keep MQVB's Roslyn compiler and the
   VZFD compiler, designer and decompiler out of the player.
2. **Open an isolated editor.** Follow the embedded Game Studio pattern.
   The host creates a session and sends the project over a dedicated
   MessageChannel after checking the frame, origin and protocol version.
   Limit file sizes and validate paths. Include a project ID, revision and
   request ID on each operation. Keep autosaves in Builder's project store.
   Disable VZFD's global `vzfd_project_v2` draft key in embedded mode.
3. **Build the selected revision.** MQVB produces a managed PE and declared
   dependencies. VZFD compiles a `.zfla` to SWF. Return diagnostics and files
   to Builder. Discard late results after an edit or project switch. Preserve a
   recoverable draft if compilation fails. Support a single managed executable
   first. A ZIP of assemblies needs a separately validated entry and file map.
4. **Preview, run and share.** Use `exportExtensionSoftnBundle` from
   `@softn/container/runtimes` to generate the `applicationRuntime` manifest.
   Feed the same bytes to Preview and the universal player. Editable projects
   retain source under `app/source/`. Offer an explicit source inclusion
   choice when exporting a playable copy. Keep the runtime binaries out of
   user bundles. Reopen editable copies in the matching editor. A binary-only
   bundle can still run without the authoring tools.
5. **Agent integration.** Expose the same project operations to Agent for
   editing, building, reading diagnostics and playtesting. Apply accepted
   changes as one undo step. Start with Flash's working SWF compiler, then
   MQVB once its build freshness and designer round trip are covered.

## Reproduce the checks

From the SoftN root with adjacent `mqvb.com` and `zipp-flash` checkouts,
the built `zipp-flash/web/pkg-decompiler` and a built container, run

```sh
npm run sync:extensions
npm run sync:extensions:check
node scripts/checks/zipp-authoring-smoke.mjs
```

The smoke test repackages MQVB's precompiled C# and VB.NET counters with
their source requests. Each executes a click from 0 to 1. It also compiles
fresh AS2 and AS3 projects, reopens both exported SWFs and checks their
traces. It compares source bytes in all four archives. The test does not
exercise Roslyn compilation, MQVB designer serialization or embedded editor UI.

For the browser checks, point `SOFTN_E2E_URL` at a running combined site,
set `SOFTN_E2E_EXTENSIONS=1`, and run

```sh
npx playwright test --config e2e/playwright.config.ts --project=chromium runtime-extensions
```
