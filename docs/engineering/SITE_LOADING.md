# How the site and its apps get on the screen

What a visitor waits for, and what is done about each wait. The figures that led here were taken on a line of
10 Mbit/s with 80 ms to the server and a processor slowed four times; `PERFORMANCE_MEASUREMENT.md` says how to take
your own.

## A page of the site

The front page is drawn at build time (`scripts/build/prerender-home.mjs`). Every other address of the site is answered
with the same `index.html`, and Runtime, Agent, Builder and Game Studio each have a page of their own.

- **The styles are in the page** (`scripts/build/page-styles.mjs`). A browser draws nothing until the stylesheets a page
  names have come, and it learns their names from the page. The link stays, `disabled`, so that Vite finds it when a
  part that comes later names the same stylesheet, and does not add it again after that part's own.
- **The first screen of each section is in its page** (`scripts/build/first-screen.mjs`): the bar and the outline of the
  work area, drawn at build time by the components that draw them later, so nothing moves when the section takes over.
  Runtime's is only for its start page: at an address that opens an app it is hidden.
- **The site asks early for what the address needs** (`scripts/build/page-preloads.mjs`): the files of the page it stands
  for, and its first request to the directory. `apps/softn-site/test/early-requests.test.tsx` holds these to what the
  pages really ask for; a request that differs by a letter would be made twice.
- **The front page is on the screen before React takes it over** (`src/lib/afterFirstPaint.ts`). The shelf and its first
  picture are asked for before that (`shelfAhead`), and the answer that names the picture is read first if it is there.
- **One React for the whole site.** `sameModuleRuntimePlugin` (`scripts/build/shared-assets.mjs`) says why there were two;
  the site build now stops if there are.
- **Game Studio's tabs and dialogs are files of their own** (`apps/softn-game/src/laterPart.tsx`), fetched when the editor
  is quiet or when one is opened. One that cannot be fetched says so in its own place.
- **What Agent and Builder keep for offline use is downloaded after the page is loaded and quiet**, and not on a first
  visit by somebody who saves data (`scripts/build/pwa.mjs`).

Only the site build does the first four (`SOFTN_SHARED_ASSETS` is set). The dev server, the desktop apps, the editors
inside FormLogic and an exported app are built as before.

## An app at `/play/<slug>`

1. **Before Play is pressed** (`apps/softn-site/src/lib/playAhead.ts`), an app's own page has the browser fetch the
   player and the engines that app uses, 1.5 seconds after it is loaded. A mouse that rests on Play
   fetches the app's file too if it is under 2 MB: a larger one would not be there in time, and a browser throws away a
   download that has not ended when the page is left. The play page is read for what it names and not opened, so nothing runs and no
   play is counted. Nothing is fetched for a visitor who saves data.
2. **The server says what the app runs on.** The first time a version's page is asked for, `apps/softn-api/lib/runtime_needs.php`
   reads the app's files, and keeps what it found, with the rules the player uses (`packages/@softn/container/src/engine-tier.ts`). The two are held together by one list
   of cases, `packages/@softn/container/test/runtime-needs-cases.json`. The play page names the engines, the Workers'
   scripts and the bundle in its head, and carries the same as `needs` in the player's configuration.
3. **The engines start beside the download** (`startContainerAhead`, `src/head-start.ts`). The Worker is up and its
   engine compiled when the bundle arrives. It is only a hint: the bundle's own files decide what it runs on, and a head
   start that turns out wrong is thrown away.
4. **An engine is compiled once** and shared by the page and its Workers (`src/shared-engine.ts`).
5. **The bundle is unpacked by the browser's own decompressor**, with room between the files for the page to draw
   (`BundleArchive.readAhead`, `packages/@softn/bundle-format/src/zip.ts`).

## The pictures of the apps

- **Never the uploaded picture.** `thumbSrcSet` (`packages/@softn/bundle-format/src/links.ts`) offers copies of 200, 320,
  640 and 960 pixels. The picture itself used to be the last of the list, and every screen with more than one pixel to
  the page's took it. 45 pictures of the directory come to 5,927 KB; the copies to 1,594, 967, 331 and 158 KB.
- **The address ends in `.webp`**, because Cloudflare keeps what has a picture's ending and passes the rest on.
- **A wheel turns until a picture is there** (`usePicture` and `picture.css` in `packages/@softn/brand`). It is under the
  picture, starts after a quarter of a second, turns near the screen only, and is gone once the picture is in.

A copy is made the first time it is asked for, and meanwhile the picture itself is sent. After a release that changes
the widths or the quality, ask for each copy once.

## What is kept

| What | How long |
| --- | --- |
| `/shared/assets/*` | A year: the name changes with the content |
| `/shared/container-runtime/<digest>/` (engines and Workers) | A year: the folder's name is the digest of what is in it |
| `/api/apps/<slug>/bundle.softn?…&sha256=…` | A day, so that an app that is taken down is gone within one |
| `/api/apps/<slug>/thumbnail.webp?v=…&w=…` | A day, for the same reason |
| Pages | Asked for each time, and answered with "not changed" |

Nothing in the engines' folder may carry the time of a build: one changed date gives the folder a new name, and every
visitor fetches every engine again.

A content delivery network in front of the server may leave `.wasm` and `.softn` out of its cache unless it is told
otherwise. Cloudflare does: a cache rule that makes `/shared/` and `bundle.softn` eligible, and keeps to the lifetimes the
server sends, lets it answer for them.
