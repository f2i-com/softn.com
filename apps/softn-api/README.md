# The softn.com directory API

PHP with a folder-based JSON catalogue, deployed as `/api/` beside the static site.
It is what turns softn.com from a landing page into an app directory: a
catalogue of `.softn` bundles that anyone can publish to, play from, rate,
comment on and remix, plus a small server-side database for each app that asks
for one. No daemon, no accounts, no MySQL — it runs on shared hosting that
takes a zip upload.

## Temporary agent editing

The optional [owner console and MCP service](../../docs/engineering/AGENT_EDITING.md) use a separate owner password. Configure `SOFTN_AGENT_ORIGIN` and either `SOFTN_AGENT_PASSWORD_HASH` or `SOFTN_AGENT_PASSWORD` in the server's private `data/.env` or a file specified by `SOFTN_AGENT_ENV_FILE`. Keep the master credential out of the public build. The API refuses grant issuance until configured.

The owner uses `/agent`. Browser pairing uses `/agent?connect=1`. Remote clients use `/api/admin/mcp` and the OAuth discovery routes under `/.well-known/`. Deploy the updated root rewrites along with the API. The directory's backup command excludes temporary grants, drafts and the local `.env`. Provision the credential separately on a restored site.

Game Studio and Builder use the same owner console with a [restricted one-project review grant](../../docs/engineering/STUDIO_AGENT.md). The pairing purpose distinguishes a compact game (`studio`), a scripted campaign (`studio-game`) and a web app (`studio-app`). Each accepts only 15 minutes, no existing apps, create and publish scopes, and mandatory owner review. The server pins the first accepted multipart archive and listing at `POST /api/admin/agent/studio`. A separate approval binds the exact proposal. The PHP service inspects scripts and embedded levels as files. Script execution belongs to the sandboxed browser player.

An independent `checkpoint` pairing with a Studio `mode` allows `list`, `save` and `restore` at `POST /api/admin/agent/checkpoint` using a proof-bound browser session for one owner-selected project. It grants no editing or publication scopes. Keep `data/studio-projects/` and all backups private. This directory stores UTF-8 source snapshots and an index across restarts and password changes. It is included in directory backups. Protect the data directory from direct HTTP access and preserve it on deploy. The API retains up to 32 projects, ten checkpoints each and 256 MiB overall. The owner can revoke access in `/agent`. Data already downloaded to an authorised workspace remains there.

## Requirements

- PHP 8.1 or newer with `zip`, `zlib` and `mbstring`; `pdo_sqlite` is needed only for legacy migration and apps that use server-side storage, and `dom` for SVG icons (without it every SVG icon is dropped). `GET /api/health` lists all five under `extensions` and names any that is missing under `warnings`. `zlib` is needed since the bundle checks under "What a bundle has to be"; nearly every PHP build has it, and without it nothing is published or listed. `gd` with WebP is optional: with it the directory sends [smaller pictures](#smaller-pictures)
- A writable `data/` directory beside `api/` (the build creates it; `GET /api/health` reports whether it is writable)
- Upload limits large enough for a bundle; `api/.user.ini` asks for 64 MB on PHP-FPM and CGI hosts, and `GET /api/health` says whether the host agreed (see "Limits")

## Add an app by dragging a `.softn` or copying a folder

The directory supports both a **categorized folder tree** (recommended; enabled via `"folderLayout": "categorized"` in `data/config.json` or automatically once category folders exist) and legacy flat `data/apps/<slug>/` folders:

```text
data/
  apps/
    games/
      category.json      auto-created display metadata (full name, emoji, description) + cached app counts
      3d/
        category.json    subcategory display metadata (e.g. "3D & First-Person") + cached app list
        blockscape/
          v1.softn       versioned bundles (v1.softn, v2.softn, ... — keeps full version & git push history)
          app.json       generated automatically if missing; kept with the app
          icon.svg       auto-extracted from manifest.icon or icon.* / assets/icon.* / favicon.*
          thumb.webp     optional; auto-captured by booting the app if missing (when autoThumbnail / SOFTN_AUTO_THUMB=1)
          storage.sqlite optional app-owned saved data, not directory metadata
      arcade/
        category.json
        duck-dash.softn  <-- drag & drop a .softn directly into any category/subcategory folder!
    business/
      category.json
      hospitality/
        category.json
        brewdesk-cafe-ops/
          v1.softn
          app.json
          icon.svg
          thumb.webp
          backend-data/  SQLite databases & uploads when hosted on SoftN
  sequences.json         monotonic comment identifier allocation
  categories.json        category definitions & visitor suggestions
  ratelimits/            expiring visitor action windows, in 256 small files
  cache/bundles.json     disposable bundle inspection cache
  page-cache/            disposable rendered pages of each app's current version; see Concurrency and cache
  catalog.lock           stable process lock; never delete it while serving
  storage.lock           held by requests working in an app's storage; see Concurrency
  pictures.lock          held while an app's picture is decoded; see Smaller pictures
  config.json            private site configuration and keys
```

### Drag-and-drop ingestion, dynamic updates & `category.json`

- **Drag & drop a `.softn` file** straight into `data/apps/`, `data/apps/<category>/`, or `data/apps/<category>/<subcategory>/`. On the next API request (or immediately via the live dev watcher in `npm run dev` / `node scripts/demos/manage-data.mjs watch`):
  - The bundle is validated and moved into `<slug>/v1.softn` (or bumped to `v2.softn`, `v3.softn`, … when dropping a newer version of an existing app, keeping full version history and deduplicating identical SHA-256 drops). A newer version takes the next number that is free both in the app's record and in its folder, so it is never written over a file already there: a `v3.softn` the scan could not read (still being copied in, say) stays as it is, and so does any file whose name gives that number (`my-app-v3.softn`), and the drop becomes `v4.softn`.
  - Its icon is extracted automatically from `manifest.icon` (or standard fallbacks `icon.svg`, `icon.png`, `icon.webp`, `assets/icon.*`, `favicon.*`, subject to `Bundle::safeSvg` for SVG).
  - `app.json` is created automatically if missing.
  - A new app's folder is always made new. A file whose name is not free where it is dropped is filed under the next free one, as an app published under that name is: `arcade.softn` dropped into `games/`, beside the subcategory folder `games/arcade/`, becomes `games/arcade-2/` (the PHP error log says so), and the subcategory and the apps in it are untouched. The same goes for a name kept for one of the category's subcategories that has no folder yet, for `backend-cache` and `backend-data`, and, in the flat layout, for a category folder's name. Drop its later versions under its own name, as `arcade-2.softn` (see the next point), or put them into the app's own folder as `v2.softn`, `v3.softn`, …: a second `arcade.softn` in `games/` would be another new app.
  - A dropped file names an existing app by its whole name first, and only then is a number at the end of the name read as a version label, one label at a time from the end, and then the bundle's own name is tried: `duck-dash-v2.softn` and `duck-dash-2.softn` are new versions of `duck-dash` while there is no app called `duck-dash-v2` or `duck-dash-2`. So a new version of an app whose slug ends in a number (`arcade-2`, `kite-2`) is dropped as `arcade-2.softn`, or with a label after its whole name, `arcade-2-v3.softn`. Where both `kite` and `kite-2` are apps, `kite-2.softn` is a version of `kite-2`; drop one of `kite` as `kite.softn` or `kite-v3.softn`. The same reading tells an app folder made by hand (`games/lantern-2/lantern-2.softn`, nothing else in it) from a subcategory folder.
  - A file dropped for an app whose folder was skipped (see Resilience) is left where it is, with a line in the error log on each request, and is taken in as that app's next version once the folder is repaired.
  - If no `thumb.*` image exists and `autoThumbnail: true` (or `SOFTN_AUTO_THUMB=1`, enabled automatically in `npm run dev`) is active, SoftN boots the app in headless Chromium/Edge via `scripts/demos/auto-thumb.mjs` and saves a `1280×800` `thumb.webp` beside the bundle.
- **Categories & subcategories live on disk**:
  - Main categories (`games`, `business`, `simulations`, `tools`, `creative`, `productivity`, `education`, `ai`, `experiments`, `demos`, `other`, or any custom folder) can contain both direct app folders and subcategory subfolders (`games/3d`, `games/arcade`, `games/strategy`, `games/story`, `games/retro`, `business/hospitality`, etc.).
  - Every category and subcategory folder gets an automatic `category.json` that stores its full display `name` (independent of the folder slug, e.g. folder `3d` -> `"name": "3D & First-Person"`), `description`, `emoji`, `sort`, `status`, and a dynamically maintained `cache` (`appCount`, `directAppCount`, `subcategories`, `apps`). Custom edits to `name`, `emoji`, `description`, or `sort` in `category.json` are preserved while `cache` stays automatically up to date.
  - Moving an app folder to another category or subcategory folder on disk automatically updates its `app.json` (`category` / `subcategory`) and recalculates both `category.json` caches.
  - The folder is what says an app's category, so `PATCH /api/apps/{slug}` with a new `category` or `subcategory` moves the folder first and writes `app.json` after. When the folder cannot go there (a folder of the app's name is already there, the name is kept for one of that category's subcategories, or the move itself fails) the answer is `409` with the reason, and nothing the request sent is changed. The demo sync files a seeded demo the same way: when the demo's folder cannot go where `demos/index.json` now files it, the demo stays filed where its folder is (the rest of its update is still made), the PHP error log says why, and the next sync tries again.
  - Selecting a main category (`GET /api/apps?category=games`) returns all apps in that category **and** all of its subcategories; selecting a subcategory (`GET /api/apps?category=games&subcategory=3d` or `?category=games/3d`) filters to that subcategory.
- **Version history & `git push`**:
  - Prefer `v1.softn`, `v2.softn`, etc. (numeric suffixes like `my-app-v2.softn` are also recognized). Each version pushed over `git push` keeps its versioned `.softn` file and records its commit & tree history in `app.json` (private to the server, never exposed in public JSON responses).
- **Resilience**:
  - Upload a bundle with a temporary extension, then rename it to `.softn` when complete. Removing a bundle removes that version from the listing; removing the folder removes the app. Invalid bundles are skipped. A folder whose `app.json` is malformed or invalid is skipped with the reason in the PHP error log without touching its files; repair the file and the app returns on the next request. A bundle that would repeat a version number already held by another file in the folder is skipped, not the app.

You can also provide this minimal `app.json` alongside a new bundle:

```json
{
  "schemaVersion": 1,
  "app": {
    "name": "Urbanward",
    "category": "games",
    "subcategory": "strategy",
    "description": "Build a city that tells a story.",
    "tags": ["city", "simulation"]
  }
}
```

### Managing `data/apps/` from the CLI

```bash
node scripts/demos/manage-data.mjs list                          # list all apps, categories/subcategories & hosting
node scripts/demos/manage-data.mjs organize                      # organize flat apps into category/subcategory folders + category.json
node scripts/demos/manage-data.mjs sync --thumbs                 # trigger catalogue scan + auto-screenshot missing thumbnails
node scripts/demos/manage-data.mjs watch                         # watch data/apps/ for dropped .softn bundles & folder moves
node scripts/demos/auto-thumb.mjs --missing                      # boot apps missing thumb.* and save 1280×800 thumb.webp
node scripts/demos/manage-data.mjs set <slug> --category games --subcategory 3d --hosting browser
```

### Link an app hosted elsewhere

A Softn app that lives on its own site (its own domain, a private
single-app host) can be listed without its bundle. Make a folder with an
`app.json` that names the address and, ideally, a picture, and no `.softn`:

```text
data/apps/outerstead/
  app.json
  thumb.png          the card and link-preview picture (1200 × 630 works well)
```

```json
{
  "schemaVersion": 1,
  "app": {
    "name": "Outerstead",
    "author": "Lance",
    "category": "games",
    "description": "A frontier colony sim. Land, build, keep your people alive.",
    "tags": ["colony", "survival"],
    "thumb": "thumb.png",
    "play_url": "https://outerstead.com/"
  }
}
```

The app appears in the directory with its picture, description, rating,
comments and share page like any other. Its card carries `external`
(`{url, host}`) and `urls.run` is the address itself: Play opens it in a new
tab and counts a launch, which for a linked app is also the run (no runtime
will ever report one). There is nothing to run here, download, read or
remix, so `urls.bundle`, `download`, `studio`, `builder` and `remix` are
null and `/bundle.softn`, `/source`, `/versions` and `/remix` answer 404.
`play_url` (or `playUrl`) must be an `http(s)` address of at most 300
characters; a folder with an invalid one is skipped with the reason in the
error log, like any invalid `app.json`. A folder with neither a bundle nor a
`play_url` is still not listed. If a `.softn` is later added to the folder
the address keeps precedence; remove `play_url` to turn the listing into an
ordinary hosted app.

### Hosting modes (`browser`, `server`, `hybrid`)

Every v2 Web Container app in `data/apps/<slug>/` can choose how its backend runs:

| `hosting` value | How the app runs |
|---|---|
| `"browser"` *(default)* | Visitors download the `.softn` bundle and their browser runs the frontend, embedded backend, and SQLite database locally inside the browser sandbox — nothing runs on the server. |
| `"server"` | SoftN hosts the app's backend at `/api/apps/<slug>/backend/...` strictly inside ZIPP WebAssembly `safe-sandbox` engines (never native OS PHP/Python/shell), with shared multi-user WAL SQLite stored under `data/apps/<slug>/backend-data/databases/`. Set `"withhold_backend": true` to serve a stripped client-only `.softn` to browsers so backend source files stay server-side. |
| `"hybrid"` | Hosted on SoftN's ZIPP `safe-sandbox` by default, **and** visitors can also run the full `.softn` locally in their browser sandbox (`/play/<slug>?mode=local` or `/web/app/<slug>?mode=local`). |

Optional `app.json` fields inside `app`:

```json
{
  "schemaVersion": 1,
  "app": {
    "name": "BrewDesk",
    "category": "business",
    "hosting": "hybrid",
    "backend_url": null,
    "withhold_backend": false
  }
}
```

- `backend_url` (or `backendUrl`): optional override pointing the app's frontend at a backend of its own, on another origin, instead of `/api/apps/<slug>/backend`. One rule says whether the address is used, wherever the app is opened: an address elsewhere is used only where `siteOrigin` is set (see "The site's own address"), and an address on this site (a path, or a URL on `siteOrigin` or on the name the request came to) is never used, whoever set it and whether or not the app is `trusted`, except the app's own `/api/apps/<slug>/backend`. That one, as a path or in full on this site and with or without a trailing `/`, is the same as naming none: the app is hosted (and its `hosting.sandbox` is `zipp-safe-sandbox`) when it has an embedded backend and `allowServerHosting` is on, and the route answers it as it answers any hosted app. The API gives the address in use as `hosting.backendUrl`, `null` when the stored one is not used, and the stored one as `hosting.customBackendUrl`. `/web/app/<slug>` reaches a backend elsewhere; `/play/<slug>` does not, because its shell takes a backend on its own origin only, and opens the app without one.
- `withhold_backend` (or `withholdBackend`): when `hosting` is `"server"`, strips `server/`, `backend/`, the folder `backend.entry` is in, `.php`, `.rs`, `.sql`, `.sqlite`, and secrets from the client bundle served by `/bundle.softn` and `/source`. Which other files stay is described under "Which files a withheld backend keeps" below. The stripped bundle of each version is kept in the app's `backend-cache/` as `client-r<rules>-v<N>-<digest>.softn` with its `.sha256`, because the app's page lists every version with that bundle's digest and size. The page makes the ones that are missing after it has let the catalogue go, one request at a time for each app (`backend-cache/client.lock`) and for two seconds at most; a version whose client bundle is not made yet is listed with `sha256: null` and an address without a digest, which makes it when it is asked for. One that no listed version names any more (a version dropped at `maxVersionsPerApp` or removed from the folder, a version whose bytes were replaced, every one once the app stops withholding its backend) is removed by the next read of the app's details (`GET /api/apps/<slug>`, or the answer to a `PATCH` or a new version) once it has gone unused for two minutes, the same grace an extracted backend of a replaced version has. A hosted backend's own `backend-cache/v<N>-<digest>/` folders are pruned when the next version is first extracted.
- Manage `data/apps/` entries from the command line with `node scripts/demos/manage-data.mjs`.
- A hosted backend's answers go out under the directory's own host name, so the headers a browser keeps for a whole origin are withheld from them, and so are `WWW-Authenticate` and `Proxy-Authenticate`: a `401` keeps its status and body, and does not raise the browser's sign-in dialog, which would name the directory and hand what was typed to the app. A hosted app signs its users in with a form of its own, a cookie (scoped to `/api/apps/<slug>/backend`) or an `Authorization` token its frontend sends. That header is passed on to the app's backend unless its scheme is `Basic` or `Digest` (in any case): those are the sign-in a browser keeps for the whole origin and sends with every request, so on a directory behind a password of its own (HTTP auth on the whole site) they are the site's password, and no hosted app is handed it. `Bearer` and any other scheme reach the app as sent. The directory's own routes are not affected: `git push` still signs in with Basic.

Missing fields are filled on discovery. A generated file contains `app`
(listing fields, counters and hashed edit key), `versions`, `comments`,
`ratings`, and `runsDaily`. Tags and permissions are JSON arrays/objects,
not embedded JSON strings. `app.runs` counts successful opens;
`app.launches` counts presses of Play. Plays, comments, moderation and ratings
update this file atomically. An app's comments and its rating rows move out of
it into `comments.json` and `ratings.json` beside it, with the next comment or
rating made: `app.json` is read by every request, and those two have no end of
their own. Each is bounded (the newest 500 comments, the latest 2,000 voters);
`app.rating_stars` counts every vote by its stars, so the count, the average
and the breakdown still include a voter whose row has gone, who is no longer
told what they gave and whose next rating is a new vote. A folder-added app
belongs to the administrator;
published apps retain their edit keys. Keep the entire `data/` folder private:
metadata includes hashed identities and ownership information.

For live edits, use the existing PATCH/admin APIs. If editing JSON manually,
pause API writes or have your editor acquire `data/catalog.lock` before reading
and replacing the file. An ordinary editor or file-copy command does not
participate in the API's locking protocol and can overwrite newer counters.
Back up while requests are stopped or hold that same lock for a consistent
snapshot. Do not replace the whole app.json just to change a category.

#### Which files a withheld backend keeps

The backend's entry, the folder it is in or `backend.root`, `server/`, `backend/`, `private/`, `db/`, `database/`, `migrations/`, declared databases with their seeds and migrations, `.php`, `.rs`, `.py`, `.sql`, database files and files that hold secrets always stay on the server. For the rest:

1. `manifest.json` can say it, and then nothing is guessed. `"frontendRoot": "public"` sends that folder, the icon, the thumbnail and `permission.json`, and nothing else. `"withhold": ["db.js", "routes/", "*.csv"]` keeps those files, folders and patterns, and sends the rest; `"withhold": []` keeps nothing more. A backend with a folder of its own (`backend.root`, or an entry such as `api/server.js`) says it as well: that folder stays and the rest is sent.
2. A backend that starts at the top of the bundle (`"entry": "server.js"`) has its modules among the pages' files. A file is then the pages' when it is in `assets/`, `css/`, `dist/`, `fonts/`, `frontend/`, `images/`, `js/`, `public/` or `static/`, or is a picture, font, style sheet, sound, video or model by its ending.
3. So is a file a page loads: named in a `src` or `href` of its markup, or by an `import`, `export … from`, `import()`, `fetch()`, `new Worker()` or `new URL(…, import.meta.url)` in its scripts, with the address written out. A name in text, in a string or in a `download` attribute does not count. A module that both sides import is sent with everything it imports.
4. When `main` is in one of the folders above, every other file stays. Otherwise nothing says whose the other files are (scripts, JSON, CSV, templates), and withholding is refused with `400` on a publish, a new version, a `git push` and a `PATCH` that turns it on. The answer names the files and gives the `withhold` line to put in `manifest.json`.

An app that withholds its backend already goes on sending what no rule places, and the server's log names those files; its listing can still be changed. At most 8 MB of page and script text and 100,000 names are read for step 3, before the catalogue is locked. Past that the files count as not placed, and the answer says so. The rule and its cases are in `test/withheld-files.json`, which the tests of the private PHP host and the Rust host read too.

## What a bundle has to be

The directory lists what it reads from a bundle (its name, the capabilities
and storage policies it declares) and the browser runs what the runtime's
reader reads (`packages/@softn/bundle-format/src/zip.ts`). The two have to
read the same archive, or the directory lists one app while the browser
runs another. PHP's `ZipArchive` is libzip, which reads some archives
differently from that reader, so `Bundle::inspect` (in `lib/bundle.php`)
walks the archive itself, exactly as the runtime's reader does, and refuses
what that reader refuses, with the reason in the reply:

- more than one end record naming a central directory, a ZIP64 end record
  or ZIP64 sizes, two different entry counts, a central directory that does
  not end where the end record begins or does not hold the entries it
  counts;
- an entry flagged encrypted in either header, compressed with anything but
  stored or deflate, stored with two different sizes, declaring more than
  50 MB, sharing its bytes with another entry, without a local header, or
  running past the end of the file;
- an entry an Info-ZIP Unicode Path field gives a second name, and two
  entries of one name;
- a deflate stream that inflates past the size its entry declares, does not
  reach its end, or comes out at another size or checksum than declared:
  every file in the bundle is inflated and checked, as the runtime does
  when it reads them.

It also refuses what the runtime would drop or read another way: a path
that climbs out of the bundle, is absolute, sits on a drive, has an empty
or `.` segment or a NUL; a path written with backslashes; a name that is
not UTF-8 (libzip reads one as CP437 and the runtime with replacement
characters, so the two would list different files). Then libzip has to see
the same entries under the same names, because the source viewer and the
pages still read stored bundles through it.

`test/bundle-agreement.test.mjs` puts each of these archives, and the
honest ones zip tools write, to both readers. As the runtime does, a
`manifest.json` or `permission.json` behind a UTF-8 byte order mark is read
past the mark, and a bundle with no `permission.json` is read for the older
`permissions` block of its manifest (`network` is `net`, `filesystem` is
`files`).

These rules apply to every bundle the catalogue reads, not only to new
uploads: a bundle already in a folder that fails them is skipped the next
time it is inspected (when it changes, or by the sweep within
`cacheSweepSeconds`), with the reason in the error log, as any invalid
bundle is. Checking every file costs a few milliseconds a bundle (about
50 ms for an 18 MB one on the machine the tests ran on).

## Concurrency and cache

Independent PHP workers acquire an OS `flock` on the stable catalogue lock
before reading the folder snapshot. The lock covers validation, version/slug
allocation, and metadata updates. Read-modify-write operations are therefore
serialized, including ratings, comments and plays. The rate limits have
locks of their own (one for each of the 256 files in `ratelimits/`, each
held to 1,024 counters, the one that ends first dropped when it is full),
held for the counter update alone:
a limit is checked before an upload is read, and the catalogue must not be
held while a slow body arrives. The upload routes read their body before
they open the catalogue for the same reason, and check the bundle in it
before then too: the check inflates every file in the bundle, up to 128 MB.
That includes a publish naming a parent, a remix (one sent with no bundle
copies its parent's and checks the copy) and a new version. A new version
is counted against `limits.version` before its bundle is checked, as a
publish is against `limits.publish`, because its edit key cannot be checked
until the catalogue is open: a wrong key counts, and a bundle that is not
one is refused (400) before a wrong key is (403).

An app's own storage is not the directory's business either. A storage
request (`POST .../storage`, the two storage listings) and the storage
summary on an app's page take from the catalogue what they need (which app,
what it declared, whose key the request carries) and then let the catalogue
lock go before the app's `storage.sqlite` is opened. They used to hold it to
the end: a query over a large store, or a write waiting on SQLite, held the
one lock every other request needs, and a single visitor inside the storage
rate limit could keep the whole directory waiting. What that lock also did
was keep an export and an unpublish out of a store in use. `storage.lock`
does that now: a request in a store holds it shared until it ends, and an
export (`backup.php`) and the removal of an app's folder take it exclusively
while they hold the catalogue lock, so they wait for the requests in flight
and no new one begins until they are done. A write uses
a unique sibling temporary file, flush/fsync, and rename; it never truncates
the live JSON file. Counter plus history updates for one app are in the same
JSON replacement. The OS releases the lock if a worker exits or is killed.
The lock is released before the response body is sent. Remix counts derive
from folder relationships, so they need no second app-file transaction.

This is a single shared-filesystem design. All writers must use the same
lock and a filesystem supporting `flock` and atomic same-directory rename.
It is not distributed coordination across independent disks. Serializing the
catalogue trades peak request throughput for simple, reliable updates; large
comment histories also increase the size of an app's JSON rewrite. This does
not promise power-loss durability of filesystem directory entries.

Folder entries and app.json are reread for each request. The derived bundle
cache (`cache/bundles.json`) avoids reopening ZIPs: a bundle is inspected
when it is first met and again only when its size, mtime or ctime changes,
which every write the API makes (a temp sibling renamed into place) does.
A bundle that has not changed is never re-read for time alone. The safety
net for a replacement made by hand with its size and timestamps intact is a
periodic sweep: a bundle whose last inspection is older than
`cacheSweepSeconds` (default 600) is read again, at most `cacheSweepBatch`
(default 200) bundles per request, so a large catalogue spreads the sweep
over requests instead of holding the lock for all of it. (Until the
2026-09-11 round-2 repair the cache re-inspected every bundle whose stamp
was five seconds old; under load, where every request waited longer than
that for the lock, that meant every bundle on every request — 20,908
inspections during 200 list requests at 1,000 apps.)
Deleting or corrupting `cache/bundles.json` rebuilds it without losing any
plays, comments, ratings or ownership. Search/filter/sort use PHP over the
current metadata snapshot; search is case-insensitive word matching, with
name matches ranked first, rather than SQLite FTS stemming.

What the share page, the play page and the sitemap read out of a bundle is
kept in `page-cache/`, a file for each page of an app (`page-meta-…`) and
one for its bundle (`bundle-meta-…`), named `v<N>-o<app>-<digest>`: the
renderer's version, a hash of the app's slug and the start of the bundle's
SHA-256. Pages are made from an app's latest version only, so when a new
version is first rendered the app's files of the one before are removed, and
a removed app's go with it; the folder holds the current version of each app
and does not grow with their versions. (Files named as they were before
2026-11-26, `page-meta-v7-<digest>-…` with no app in the name, are removed
by the same pass.) The whole-catalogue sitemap is one file,
`cache/sitemap-apps-<fingerprint>.xml`, replaced when the catalogue changes.
All of it can be deleted at any time. These writes are held to
`minFreeBytes` like every other, but without the refusal: with no room to
spare the page or the sitemap is served and simply not cached.

## Limits

`display_errors` must be off wherever the API runs (`api/.user.ini` says so for FPM and
CGI hosts; mod_php does not read `.user.ini`, and the shipped `api/.htaccess` carries no
`php_flag` lines — on a host without mod_php, or without `AllowOverride Options`, one
answers 500 for the whole directory — so a mod_php host sets it in the virtual host or
`php.ini`, or adds `php_flag display_errors off` to `api/.htaccess` inside
`<IfModule php_module>`; a `php -S` development server takes `-d display_errors=0`). PHP refuses a POST body past
`post_max_size` before `index.php` runs, and with display_errors on it writes that warning
into the response first, so the headers are already sent when the API answers 413 and the
client sees a 200 with a warning in the body instead.

Per-app storage queries are bounded rather than indexed on their fields: at
most ten conditions, `in` lists of fifty, `offset` up to 10 000 and `limit`
up to `maxQueryLimit`, on a `(collection, owner)` index with the JSON fields
read by `json_extract`. A query past the first three is refused with a 400
that names the bound (an `offset` past 10 000 used to be answered with the
page at 10 000); a larger `limit` is brought down to `maxQueryLimit`, and the
reply says which `limit` it used. A hostile app author can still make the server work
for a query, but only that much of it. SQLite through PDO has no statement
timeout: what bounds a runaway is the five-second busy timeout each database
is opened with and PHP's own `max_execution_time` for the request, so keep
that set (30 s is the usual default) on any host that runs the API.

Every request body is read against a limit chosen from the route alone,
before a byte of it is read, and refused with a `413` that names the limit
(`{"ok": false, "error": …, "limit": <bytes>}`) the moment it is exceeded —
the rest of an oversized body is never read into memory. The limits are in
`data/config.json`; how each route gets one is `Limits` in `lib/http.php`.

| Setting | Default | What it bounds |
|---|---|---|
| `maxJsonBytes` | 256 KB | The body of every route that carries no file: comments, ratings, storage operations, `PATCH`, category suggestions |
| `maxBundleBytes` | 32 MB | A bundle, however it arrives: a multipart file, a raw body, or the decoded `bundleBase64` |
| `maxThumbnailBytes` | 2 MB | An image, the same three ways |
| `maxThumbnailSide` | 8192 | The longest side an image may declare, in pixels |
| `maxThumbnailPixels` | 16,000,000 | The most pixels (width × height) an image may declare |
| `minFreeBytes` | 256 MB | The free space a write must leave on the data directory's disk: a publish, a remix or a new version past it is refused with a `507`, and so is a storage write that adds; a rendered page or the sitemap is served and not cached. `0` turns the check off. The other limits are per visitor and per app, and nothing else bounds the whole; `GET /api/health` warns once free space is below twice it |

From those, two envelopes: the JSON body of a route that takes a bundle
(`POST /api/apps`, `/versions`, `/remix`) may be as large as the bundle and
a thumbnail in base64 plus `maxJsonBytes` — 45.6 MB at the defaults — and
the JSON body of `POST …/thumbnail` the image in base64 plus `maxJsonBytes`.
`GET /api/health` reports all of these under `limits`.

How the checks fall:

- A `Content-Length` past the route's limit is refused before anything is
  read. The bytes are counted as they arrive regardless, in 64 KB pieces,
  and the read stops one byte past the limit — so a body with no declared
  length (chunked) is bounded the same way, and a declared length that does
  not match what arrived is a `400`.
- A raw bundle body is spooled to a temporary file piece by piece, never
  held whole in memory. A `bundleBase64` field is refused from its encoded
  length (what it *would* decode to) before it is decoded. A multipart file
  is refused by its size on disk.
- An image is sniffed for its type, then its header is read for the size
  it declares (`getimagesize`, a few bytes) and refused with a `422` past
  the side or pixel budget — before anything would decode it. The API
  decodes no image itself; the budget is for the browsers that will show
  it and for any resizing added later.
- Temporary files the request made for itself are removed when the request
  ends, however it ended; a multipart upload's file PHP removes itself.

**Align the host.** PHP reads a POST body only up to its own
`post_max_size` and a multipart file up to `upload_max_filesize`; a web
server in front (nginx `client_max_body_size`, which the shipped example sets;
Apache `LimitRequestBody`; `FcgidMaxRequestLen` under mod_fcgid, which is
128 KB as it comes and answers a 500 past it) may cut earlier still. Each must
be at least the bundle envelope, or an upload the API would take arrives empty
and fails as "no bundle was sent".
`api/.user.ini` sets 64 MB for PHP-FPM and CGI hosts; a mod_php host ignores
that file and needs `php_value post_max_size 64M` and
`php_value upload_max_filesize 64M` added (the shipped `.htaccess` has none,
for the reason under display_errors above), and a host that allows neither
takes them in `php.ini`.
`GET /api/health` reports `uploadMax`, `postMax`, `memoryLimit` and
`limits.hostAligned`, which is `true` when the PHP values cover the
envelope. When they do not, the API answers a body between the two limits
with a `413` that says which PHP setting to raise, rather than a misleading
`400`. `memory_limit` should stay at the 256 MB `.user.ini` asks for: a
base64 bundle at the limit is decoded from a JSON array that already holds
the encoded text, and the two together are a little over twice
`maxBundleBytes`.

A `data/config.json` written by an earlier version carries the old
`maxJsonBytes` of 48 MB, since the file is written once with every default;
lower it to `262144` by hand. The bundle and thumbnail routes never
depended on it.

## Trusted proxies

The visitor's address keys the rate limits and one-rating-per-person, so
who may assert it matters. `trustedProxies` in `data/config.json` lists the
peers allowed to: addresses or CIDR ranges, IPv4 and IPv6 alike
(`["10.0.0.5", "10.1.0.0/16", "2001:db8::/32"]`). Empty — the default —
trusts nobody, and every request is the address it connected from.

When the connecting peer (`REMOTE_ADDR`) is in the list, `X-Forwarded-For`
is walked from the right: each entry that is itself a trusted proxy is a
hop and is skipped, and the first entry that is not one is the client. A
client behind the edge therefore cannot choose its identity — whatever it
prepends sits to the left of the entry the edge appended, and the walk
stops there — and a client that reaches the host directly cannot either,
since its header is not read. A malformed entry met on the walk, an empty
or missing header, or a chain longer than sixteen trusted hops resolves to
the peer's own address; a chain of nothing but trusted proxies resolves to
its leftmost. An IPv4 address carried inside IPv6 (`::ffff:10.0.0.5`) is
matched as the IPv4 it is; a port after an entry is dropped. A malformed
range in the list is ignored and logged nowhere: it neither opens the
policy nor closes the rest of it.

`trustProxy: true`, the older switch, still works and means "trust the
peer this request came in on, whoever it is" — the rightmost entry is
then the client, as before. It is only safe on a host that nothing but its
own edge can reach, which is a property of the network, not of this file;
it is kept as a compatibility alias and is deprecated in favour of naming
the edge in `trustedProxies`. `GET /api/health` reports how many trusted
ranges are configured and whether the alias is on (`proxy`), and not the
addresses. Nothing logs a forwarded chain or a key.

Until the edge is listed, every visitor behind it is the edge: the first
publish in an hour locks all of them out, one rating is the site's, and the
storage limits are shared by every user of every app. A health request that
arrives with `X-Forwarded-For` while nothing is trusted reports
`proxy.forwardedButUntrusted: true` and a line under `warnings` saying so;
make the request through the proxy, not from the host itself.

An IPv6 visitor is rate-limited by its /64, not its full address: one
subscriber is handed a whole /64 and can pick a fresh address in it for
every request, which used to make every per-visitor limit (publish, comment,
rating, run, storage) a limit on nothing. IPv4 addresses are counted one by
one, as before. A rating is counted the same way, one per /64 (an IPv6
rating made before that change was keyed by the full address, so its
visitor may vote once more); a comment still records the full address's
hash. Publishing (a new app, a version, a remix) is counted by the /56,
which a subscriber is often handed whole: by the /64, one could publish 256
times the limit.

## The site's own address, and who may use the owner routes

`siteOrigin` in `data/config.json` (`"https://softn.example"`) is the
address the site is reached at. Three things depend on it:

- With `allowPublicServerHosting` on, a publisher may point an app at a
  backend of their own (`backendUrl`), and never at this site: its frontend
  would speak to another app's hosted backend there as the visitor. Which
  origin is the site's is `siteOrigin`'s to say — the name a request was
  addressed to is the publisher's choice, the server's IP address or another
  of its names — so while it is unset a publisher's `backendUrl` is refused
  with a `403`, and the admin key still sets one. The same is asked again
  when the address is used: while `siteOrigin` is unset no app's frontend is
  pointed at an address of its own (`hosting.backendUrl` is `null`, the one
  the owner set included), and with it set none is pointed at this site
  other than at the app's own hosted backend.

- The share page `/app/{slug}` and the play page carry the app's canonical
  address and `og:url`, which a link unfurler needs absolute. Without
  `siteOrigin` they carry none — not one guessed from the request's `Host`
  header, which a request can carry anything in — and the picture is named
  by its path. `GET /api/health` reports `siteOrigin` and a line under
  `warnings` while it is unset.
- The routes that take an edit key or the admin key — `PATCH` and `DELETE
  /api/apps/{slug}`, `POST .../versions`, `.../thumbnail` and `.../key`, everything
  under `/api/admin/` — and the ones the site's own pages use to speak for a
  visitor — `POST /api/apps` (publish), `.../remix`, `.../comments`,
  `.../rating`, `.../runs` and `POST /api/categories` — answer a browser page
  on the site's own origin only:
  `siteOrigin`, the same name with or without `www.` in front where the site
  answers at both, the origin the request was addressed to (so a site with no
  configuration works from its own pages), and any origin listed in
  `allowedOrigins` (`["https://studio.example"]`). A page elsewhere gets a
  `403` from them, at the preflight or at the request itself, whichever the
  browser sends first; a script with no `Origin` header is not a page and
  is not restricted. Open to every origin, the second group let any page on
  the web have each of its visitors rate an app, comment on it, count a play
  or publish, every visitor a new voter and a new rate-limit bucket. Every
  other route still answers any origin, so apps, the runtime and a page
  revalidating a bundle see no change. That includes
  `POST /api/apps/{slug}/storage`, which anyone running the app may call
  and which also accepts the edit key (a `publisher` collection, `clear`):
  a browser cannot tell the two apart at the preflight, so it stays open to
  every origin, and a key pasted into a page elsewhere reaches storage.

## Timings, atomic commits and the benchmark

Every metadata file — each app's `app.json`, `categories.json`,
`ratelimits.json`, `sequences.json`, the bundle cache — is committed by
writing a complete temporary sibling in the same directory, flushing and
syncing it, and renaming it over the live file; a bundle is copied the same
way. A reader never opens a partial file: the rename is atomic, and every
reader takes the catalogue lock before reading, so it is held until the
writer that holds it has committed or died. A writer killed mid-commit
leaves its temporary sibling (`.json-…`, `.upload-…`) beside an intact live
file; the catalogue ignores them, and the next request serves what was
committed. `test/catalog-recovery.test.mjs` does exactly that.

The catalogue measures itself. `GET /api/health` carries a `timings` block
for its own request — `lockWaitMs` (time to acquire the catalogue lock),
`lockHoldMs`, `bootMs` (reading every folder), `rebuild` (bundles the cache
had to inspect again: `count` and `ms`, and `swept`, how many of them the
periodic sweep asked for rather than a change), `commit` (metadata files
written, count and ms), `apps` (folders loaded) and `thresholds` (see
"Thresholds" below). With `"debugTimings": true` in
`data/config.json` every response carries the same numbers as a
`Server-Timing` header (`lock;dur=…, hold;dur=…, boot;dur=…,
rebuild;dur=…;desc="N bundles", commit;dur=…;desc="N files", apps;desc="N"`),
which is what the benchmark reads. Leave it off in production: the numbers
are not secret, but they are noise to every other client.

`node scripts/bench/catalog-bench.mjs --sizes 100,1000` builds disposable
catalogues of that many synthetic apps under the system temp directory,
starts several `php -S` workers over each (separate processes, so the lock
is contended for real), runs concurrent list, read, publish, update and
mixed load, and prints p50/p95 latency, lock wait and hold, cache rebuild
time and disk usage as a table and as JSON. `--api <dir>` measures a copy
of another revision, which is how a before/after pair is made without
touching the working tree; `--label` names the run in the JSON. The thresholds
below come from the historical 2026-09-11 benchmark runs
(before and after the round-2 repair, 100 and 1,000 apps, with the machine
they ran on); the numbers depend on the machine. Note what the design
implies before reading them: every request re-reads every `app.json` under
the lock, so per-request cost grows with the catalogue, and a cold cache
inspects every bundle once.

### Thresholds

`timings.thresholds` on `/api/health` names what a request should stay
under, so an operator's probe can compare its own request's numbers with
them. There is no alerting here: the probe decides what to do. The values
come from the historical 1,000-app "after" benchmark run of 2026-09-11
(Ryzen 9 9950X3D, Windows 11, PHP 8.4.15, four `php -S` workers, eight
requests in flight):

| Threshold | Default | Where it comes from |
|---|---|---|
| `lockWaitMsP95` | 1000 | Lock wait p95 at 1,000 apps under that load was 564–827 ms in the read phases and 1,160 ms in publish (which also inspects the upload). A probe waiting longer than a second is behind a queue the design cannot drain: every request re-reads every `app.json` under the lock. |
| `lockHoldMsP95` | 350 | Lock hold p95 at 1,000 apps was 193–346 ms, almost all of it the boot (reading every folder, p50 170–250 ms). A hold past this on a warm catalogue means a rebuild, a sweep batch, a slow disk, or more apps than the design is sized for. |
| `warmRebuildCount` | 0 | On a warm catalogue no bundle is inspected: `rebuild.count` is 0 unless a bundle changed or the periodic sweep ran (`rebuild.swept` says which). A probe seeing rebuilds on every request is the round-1 defect back. |

Override any of them in `data/config.json`:

```json
{ "timingThresholds": { "lockWaitMsP95": 2000, "lockHoldMsP95": 600, "warmRebuildCount": 0 } }
```

The scale envelope these runs show: the per-request boot is ~0.2 ms per
app on that machine (17 ms at 100 apps, ~250 ms at 1,000), and because
requests serialise on the lock, throughput at 1,000 apps is about 4–6
requests per second whatever the worker count. Up to a few hundred apps the
catalogue is not the bottleneck; at 1,000 it serves, with latencies of one
to two seconds under eight concurrent clients; beyond that the design's
next cost is the per-request read of every `app.json`, which only a
persisted index would remove. The 10,000-app size was not run in this
round.

## Backup and restore

`backup.php` makes a backup a product operation rather than a file copy:

```bash
php apps/softn-api/backup.php export  /backups/softn-2026-09-11.tar   # or .zip
php apps/softn-api/backup.php verify  /backups/softn-2026-09-11.tar
php apps/softn-api/backup.php restore /backups/softn-2026-09-11.tar --into /srv/site/data
```

The data directory is `SOFTN_DATA_DIR`, else `data/` beside `api/`; `--data`
names another for an export. Export takes the catalogue lock — the same
`flock` every request takes, so requests wait while the snapshot is made
and nothing is half-committed in it — and `storage.lock`, so no request is
inside an app's store either, checkpoints each app's
`storage.sqlite` so its WAL is folded into the main file, and writes every
metadata file, bundle, picture and database into the archive. It leaves out
what is not data: the lock files, the rate-limit counters
(`ratelimits/`, which requests rewrite under locks of their own while an
export runs) and the seeding flag, the rebuildable `cache/`, the temp
siblings a killed writer leaves (`.json-…`, `.upload-…`), retired folders
and SQLite's `-shm`. Inside the archive,
`softn-backup.json` lists every file with its size and SHA-256, every app
with its versions' files and digests, and a digest of that list. Export
reads its own archive back and verifies it before reporting success.

`verify` checks an archive against its manifest and refuses it on the first
difference: a file missing or added, a byte out of place, a manifest edited.
`restore` verifies first and writes nothing on failure; then it extracts
into a staging folder beside the destination, hashes what landed, takes the
destination's catalogue lock and moves the files in. The destination must
be absent or empty (the lock files, and the `.htaccess` and `README.txt` the
site build ships in `data/`, do not count, and the archive's copies replace
them; nor does the server's own `data/.env`, which no archive holds and a
restore leaves as it is); `--force` replaces what is there. Nothing the destination held is
deleted until every restored file is in place: each is moved aside first and
put back if a step fails, and the staged files are kept so the restore can be
finished by hand. The restored folder is booted
once, which rebuilds the bundle cache, and the inventory the catalogue then
lists is compared with the one the archive promised — every slug, every
version's file and digest — so "restored" means "serves the same apps".
Exit codes: 0 done, 1 usage or I/O failure, 2 refused (verification, or a
destination that is not empty), 3 restored but the inventory differs.

The archive holds `config.json` — the admin key and the visitor-hash salt
— and every edit-key hash: keep it as private as `data/` itself. A restore
into a running installation needs the API's workers to be on the same
`SOFTN_DATA_DIR`; they pick up the restored catalogue on their next request.

## Existing SQLite installations

On the first catalogue request, an existing `directory.sqlite` is imported
under the catalogue lock into per-app JSON and `categories.json`. Versions,
comments (including hidden ones), ratings, counters and edit-key hashes are
preserved. Existing app.json files take precedence, so an interrupted import
can resume without replacing completed files. A `directory-migrated.json`
marker prevents later imports. The original SQLite file is retained as a
backup and is no longer used after migration. Stop old API workers during the
upgrade: older code writing SQLite does not acquire the new lock. Back up
`data/` before deploying; do not delete the marker while the backup remains.
Transient rate-limit windows restart at migration. Apps' own `storage.sqlite`
files are unchanged.

## Ownership

There are no user accounts. Publishing returns a 40-character **edit key**;
whoever holds it can update the listing, upload a new version, replace the
thumbnail, unpublish, or bring back an app they unpublished. The server stores only a hash of the key. The site
keeps the keys it has been given in the browser's local storage, which is how
"Your apps" on the publish page finds them again.

The hash is a plain, unsalted SHA-256, compared in constant time, and that is
deliberate: the key is 160 bits of `random_bytes`, so there is nothing for a
dictionary or a rainbow table to find and no brute force to slow down. A
password hash (bcrypt, Argon2) would add about 100 ms of CPU to every owner
request for no gain; do not "upgrade" it.

Moderation uses an **admin key**, generated into `data/config.json` on first
run and sent as `X-Admin-Key`. Seeded demo apps have no edit key, so only the
admin can change them.

A key can be replaced. `POST /api/apps/{slug}/key` with the current key
in `X-Edit-Key` answers `{"editKey": …}` with a new one, and from that
request on the old key is refused everywhere it worked: the owner routes,
and the publisher's side of the app's own storage, for every browser,
script and backup that holds it. The site's "Replace key" button calls it.
Do this for a key that may have been seen by anyone else: until 2026-10
an app's markup could reach the page's `window` on the site's origin,
where the site keeps the keys it was given, so a key kept in a browser
that played someone else's app before then may have been copied. It is
rate-limited per visitor like a new version (`limits.rekey`, thirty an
hour), counted after the key is checked. A backup restored from before a
replacement brings the old key's hash back with it. A replacement is first
come: someone who copied a key can replace it too, and the owner's key is
refused from then on. Only the admin can give such an app back, by issuing
the owner a new key with the admin key, as for a lost one.

A lost edit key cannot be recovered, only replaced: the admin can do
everything the key did, and can issue a new one with the same route and
`X-Admin-Key`, which is not rate-limited. An app with no key (a seeded
demo, a folder the operator added) is the site's, and the route refuses
it with a `409` rather than hand it to whoever receives a key. To rotate
the admin key, replace `adminKey` in `data/config.json`; the next request
reads it.

Visitors are identified by a salted hash of their address, used for rate
limits and one rating per person per app. An IPv6 address counts as its /64
for both, since a subscriber picks a fresh address in their prefix at will.
Nothing else about a visitor is kept.

## Publishing a listing thumbnail

To give an app a public directory picture on upload and on every new Git
version, put the image in the bundle and name its path in `manifest.json`.
Commit both files for Git publishing. For example, a bundle containing
`index.html` and `assets/card.png` can use this manifest.

```json
{
  "name": "Notebook",
  "version": "1.0.0",
  "engine": 2,
  "main": "index.html",
  "thumbnail": "assets/card.png"
}
```

The path is case-sensitive, relative to the bundle root and uses forward
slashes. Include the frontend directory in the path if the picture is in
one. Absolute paths, URLs, query strings, fragments, control characters,
empty segments and traversal are refused. The server reads only the named
archive entry. A filename alone never opts a project into thumbnail updates.

For `POST /api/apps` and `POST /api/apps/{slug}/versions`, a separate
multipart `thumbnail` file or JSON `thumbnailBase64` overrides the picture
for that submission. Keep the declared picture valid even with an override.
Omit both sources on a new version to preserve the current picture.
Pushing identical files to Git remains a no-op. To change just the image
use `POST /api/apps/{slug}/thumbnail`. Both update routes require the
owner's edit key in `X-Edit-Key`. Authorise publishing separately from
any permissions an agent holds inside the running app. Keep keys out of
the bundle, repository, URL and screenshots.

The directory checks PNG, JPEG, GIF and WebP headers and uses its configured
thumbnail budget. The defaults allow 2,097,152 bytes, 8,192 pixels per side
and 16,000,000 pixels in total. Images are public, including any embedded
metadata, and pass through the credential checks. Invalid declarations,
missing files and invalid images are refused before a version is accepted.
Read the returned app's `thumbnail` URL after an update. Its cache key
changes even if two replacements arrive within the same second.

### Smaller pictures

`GET /api/apps/{slug}/thumbnail.webp` with `w=200`, `320`, `640` or `960`
answers with a WebP that many pixels wide, at quality 60. PHP's GD makes it the
first time it is asked for. It is kept in the app's folder as
`backend-cache/picture-w<width>-q<quality>-<digest>.webp`, where it goes when the
picture is replaced or the app is removed, and is in no export. The pictures of
45 apps come to 5,927 KB, and their copies to 1,594 KB at 960, 967 KB at 640,
331 KB at 320 and 158 KB at 200.

The address works without the `.webp` as well. The ending is there for a network
in front of the site: Cloudflare keeps files by their ending. An address whose
`v` is the picture's own, as in the `thumbnail` the API gives, is kept for a day.

The picture itself is sent when it is no wider than that, when it is an SVG, a
GIF, an animated PNG or WebP, or a photo its Exif shows turned, and when the
copy comes out no smaller. An empty file records that, so it is tried once. The
file is written before the picture is decoded: one that ends the PHP process is
not tried again.

Anyone may publish a picture, and the libraries that decode it use time and
memory that PHP does not limit. So the file is read first, and only an ordinary
one is decoded: a JPEG of at most 20 scans, a lossy WebP without transparency,
and a PNG whose data is no more than its size calls for. A PNG or a WebP goes to
the decoder without its text, colour profile and other metadata. Every other
picture is sent as it is. The slowest of 16 megapixels, the most an upload
may have, took two seconds, and the process 154 MB.

The picture itself is also sent when the host has no GD with WebP or
`memory_limit` is too low: the size is read from the header first. A PNG or a
WebP takes 8 bytes a pixel to decode and a progressive JPEG 10, so 128 MB is
enough for about 11 megapixels. One picture at a time is decoded for the whole
directory (`pictures.lock`). No other lock is held meanwhile. Others get the
picture itself, marked `no-cache` so that the next view asks again. To have no
uploaded picture decoded on the server, put `imagecreatefromstring` in PHP's
`disable_functions`.

Run `node --test test/publishing-integrity.test.mjs test/git-push.test.mjs`
from this directory with PHP and Git on PATH. The tests use temporary
repositories and a local PHP server with disposable app keys.

## Publishing with git

An app with an edit key is a git remote that takes pushes:

```
git remote add softn https://my-app@softn.com/api/git/my-app.git
git config --unset remote.softn.fetch
git config remote.softn.push HEAD:refs/heads/main
git config remote.softn.skipFetchAll true
git config http.postBuffer 64M
git push softn
```

The remote's push refspec makes a plain `git push softn` publish the commit checked
out, from any branch. Without it git answers that with `git push --set-upstream softn
main`, and a branch that follows it pulls from the directory from then on: every `git
pull` then fails, as the directory serves no fetches, and its answer says how to undo
that. `skipFetchAll` leaves it out of `git fetch --all` and `git remote update`. In a
project with no other remote git asks the directory whatever the branch is set to,
and the answer says that too: there is nothing to pull.

The second line takes away the fetch refspec `git remote add` writes. The directory
has no use for it, and with it every push leaves `refs/remotes/softn/main` behind,
which `git push --force-with-lease softn` compares with what the directory offers
(nothing) and refuses as "stale info", every time after the first. Every line, and
the two commands below that push a tree, run as they are in Command Prompt,
PowerShell and a POSIX shell.

A repository's top folder is the bundle's: `manifest.json` is there. A commit with
none there is refused before anything else in it is looked at, naming the folders
nearest the top that have one, with the line that publishes one of them alone
(`git push softn "HEAD:<folder>:refs/heads/main"`, the folder's tree pushed as it
is); a folder whose name is not
plain letters, digits, spaces, `.`, `_` and `-` is named and left out of the line,
which is pasted into a shell. Each push to `main` makes a new version from the files of the
commit pushed, its subject as the notes (git's subject: the first paragraph on one
line, from the encoding the commit names), by the same road as `POST /api/apps/{slug}/versions`: the `version` rate
limit, `requireRoom`, `Bundle::inspect`, the storage-policy check and
the version limit. A refusal reaches the terminal as a `remote:` line. A push whose
files are the latest version's makes no new version: the bundle is written the same
way each time, and where the latest version came from the Publish page, zipped some
other way, the two are compared file for file (`Bundle::sameFiles`: names, sizes and
checksums first, then the bytes).

**A push that is not built on the live version.** With no refs to offer, git never
sees a push as "not a fast-forward", so a clone that never got the last version
would put its old files back live without a word. The directory keeps no history
to refuse it by. What it keeps of a pushed version, beside the app (`pushed` in
`app.json`'s `app`), is the commit that was pushed and that commit's tree. The next
push is published as always, and is told on a `remote:` line when neither that
commit nor a commit with that tree is in the history it sent: the version's number
and when it was published, and that someone else's changes, or the person's own from
another computer, are not in the new one. The tree counts as well as the commit so
that a reworded or squashed commit is not reported. Nothing is said where it cannot
be told: a push with no history (a shallow clone, a tree, a single commit), a
history of more than 10,000 commits, or a live version that was uploaded.

**How many versions an app keeps.** `maxVersionsPerApp` (50) counts the versions an
app has, not their numbers, which carry on from the latest. A new version past it
takes the place of the oldest, by any route: its bundle is removed once the new one
is in place, and the answer says which went (`droppedVersions`, and a `remote:` line).
Version 1 stays, and so does a bundle the operator put in the app's folder by hand:
only a `vN.softn` the directory wrote goes. One goes for each new version, however
far over the limit an app is, so lowering the limit stops apps growing and does not
delete dozens at a stroke. A project pushed often is not stopped for good, and disk
use is what it was, the limit times the largest bundle.

This is the edit key's one power that cannot be undone. Someone with a stolen key can
push an app's history out at the `version` window's rate, a version the operator
uploaded with the admin key included, and can push their own version out of the
record afterwards. The owner's copy and the site's backups are what bring it back. A
site that would rather refuse a new version, as it always did, sets
`dropOldVersions: false` in `data/config.json`.

**The key.** The password is the app's edit key, so the app must be published
first (by the publish page or the API), which is what shows the key. Keys are
always generated here, and each app has its own: a key a person chose would need
a password hash and could still be guessed, and one key across apps opens every
one of them when it leaks. The app's name is the username in the remote, which is
what makes git's credential helpers keep a key for each app; with no username they
keep one for the host, and a second app's key replaces the first's. The key does
not go in the address, or it would be in the repository's config in plain text. A
wrong key is counted (`limits.gitKey`). Git asking with no key, as it always does
first, is not. Replacing a key refuses the next push until git is given the new one.
An address that names no app is answered before any key is asked for, with a 200
and the reason where the refs would be, which git shows as `remote error: …`; a 404
it shows as "repository not found" and none of the words. An app that plays on its
own site is answered the same way, once its key is found good.

**Nothing is stored but the version.** The directory tells git it holds nothing, so
each push carries all it needs, and only the commit pushed is read. There is no
repository to back up, erase or fill, and what is in a project's history and not in
its last commit is not kept or shown. That is also why `git clone` is told to
download the source from the app's page instead. The cost is that a push sends the
whole history: past 50,000 objects, or 256 MB expanded, it is refused, with the line
that sends the latest files alone (`git push softn "HEAD^{tree}:refs/heads/main"`:
the commit's tree, pushed as it is, which a git server would not put on a branch and
which here is simply the files to publish; such a version has no notes). That line
is given only to a push that carried a history. One too large to be read at all is
told both cases, as nothing of it was looked at.

**What a push may hold.** Only `main` is published, and it is published whatever
else the push names. Another branch and a delete are refused, each with what to
do. A tag is answered as taken and is not kept, with a line that says so: git sends
tags along by itself with `push.followTags`, every one of them each time, as the
directory offers no refs, and a tag turned away made git exit in failure for a
version that had been published. The refs of a push are not counted: each is
answered for, up to 1 MB of answers.
Left out of the bundle: `.git*` in any folder (`.gitignore`, `.gitkeep`, `.github/`),
and `.DS_Store`.
Refused: symbolic links and submodules, which point outside what is being published;
a name a bundle cannot hold; and what holds secrets, as everything published can be
read by anyone (below).

**Secrets.** The same for a push and for a bundle sent to `POST /api/apps`,
`POST /api/apps/{slug}/versions` or a remix (`Secrets` in `lib/bundle.php`), each
refusal naming the file and what to do:

- a backup of edit keys, as the site's "Download backup" writes it: by its name
  (`softn-edit-keys*.json`) and, under any name, by the `"format": "softn-edit-keys"`
  it begins with. Saved into a project and committed, it was published, and every
  app it named could be taken by anyone;
- any file that holds a key that came with the request, the edit key or the admin
  key, as its own characters (in either case, or as UTF-16);
- any file that holds the edit key of any app in the directory, which need not be
  the app being published: a list of one's keys pasted into a note has no marker
  and none of the keys the request came with (below);
- a file that is credentials by its name: `.env` and its kin (not `.env.example`),
  `id_rsa` and the other SSH key names, `*.pem`, `*.key`, `*.ppk`, `*.p12`, `*.pfx`,
  `*.jks`, `*.keystore`, `*.kdbx`, `.npmrc`, `.netrc`, `.pgpass`, `.pypirc`,
  `.htpasswd`, `.git-credentials`, `.aws/credentials`;
- a file that begins as a private key does (PEM's first line, or PuTTY's).

Not seen: a key inside an archive in the bundle, or written some other way. A
bundle already in the directory is not looked at again.

**Any app's key.** A key is forty hex characters, so every run of exactly forty in
a file, all in one case, is hashed as a key is (`Secrets::look`), and the digests
are compared with the hashes the directory keeps once the catalogue is open
(`Apps::refuseKeysOf`). A match refuses the bundle, naming the file and neither the
key nor its app; nothing that may be a key is logged or kept. An unpublished app's
key counts, as it still opens the app; a key that was replaced does not.

A git commit id is the same forty characters, and a lock file or a list of
checksums can hold tens of thousands, none of them a key. So the first 2,000 runs
of a file are hashed, and 20,000 in a bundle (`MAX_KEY_LIKE_IN_FILE`,
`MAX_KEY_LIKE`). Past either, the rest are not looked at and the files are
published as they are: a key that someone pasted into a note is among the first
few runs of its file, and one file cannot use up the bundle's share. What that
costs, measured on PHP 8.4 with no debugger: 20,000 runs are 3 ms of hashing,
640 KB held and 2 ms of lookups under the catalogue. Finding the runs is the larger
cost and goes by the bundle's size, not by the caps: 45 ms more for a bundle of
4,000 files and 31 MB that does not compress, 0.25 s for 127 MB of source text, and
0.55 s for the worst there is, 127 MB of runs one character short of a key. It is
done without a pattern, so it is the same with PCRE's JIT off, where a pattern
took 4 s.

*What the refusal tells.* Anyone can publish, so anyone can put strings in a
bundle and learn from the refusal that one of them is the key of some app here:
up to 20,000 strings a request, at the `publish` and `version` limits, and with one
string a file, which string. It does not say which app. That is no help in
guessing a key, which is 160 random bits. It is of use to someone who already
holds a string that is a key and does not know it, such as a list of strings
gathered from public code: before, each had to be tried against each app. Trying a
key against one app (`X-Edit-Key` on a route that needs the owner) is not counted
by any limit today, which is the nearer way in for a key found beside its app's
name. Digests are compared and never keys, so how long the comparison takes says
nothing of a key. A site that would rather not answer the question sets
`"refuseAppKeys": false` in `data/config.json`, and is back to refusing only the
keys a request came with.

**Git LFS.** A file kept in LFS is a pointer in the commit, a few lines under 1 KB,
and the file itself goes to an LFS store that this is not. Published, the pointer's
text would be where a picture should be, and the push would say it went through. So
a pointer is refused by name, and `POST /api/git/{slug}.git/info/lfs/objects/batch`,
which git-lfs asks before the push, answers 404 with a `message`, which git-lfs shows
in place of its own "Repository or object not found". The way out is the app's files
out of LFS (`git lfs migrate export --include="*.png" --everything`, which rewrites
the commits that hold them), or the update page.

**Reading a pack.** This runs no git, which a shared host may not have. A pack comes
from whoever holds the key, and `POST /api/apps` hands out a key to anyone, so a key
is no barrier and these limits are what stand. An object is refused past what it
declares, a delta past its declared size before a byte of it is made, and the pack
past its checksum. Objects go to a spool file as they are made, so the largest takes
no more memory than the smallest; only a delta's base and the delta are in memory,
and the folders a walk has open on its way down. Each is measured against
`memory_limit` before it is read: past it PHP ends the request with a fatal error,
which git shows as a bare 500 and then "Everything up-to-date", so what would not
fit is refused in the terminal. A delta's refusal ends with the line that sends the
latest files alone, which sends no earlier copy for a delta to be made against; a
push that is those already is sent to the update page instead. At
128 MB the largest delta git makes for a 50 MB file fits; at 64 MB it is refused.
A folder can be 1 MB however little of it is read, so 40-odd nested ones are past
48 MB. The search for an app's folder, when the top has no `manifest.json`, holds a
path for each folder still to look in, so it skips a path past 4,096 bytes and looks
in no more than 1,024 folders. An object past 50 MB is refused wherever it is in the
history, with the same line when there is a history for it to be in.
Bytes kept stop at 256 MB and bytes gone through at 1 GB, which is what holds the
time: an object sent twice is kept once, and one step of a delta counts as 32 bytes.
Deltas waiting for a base stop at 16 MB, as they wait in memory. A tree can name
another twice, so the walk counts every name it meets, to 8,000, and a folder stops
at 1 MB and a path at 4,096 bytes. The temp disk is looked at past the first 32 MB of
spool and every 32 MB after it, against `minFreeBytes`.

The `version` window is counted before the body is read, for any push; git's 4-byte
probe is not a push. The body and the pack are read outside the catalogue lock, which
is taken only to record the version and held from then on, so main may be named only
once in a push and the work is done at most one time. `no-thin` is offered and
`ofs-delta` is not, so a delta names its base and that base is in the same pack.

**The host.** Apache keeps `Authorization` from PHP run as FastCGI or CGI;
`api/.htaccess` hands it on, by a rewrite rule, since `CGIPassAuth` is a 500 on a
host that forbids it. nginx passes it, and the shipped `nginx.conf.example` sets the
`client_max_body_size` a push and an upload need, which is 1 MB unless it is set.
Both shipped sets of rules leave `/api/git/{slug}.git/...` to the API: a `.git` at the
end of a folder's name is not the dot folder they refuse.

A push over 1 MB comes in chunks with no length unless `http.postBuffer` is raised,
which is why that line is in the commands. What PHP is handed of a chunked body,
measured on Apache 2.4.58, PHP 8.3 and nginx 1.24:

| Host | A chunked body |
| --- | --- |
| nginx, mod_php | Arrives whole |
| Apache `mod_fcgid` | Arrives whole, as far as `FcgidMaxRequestLen`, which has to be raised for uploads anyway |
| Apache `mod_proxy_fcgi` (PHP-FPM) | Arrives empty unless Apache has the whole of it at once, which a body over a few KB does not |
| Apache classic CGI | The connection fails, and git itself says to raise `http.postBuffer` |

With the line in the commands, git sends a length and every one of these works. An
empty body gets a `remote:` line that says what to do, and a failed report, so no
client takes it for a success. That holds while the route takes less than 64 MB,
45.6 MB at the default `maxBundleBytes`: git then sends pieces only for a push too
large anyway, and is told so, with the line that sends the latest files alone and
what it means if those alone are too large. A
`maxBundleBytes` past about 45 MB takes the route past 64 MB, and on these hosts a
push between the two then reaches PHP empty; the 64M in the site's commands would have
to rise with it. Clients other than the git command have no such
setting: libgit2 (the library under some desktop tools) and dulwich send chunks, so
on `mod_proxy_fcgi` they get through only when the whole body reaches Apache at once,
and are otherwise told they cannot publish there. On classic CGI their connection
fails. isomorphic-git sends a length, and works everywhere.

**Do not cure that with `proxy-sendcl`.** Setting it from `.htaccess`
(`RewriteRule ^ - [E=proxy-sendcl:1]`) does make Apache spool a chunked body and hand
it to PHP with a length, and it is the obvious fix, and it was tried. Nothing limits
that spool: `LimitRequestBody` in `.htaccess`, a `<Directory>`, a `<Location>` or at
server level did not stop a body past it, and 1.2 GB went through with Apache's own
default in force. The spool is written before PHP or any key is looked at, so anyone
could fill the temp disk of the host.

**Cloudflare.** Not tested. It sits in front of softn.com, so this is what to look at
if a push fails there and not on the origin. A bot challenge is something git cannot
answer. Cloudflare's docs say Bot Fight Mode cannot be skipped by a WAF custom rule or
a Page Rule and covers the whole domain, so if it is what stops a push, the choice is
to turn it off, or Super Bot Fight Mode on a paid plan, which does take a Skip rule for
`/api/git/`. Its limit on a request body, 100 MB on the free plan, is above what a
push can be here.

## Routes

`GET /api` returns this list as JSON.

| Route | What it does |
|-------|--------------|
| `GET /api/apps` | Search and browse. `q=`, `category=`, `tag=`, `author=`, `cap=nonet\|none\|storage\|worker`, `sort=trending\|newest\|top\|remixed\|runs\|name`, `first=` (up to 12 slugs with commas between them, listed before the rest), `page=`, `perPage=` |
| `GET /api/apps/{slug}` | One listing, with its versions |
| `GET /api/apps/{slug}/bundle.softn` | The bundle. `v=` picks a version, `sha256=` pins its digest (a 404 when the version's bytes are no longer those), `download=1` sends it as an attachment. Carries an `ETag` and answers `If-None-Match` with a 304; `HEAD` gives the headers alone. See "Caching a bundle" |
| `GET /api/apps/{slug}/thumbnail`, `/icon` | Pictures. `thumbnail.webp` with `w=200`, `320`, `640` or `960` asks for the thumbnail that many pixels wide; any other value is ignored. See [Smaller pictures](#smaller-pictures). The URLs carry an opaque `?v=` cache key because pictures are cached: a thumbnail asked for with its own key for a day, anything else for ten minutes. The server sends `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` and `X-Content-Type-Options: nosniff` to prevent active content on the site's origin. |
| `GET /api/apps/{slug}/source` | The bundle's source files, for the app page's viewer |
| `GET /api/apps/{slug}/comments`, `/rating` | Comments (paged) and the rating summary |
| `GET /api/categories` | Categories with counts. The site-owned ones (Games, Examples, …) are refreshed on every request so renamed core categories reach existing directories |
| `POST /api/apps` | Publish. The bundle goes as a multipart field named `bundle`, as the raw request body, or as `bundleBase64` in JSON; other fields are `name`, `description`, `author`, `category`, `tags`, `notes`, `primary`, `parent`, `thumbnail`. `parent` is the slug of the app remixed, or its name when exactly one app has it. Answers with the listing and its `editKey` |
| `POST /api/apps/{slug}/versions` | A new version of the bundle (`X-Edit-Key`), with optional `notes` and `thumbnail` or `thumbnailBase64`. See [Publishing a listing thumbnail](#publishing-a-listing-thumbnail). |
| `GET /api/git/{slug}.git/info/refs`, `POST /api/git/{slug}.git/git-receive-pack` | `git push`, with the edit key as the password. See "Publishing with git" |
| `POST /api/git/{slug}.git/info/lfs/objects/batch` | Always 404 with a `message` that git-lfs shows: files kept in LFS are not taken. See "Publishing with git" |
| `PATCH /api/apps/{slug}` | Change the listing's fields (`X-Edit-Key`). `hiddenRemixes`, a list of the app's remixes, takes those off its page and out of its remix count (in trending too) without changing `updated_at`; it is the whole list, and a name in it that is not a remix of the app is dropped. The page's detail names them as `hiddenRemixes`, so the owner can put them back. In the categorized layout a new `category` or `subcategory` moves the app's folder, and answers `409` with nothing changed when the folder cannot move there |
| `POST /api/apps/{slug}/thumbnail` | Replace the picture (`X-Edit-Key`) |
| `DELETE /api/apps/{slug}` | Unpublish (`X-Edit-Key`): the app is hidden and keeps its slug, its versions and its key, and `PATCH` with `{"hidden": false}` and the same key brings it back. An app the site owner took down (with the admin key or by hand), or one unpublished before the directory kept who did (`app.hidden_by`), is theirs to bring back: the edit key is answered `403`. With `?purge=1` and `X-Admin-Key`, its folder is removed, and its slug is listed in `retired-slugs.json` and never given to another app: visitors' browsers keep a `/play/` app's records and settings by its address, so the next app of that name would have had them. A demo the seed retired takes its own slug back when it is filed again |
| `POST /api/apps/{slug}/key` | Replace the edit key (`X-Edit-Key`, or `X-Admin-Key` for a lost one). Answers with the new key; the old one is refused from then on. See "Ownership" |
| `POST /api/apps/{slug}/remix` | Publish a new app that records this one as its parent. Same fields as publish; the bundle is optional and defaults to the parent's |
| `POST /api/apps/{slug}/comments` | `{name, body}` |
| `POST /api/apps/{slug}/rating` | `{stars}`, one per visitor |
| `POST /api/apps/{slug}/runs` | Counts a play: every opening counts, refreshes and repeat visitors included, and that is the number an app's page shows. Trending goes by visitors instead, once a day for each visitor and app, so one client cannot move an app up that order (runs weigh three there). The day's visitor-and-app pairs are kept as hashes in `cache/runs-<day>.log`, noted once the run is stored and removed the next day; past 8 MB in a day no new visitor is counted. `204`, or `429` past the rate limit, or `503` when the catalogue cannot be written |
| `POST /api/apps/{slug}/storage` | The app's own storage, see below |
| `GET /api/apps/{slug}/storage`, `/storage/{collection}` | What an app has stored: collection names and counts, then a page of one collection |
| `GET /api/README.md` | This file |
| `POST /api/categories` | `{name, description, emoji}`: a suggestion, from anyone (five an hour from one address). It is usable at once, marked as suggested; the site owner approves, renames or hides it with the admin key. A name a slug cannot hold (one not in Latin letters) gets an id of its own |
| `GET /api/health` | Folder catalogue/cache backend, ZIP support, whether `data/` is writable, `siteOrigin`, the proxy settings and `warnings` an operator should read before the site is public |

`/app/{slug}` (no `api`) is a share page: the listing rendered as HTML with
Open Graph tags, for links pasted into chat. `/play/{slug}` is where the app
runs; see "Playing an app" below. Both are also reachable as
`GET /api/page/app/{slug}` and `GET /api/page/play/{slug}`.

## Playing an app

Play on the site goes to `/play/{slug}`. That page is the single-app shell —
the small runtime `apps/softn-single` builds, which the site build places
under `/play/` — served by this API with the app's configuration written into
the document:

```html
<script type="application/json" id="softn-runtime-config">
{"version":1,"id":"snake-game","title":"Snake",
 "bundle":"/api/apps/snake-game/bundle.softn?v=3&sha256=…","sha256":"…",
 "loadingText":"Loading Snake…","theme":"dark","permissionMode":"prompt",
 "directory":{"runs":"/api/apps/snake-game/runs","storage":"/api/apps/snake-game/storage"}}
</script>
```

It is the same shape a standalone deployment's `runtime.config.json` has,
so the shell holds it to the same rules: every location is a path on this
origin, and anything else stops the load. What it buys over the full
runtime at `/web/app/{slug}`: no launcher, catalogue, tab bar or bundle
cache in the download, no round trip for a config file, and a bundle named
by version and digest with the digest pinned — so the browser may keep it
for the day the API allows, a version whose bytes change gets a new address,
and the shell still refuses bytes that are not the ones published. The shell counts the run on the `runs` endpoint once the app is
up, and reaches the app's own database through `storage`, which is named
only when the app declared that capability. The page wears the same slim
bar the runtime draws over every app: the way back to the directory and to
the app's page, the menu, fullscreen, and a fold-away. It carries the app's
name as its title and `<meta name="softn:app">`; an unpublished or unknown
name is a real 404. The bare `/play/` redirects to the directory. When the
directory has a problem, `/app/{slug}` and `/play/{slug}` answer it as a page
with a way back, at the status the API would give: they are links a person
followed. The API's own routes stay JSON. A `categories.json` that cannot be
read does not stop them: the listing, `GET /api/categories` and these pages go
on with the built-in categories, the file is left as it is for you to mend, and
what would write to it answers 503.

An app runs with every capability it declares withheld until the visitor
allows it on the bar above the app. **Trusting** an app removes that bar:
its play page is served with `"permissionMode": "preapproved"` — the same
setting the [PHP single-app host](../../docs/engineering/SINGLE_APP_PRIVATE.md) has —
and the shell grants what its `permission.json` declares from the start.
Trust is the operator's alone to give, and it is given on the server, by
hand, in the `app` object of the app's own `app.json`:

```json
{
  "schemaVersion": 1,
  "app": { "slug": "snake-game", "name": "Snake", "trusted": true, … },
  …
}
```

No route sets that key — publishing, patching and remixing never write it —
and the catalogue carries it along when it rewrites the file for a run
count or a comment. A new version uploaded with the edit key **removes** it:
trust is the operator's word about the bundle they looked at, and the
publisher's next upload (new code, perhaps new capabilities) is not that
bundle. Set it again once you have looked at the new version. A version the
admin uploads, or one the operator drops into the app's folder, keeps it. Only the JSON `true` counts; `"true"`, `1` or a missing
key read as untrusted, so a typo fails closed. The listing reports the
setting as `trusted`, and the app's page on the site says so under "What it
asks for". Remove the key, or set `false`, to take the trust back. Edit the
file the way the data README says: with the API stopped, or holding
`catalog.lock`. A linked app (`play_url`) has no play page here; `/play/{slug}`
redirects to its address. Keep in mind what the bar was for before trusting
an app whose author you are not: a trusted app with `net` reaches every host
its declaration allows, on every visitor's connection, without asking them.

## Caching a bundle

A bundle response carries `ETag: "<sha256 of the archive>"`. A request with
`If-None-Match` naming that tag (weak `W/` tags and `*` count too, as RFC 9110
§13.1.2 prescribes for this header) is answered with a bodyless `304` that
repeats the `ETag` and `Cache-Control`, so a runtime or a cache that already
holds the bytes never downloads them twice.

That works from another origin too. Every route anyone may call allows any
origin (the owner routes are the exception; see "The site's own address"),
the preflight allows `If-None-Match` (which is not CORS-safelisted, so a
browser would otherwise refuse to send it), and `ETag`, `Content-Disposition`
and `Retry-After` are exposed, so a page elsewhere can read the tag,
revalidate with it, name a download, and honour a rate limit.

Only one shape of URL is cached. `bundle.softn?v=N&sha256=<digest>` is the
address the API hands out for a version (the play page's `bundle`, and
`bundle` on each of an app's `versions`): it is answered with the bytes of
that digest or with a 404, never with other bytes, so it is
`public, max-age=86400` — a day, not immutable, because an unpublish or an
admin purge has to reach every cache within a day. Every other shape is
`no-cache, must-revalidate`, so every use asks the server, and the answer is
usually the 304: `bundle.softn` with no `v=` is the latest version, which the
next publish moves, and `bundle.softn?v=N` alone can name other bytes
tomorrow, because the seed replaces a demo's v1 in place when the demo
changes, and a demo the seed retired and filed again starts again from v1
under the slug it had. That address used to be held for a day, and a cache that
kept the old bytes made the play page, which pins the digest, refuse the
app as tampered with until the copy expired. An empty `v=` or `sha256=` is
the same as none; a `v` that is not a whole number from 1 (`latest`, `0`)
and a `sha256` that is not 64 lower-case hex digits answer 400 rather than
being read as something else.

`HEAD` on either URL returns the status and headers a `GET` would, `Content-Length`
and `ETag` included, with no body. `Range` requests are not implemented: the
response says `Accept-Ranges: none`, a `Range` header is ignored, and the whole
archive is sent with a 200 on every host (Apache would otherwise slice a
script's output into a 206 on its own, which nginx and PHP's built-in server do
not). A runtime opening a bundle needs the whole archive anyway, since its
identity and integrity are the digest of every byte.

## Per-app storage

An app whose `permission.json` declares the `storage` capability gets a
database of its own on the server. A script reaches it as `softn.storage.*`
— `insert`, `get`, `update`, `set`, `remove`, `query`, `count`,
`collections`, `clear`, and `kvGet` / `kvSet` / `kvRemove` for plain keys — and every call
becomes `POST /api/apps/{slug}/storage` with `{op, ...}`. The runtime learns
the endpoint from the address it loaded the bundle from, so an app opened from
a file rather than the directory gets `{error}` back and can say so. Snake's
shared top ten and the Notes board are the worked examples.

The data is **shared**: everyone running the app reaches the same database.
What each of them may do to a collection is its **policy**, declared per
collection in the same `storage` entry and fixed at publication:

```json
{
  "permissions": {
    "storage": {
      "enabled": true,
      "collections": { "scores": "append-only", "posts": "owner-write", "notes": "private", "settings": "publisher", "*": "public" }
    }
  }
}
```

| Policy | Read | Add | Change or remove a record |
|---|---|---|---|
| `public` (the default) | anyone | anyone | anyone |
| `append-only` | anyone | anyone | the edit key only |
| `owner-write` | anyone | anyone with a visitor token | whoever added it, or the edit key |
| `private` | each visitor, their own records only | anyone with a visitor token | whoever added it |
| `publisher` | the edit key only | the edit key only | the edit key only |

`*` sets the policy for every collection not named. A new version from the
publisher may re-spell the declaration but not change what any collection
comes to, named or through `*`: people stored records under the policy they
were shown, so `POST .../versions` answers 400 naming the collections that
differ. An app that had no storage may add it, and the operator's upload
(`X-Admin-Key`) may change anything. A version that switches storage off
(`"enabled": false`) does not lift this: the policies in force are
remembered (`storage_promised` in the app's `app.json`), and a later version
that switches storage on again is held to them. Clearing a whole
collection needs the edit key under every policy. The key-value store has no
policies and is always public. Records carry `mine: true` when the visitor
asking added them, which is what an owner-write interface needs to know.

`GET .../storage`, and the `storage` summary on an app's listing, count for
each caller what the collection listing would show them: a visitor's totals
leave out the publisher's collections and other people's private records,
and `diskBytes`, the size of the files, is 0 for them. The edit key and the
admin key are shown the whole store. A visitor who may not change a
collection is told so before any record is looked up, so the answer does
not say whether an id is there.

In a `private` collection a record id belongs to the visitor who uses it:
two visitors may each keep a record called `profile`, and neither can tell
that the other has one. (Ids used to be one namespace per collection, so a
fixed id worked for the first visitor only and the next was told the id was
taken, or that there was no such record.) The record is stored under the
visitor's identity and the id together; every reply and every query on `_id`
uses the id the app gave. A record added before this, under its bare id,
stays where it is and stays its owner's to read, change and remove. Other
policies keep one namespace per collection, since their records are there
for everyone to read.

"Whoever added it" is a **visitor token**: a random string the runtime mints
once per browser, keeps in local storage, and sends as `X-Visitor-Token`.
The server keeps only a salted hash of it bound to the app, so the token is
never stored and one app's owners cannot be matched with another's. It is
custody, not an account, in the way the edit key is: clear the browser's
storage and the records stay where their policy leaves them, but nothing can
claim them again. A request without a token is refused by collections that
need one, with a message that says so. Nothing here verifies a game's
outcome: a score in an append-only collection is one nobody can alter, not
one that was earned. A publisher must never embed the edit key in a bundle to
get around a policy — the bundle is downloaded by every visitor.

## Running it locally

```bash
npm run build:site
php -S 127.0.0.1:5500 -t dist apps/softn-api/router.php
```

`router.php` stands in for the deployed `.htaccess`: `/api/` goes to PHP,
`/data/` is refused, `/app/{slug}` renders the share page, `/play/{slug}`
the play page (`dist/play/` must exist: `build:site` puts the shell there), and every static
file is served with the cross-origin isolation headers the runtime's worker
mode depends on. New folders under `data/apps/` are discovered automatically.
The optional demo seeder also refreshes bundles and pictures when its index
changes; keep `seedDemos` enabled to use that workflow. It puts back only what
it last wrote itself (`seed_category` and `seed_thumb` in a demo's `app.json`
record that): a category or a picture the operator gave a demo with the admin
key is kept. Do not delete the live app folders or lock files to refresh demos.

## Tests

```bash
npm test -w @softn/api
```

The suite starts its own `php -S` on a temporary root and exercises
publishing, versions, the edit key, comments, ratings, remixes, storage and
the share page. A separate suite starts independent PHP processes to test
concurrent plays/comments/ratings/version uploads, lock-holder termination,
folder/cache changes and SQLite migration. `admission.test.mjs` drives the
body limits (chunked, lying `Content-Length`, base64 and image budgets,
temp-file cleanup, a body larger than `memory_limit`); `proxy.test.mjs`
the trusted-proxy resolver and the rate-limit identity behind it;
`policies.test.mjs` the storage policy matrix under concurrent writers and
the edit key's confinement to the publish reply; `catalog-recovery.test.mjs`
the timings, a writer killed mid-commit, and a bundle checked before the
catalogue is taken; `catalog-warm.test.mjs` that a
warm catalogue inspects no bundle, that a change re-inspects only its own,
that the sweep is bounded, and that listing, cards and details answer
exactly as they did before the round-2 repair (`test/fixtures/catalog`,
whose `make.mjs` regenerates `expected.json` from a known-good revision);
`backup.test.mjs` export, verify and restore, tampered archives, the
`--force` rule and a restore into a deployed data folder;
`publishing-integrity.test.mjs` policies a new version may not change, a
publish or remix whose picture is refused creating nothing, a new version
that fails before it is recorded leaving nothing, `?v=` and the
digest in the address a bundle is cached under, the storage quota in bytes, a storage file that is not a database, and the demo
sync leaving a visitor's app alone; `review.test.mjs` a slow body holding no catalogue lock, a storage request holding none while it works (and an export and an unpublish waiting for it),
trust dropped by a publisher's new version, one rating per /64, duplicate
archive entries, the extension report, and no file in `api/` or a dotfile
served as itself; `thumbnail-sizes.test.mjs` the smaller pictures, with
and without GD and at 128 MB; `withheld-files.test.mjs` which files of a
withheld backend's app its visitors get; `agent-tables.test.mjs` that the owner can pair
and sign in with the tables behind agent access full; `user-content.test.mjs` the SVG icon check against
script-capable payloads, the sandboxing headers on icons, thumbnails and
bundles, literal names on the share page, and a 503 that names no path. Each
starts servers of its own under the system temp directory, with the ini
values `.user.ini` asks for, and removes them.

The suites need `php` (8.1 or newer, with `zip` and `mbstring`; `pdo_sqlite`
for the storage and migration cases) on PATH. Without it every test is
**skipped, not failed** — the site builds without PHP — and the run says so:
each test is marked skipped with the reason, and a `WARNING: php is not on
PATH …` line goes to stderr. A green run with skips has not tested the API;
install PHP and run it again (`php -v` should answer).
