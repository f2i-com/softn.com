# ZIPP Runtime Extensions Integration

SoftN supports optional proprietary sibling runtime extensions distributed as verified WebAssembly release archives from **`https://github.com/f2i-com/zipp-extensions`**:

- `zipp-dotnet` — `.NET` WinForms / CIL + lazy-loaded Classic `VB6` submodule (`dotnet-v0.0.4`, `dedicated-worker`)
- `zipp-flash` — Player-only Flash `.swf` (AVM1/AVM2) & `.zbc` runtime (`flash-v0.0.7`, internal `zipp-vm` `v0.0.50`, `worker-with-canvas-host` dedicated Web Worker transferring binary DrawLists to a zero-WASM Canvas 2D host; authoring IDE & decompiler excluded)
- `zipp-android` — Dedicated-worker APK runtime with DEX and JAR inspection (`android-v0.0.6`, `worker-with-canvas-host`, internal `zipp-vm` `v0.0.50`)
- `zipp-ios` — **Experimental** ARM64 runtime for authorised, unencrypted binaries only (`ios-v0.0.3`, `dedicated-worker`, requires explicit host permission)
- `zipp-office` — Clean-room VBA (`vba-source`, `vba-project`, `vba-project-bin`), lazy Access (`access-bundle`, `.mdb`, `.accdb` backed by XDB SQLite), and lazy Excel (`.xlsx`, `.xlsm`, `.xlsb`, `.xls`) runtimes (`office-v0.0.1`, `dedicated-worker`; password-encrypted Office files refused)
- `zipp-bi` — Clean-room PBIP/PBIR/TMDL (`pbip-zip`) and FormLogic native (`bi-native`) analytics dashboard runtime with DAX, Power Query M, and XSS-safe SVG visuals (`bi-v0.0.1`, `dedicated-worker`; `.pbix`/`.pbit` inspect-only)

## Licensing Separation

- **SoftN Core & ZIPP Core** remain **Apache-2.0** and free for both commercial and non-commercial use.
- **Core-only builds** (the library default) stage **zero** proprietary runtime extension artifacts.
- **Compiled runtime extension packs** are proprietary to **Website Live Pty Ltd** (ABN `71 656 677 280`, ACN `656 677 280`; official website `https://f2i.com`) under `LicenseRef-ZIPP-Runtime-Proprietary`, **Version 1.1**, effective `2026-12-09`, governed by NSW, Australia law subject to mandatory protections including the Australian Consumer Law and *Copyright Act 1968* (Cth) s.47H. Public availability of compiled `.wasm` files does **not** make them open source. Source repositories remain private.
  - Personal, educational, and non-commercial **local** development, caching, local serving, and testing in SoftN & OAIY: **Free**
  - Limited internal, non-production commercial technical evaluation in SoftN & OAIY: **Free for up to 30 calendar days** (single non-restarting period per organisation; extensions in writing only)
  - Ongoing commercial development outside the scope or duration of permitted evaluation (even during the first 30 days), **any public or production hosting (commercial or non-commercial — including hosted Flash arcades)**, FormLogic hosted plans (which cover authorised end users accessing deployed apps under Section 6.1), commercial self-hosting (annual licence), OEM embedding, or redistribution: **Appropriate licence required** (`https://formlogic.com`)
  - User-created applications and data retain their own ownership and licences and may be licensed or sold independently without royalties, provided no unauthorised commercial use, embedding, or redistribution of the proprietary runtime occurs.
  - New releases stamp `licenseVersion` and `licenseSha256` inside their signed `runtime-manifest.json` (verified against `LICENSE.txt` by `sync-extension-assets.mjs`). Earlier `0.0.1` releases remain immutable and unmodified.
  - Interactive hosts can enable `extensionRuntime.requireLicenseAcceptance: true` to show the pure-DOM installation/acceptance dialog (or supply `onRequestLicenseAcceptance`) and persist `{ runtimeId, runtimeVersion, license, licenseVersion, licenseSha256, acceptedAt, commercialRequested }` via `createLocalStorageLicenseAcceptanceStore()` (automatically re-prompting whenever `licenseVersion` or `licenseSha256` changes).

## Website defaults

The combined site stages signed packs for `npm run dev` and `npm run build:site`. Use `-- --core-only` with either command for a core-only site. An explicit `SOFTN_WITH_EXTENSIONS=0` or `SOFTN_EXTENSIONS_PROFILE=core` also disables the packs. Set `SOFTN_EXTENSIONS_RUNTIMES` to a comma-separated selection to stage a subset. The library and release archive keep their own core defaults. An extended site archive still needs `npm run package:site -- --with-extensions` and the usual packaging prerequisites.

The player asks before running an experimental iOS app, including one inside another app. The host supplies `onRequestExperimental(runtimeId, signal)`. Only an explicit approval applies to that mount. A host setting of `allowExperimental: false` always denies the request.

See [Flash Studio and .NET Visual Studio](ZIPP_AUTHORING.md) for the shared editor SDK and authoring smoke tests.

## Keeping a deployment current

The extended website includes an optional [PHP updater](ZIPP_UPDATER.md). Run
`php api/update-zipp.php --check` from the deployed website root to check GitHub.
Use `--apply` manually or from a scheduled task to activate verified versions.
No public request runs the updater. The deployment keeps the original packs for
bundles that explicitly request those versions. Offline clients may only have
access to previously cached assets. Keep a current build for offline installs.

## Refreshing the source repository

Start with a current checkout of `f2i-com/zipp-extensions` beside SoftN. From
the SoftN repository run

```sh
npm run update:extensions
npm run update:extensions -- --apply
npm run sync:extensions
npm run sync:extensions:check
```

The first command verifies the registry using the keys already pinned in
`extensions.lock.json` and shows proposed changes. Supply `--from <directory>`
to select a different distribution checkout. The apply step verifies every
pack in a temporary build before replacing the lock. Pass `--offline` to
use only cached archives. Review and commit the resulting lock and any
version-specific guides. Run `npm run build:site` for a new deployment.
Changing a licence, supported format, module, experimental status or adapter
API requires manual review. Do not edit signed packs or reuse published tags.

If a web root is in service, build in a fresh folder with
`npm run build:site -- --out-dir .cache/new-site`. Package that build with
`npm run package:site -- --dist .cache/new-site --tag <release-tag> --with-extensions`.
Include `--with-editors` if deploying the installed visual editors too.

## Staging Verified Packs Locally

```bash
# Download, verify Ed25519 signatures, and stage all 6 published packs from GitHub Releases
npm run sync:extensions

# Or rebuild @softn/container with verified proprietary extensions automatically re-staged
SOFTN_WITH_EXTENSIONS=1 npm run build -w @softn/container

# Or stage locked packs from an offline local directory
node packages/@softn/container/scripts/sync-extension-assets.mjs \
  --profile extended --all --require-signature --cache-dir E:\path\to\packs

# Verify staged extensions offline
npm run sync:extensions:check

# Return to a core-only Apache-2.0 build (removes dist/runtime/extensions/)
npm run sync:extensions:clean

# Package FormLogic runtime with verified extensions (includes separate LICENSE-RUNTIMES.txt)
SOFTN_WITH_EXTENSIONS=1 npm run package:formlogic-runtime -- --tag v0.0.64 --with-extensions
```

## Bundle Dispatch (`manifest.json`)

```json
{
  "engine": 2,
  "name": "Inventory Management",
  "version": "1.0.0",
  "main": "app/Inventory.exe",
  "applicationRuntime": {
    "id": "zipp-dotnet",
    "adapterApiVersion": 1,
    "entry": "app/Inventory.exe",
    "format": "pe-managed"
  }
}
```

- Guest manifests cannot specify remote adapter URLs or unknown `applicationRuntime` keys.
- Normal `web` and `legacy-ui` containers trigger **zero** extension network requests or bundle imports (`./runtimes/manager` is dynamically imported only when `mode === 'extension'`).
- Commercial entitlement tokens (`verifyEntitlementToken` / `evaluateExtensionEntitlement`) are Ed25519-signed independently from release-signing keys (`zipp-ext-entitlement-2026-1`) and **never** expand sandbox capabilities (`effective = request ∩ runtime ∩ hostPolicy ∩ consent`).

## Embedding Extension Apps Inside a SoftN Web App

A SoftN v2 web app (for example, a retro Flash arcade or a multi-tool portal) can embed apps directly from its own archive while reusing the outer container's single shared `ExtensionRuntimeRegistry`:

```html
<!-- Direct archive-local binary (.swf, .zbc, .exe, .dll, .apk, .dex, .jar, .ipa, .xlsx, .xlsm, .xlsb, .xls, .mdb, .accdb, .bas, .cls, .vba, .pbip.zip, .bi.json) -->
<softn-app src="games/vector_clock.swf" width="600" height="450"></softn-app>
<softn-app src="workbooks/invoice.xlsx" style="display:block;height:560px"></softn-app>
<softn-app src="reports/sales.bi.json" style="display:block;height:560px"></softn-app>

<!-- Classic archive-local Flash tags (rewritten to host-owned <softn-app>, never a real <embed>/<object>) -->
<embed src="games/as3_particles.swf" type="application/x-shockwave-flash" width="600" height="450">
<object data="games/brick_breaker.swf" width="600" height="450"></object>

<!-- Whole nested .softn extension bundle -->
<softn-app src="apps/counter-winforms.softn" style="display:block;height:420px"></softn-app>
```

- Only archive-local frontend paths are accepted (never remote URLs, `data:`, `blob:`, `private/`, or backend files), and direct binaries are verified by magic bytes (`inspectGuestBinaryFormat`) before booting.
- Licence acceptance modals are hoisted into the outer container's trusted frame and single-flight coalesced per runtime ID (accepting `zipp-flash` once unlocks every `.swf` in the arcade without clipping or clickjacking).
- Direct binary embeds receive strict default-deny capabilities (`{}`) and ephemeral storage (`persistStorage: false`). Composed keyboard/pointer events inside nested `<softn-app>` containers are isolated from the outer page.
- Experimental `zipp-ios` opt-in (`allowExperimental: true`) can only be granted by the embedding host, never by guest HTML.
- Concurrency caps in `resourceDefaults.maxConcurrentSessions` are enforced **per runtime** (e.g. running `.NET` + `Flash` + `Android` + `iOS` concurrently is allowed under the global host budget of 8).
