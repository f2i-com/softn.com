# FormLogic hosted app runtime

This trusted shell renders a SoftN bundle inside FormLogic's sandboxed, opaque-origin iframe.
The parent retains authentication and connects named backend actions through a MessageChannel.

## Engine handoff

FormLogic selects the frame from the app manifest. Web apps open the container frame with
`index.html?format=web`. A basic JavaScript page downloads the lite engine. When a page
needs a full-engine feature such as `Intl.NumberFormat`, the frame requests the matching
engine from FormLogic over its existing port. The frame reuses that engine for later pages.

The classic shell announces `formlogic:ready` with the ZIPP version and SHA-256 from the core package's
`wasm-zipp/SOURCE.json`. FormLogic checks both values against the engine it installed before
initializing the app. The `formlogic:init` message supplies the bundle, app ID, theme, channel
port and `zippWasm` ArrayBuffer. The shell configures that source before rendering SoftN.

`ready` also announces `engines`: the engine ids this document will accept, each with the bytes
it wants (`{"zipp-web-python": {version, sha256, release}}`), or `true` where it wants none.
`init` may name one in `engine`; absent means `zipp-web-python`, which is what hosted apps have
always run, so a FormLogic that knows nothing of either field behaves exactly as before. An
engine this document does not serve is refused by name rather than replaced, and the engine that
loads must be able to run the languages its id promises — `zipp-web-python` is checked for Python
against the engine's own profile, not against anyone's records.
`hosted-runtime/runtime-manifest.json` names every engine the build serves in `engines` (with
`features` for later runtime capabilities), read straight from `src/engineInit.ts` so the
manifest and these announcements cannot drift apart.

## Narrator workspace

The web frame advertises `narratorHost: 1` in `formlogic:ready`. FormLogic enables the
adapter by sending the same flag in the approved workspace's `formlogic:init`. Narrator can
then start and stop browser dictation and speech through FormLogic. The parent keeps the
microphone stream and audio models. The workspace receives the transcript and playback levels.

For a preview, the workspace supplies a project ID or a candidate turn ID. The frame reads the
page through that app's authenticated API and mounts its HTML in a separate SoftN worker with
empty permissions and transient storage. A candidate check reports startup errors before
Narrator saves the version. An accepted page stays interactive in the workspace's preview panel.

## While the app opens

The frame shows a wheel and no words (core's `LoadingIndicator`, labelled for screen readers)
until the engine has loaded and the app's saved data has opened. `ready` also says `shown: 1`:
when the app's first page is drawn, the frame posts `{ "type": "shown" }` on its port, once. A
parent may cover the frame with its own loading view until then, its own colours and all, and
uncover it on `shown`, or on `error` with `phase: "load"`, which comes instead when the app fails
to open. A parent that never sees `shown: 1` gets no `shown` and waits for nothing.

`LoadingIndicator` takes its colours from CSS variables on any ancestor:
`--softn-loading-color` (the wheel; `currentColor` by default) and `--softn-loading-background`
(transparent by default). Someone who asked for less motion sees it pulse slowly instead of spin.

## The app's other pages, and where it is

For a web container, FormLogic opens `index.html?format=web` and supplies its client files over the same port. The frame announces `places: 1`. When a bundled HTML page opens, it reports the root-relative page file so FormLogic can keep it in the app URL. Reopening that URL boots the named file directly. A link saved before a page was removed opens the current main page instead. Client-side router history within an HTML document belongs to the running app.

The web frame also announces `links: 1`. Clicking an external web link hands its address to FormLogic’s confirmation UI. For a file input, the frame passes along FormLogic’s file grant before the first guest script runs.

An app written as a site has more than one page file. A link from one to another
(`<a href="about.html">`, a NavItem's `navigate`, `location.href = …` in a page's code) used to be
left to the browser: the frame went to an address that is FormLogic's own page, which refuses to
be framed, and the app went blank. The frame now shows the page itself, as SoftN Web and the
single-app page do (core's `bundlePageAt` and `composePage`; `src/place.ts` decides): the app
composed with that page as its main one and run afresh, on the records it has, with the same
storage, backend calls, media, engine and theme. A link to the main page goes back to it. A page's
own code is sent to one of the app's pages or nowhere. A link that is not to a page of the app is
the next section's. An app whose manifest core's `readManifest` does not take (no `name`) opens as
it did and has no link followed.

`ready` says `places: 1`, and the frame tells its parent where the app is, on the port:

```
{ "type": "place", "place": "/docs/guide.html#team" }
```

`place` is one string, which the parent reads nothing in and may keep in its address bar:

- `/` is the app's main page, and `/about.html` or `/docs/guide.html` another page file, by its
  path in the bundle;
- a named page inside it (what a NavItem's `page` sets, the app's `currentPage`, as the renderer
  reports it) comes after `#`: `/#settings`, `/docs/guide.html#team`.

It always starts with one `/` and never two, has no `\` or `?`, and is at most 2,000 characters;
each part of the path and the name are percent-encoded. It is posted once after `shown`, and then
whenever the app is somewhere else: a link followed, a named page chosen, a newer version that no
longer has the page showing. It is never the same place twice running. An app whose logic sets a
`currentPage` as it starts is told in two steps, when it opens and after each link: `/about.html`
as the page is put on screen, then `/about.html#home` once its logic has started. The frame
takes a place only in `init`, so a parent that keeps it in its address bar replaces the address,
as SoftN Web does for a page change: a history entry would be one it could not go back to.

`init` may carry that string back as `place`, and the app then starts there: on that page file,
and, where the place names one, on that named page (given to the renderer as its first
`currentPage`, as SoftN Web gives one). It is text from an address anyone can write, so it is
read to that shape and held to the app's own files: a page the app has not, a file that is not a
page, `//host`, `/../x`, a `?query`, text that is not percent-encoded, anything longer than 2,000
characters or not text at all starts the app on its main page, with no error. A name is given
only to an app whose files mention `currentPage`: an app that keeps its page under `page`, or
keeps none, would have its NavItems set a variable it never reads. A parent that sends no `place`
and reads none sees an app whose links to its own pages work, and nothing else different.

A parent that keeps each place as a step of its history (FormLogic does) posts Back and Forward on
the port as `{ type: 'formlogic:navigate', to: place }`, read as `init.place` is. The app is shown
there as a run of that page of its own, as a page a link goes to is: another page file, or another
named page of the page on screen. A place with no named page on the page on screen leaves the app
as it is: an app whose logic starts on a named page tells `/` and then `/#home`, and run again it
would tell `/#home` again, a step such a parent keeps, so that Back came back to it. One that
comes while the app is still opening is taken once it is open, as in the web frame.

## Links out of the app

The frame may open no window, and an address it goes to in place of the app is one of the
parent's pages, which refuse to be framed. So every other link took the frame off the app until
its parent opened it again: a link to another site or a mail address, a file of the app's that is
not a page (`styles.css`), and one that names no page at all (`about`, `/`, a folder). One with a
`target`, or clicked with a key held, did nothing.

Now no link the person clicks takes the frame off the app. `src/links.ts` (`watchLinks`) listens on
the window, set before any of the app's code runs, so it hears every click first, whatever drew the
link (an `<a>` in HTML or SVG, an `<area>`, a MathML element with an `href`, which WebKit and
Firefox follow as a link, a link an SVG `<use>` draws). A click that may follow a link is held
there, before the app's handlers have it, and decided once it is over, on the link as it is then,
unless the app cancelled it (core cancels a link to one of the app's pages it showed in place).
Decided any earlier, a click went wherever the app pointed its link after: an address set after
`@click.stop`, one set in a microtask (as React's state is, before the browser follows a link), one
given to an `<a>` that had none, one set by a window listener of the app's logic after the
document's, in Chromium, Firefox and WebKit alike; a key's Enter on a focused link and a middle
click the same. What the browser would have done itself (a place on the page, a file a `data:` or
`blob:` link saves) the frame does. A click on a control (a box in a `<label>`, a `<summary>`, a
field) is the control's and the browser's, wherever a link holds it, as browsers have it; a
`<button>` is not one, and the browser follows the link round it. Nothing else about a click
changes: the app reads `defaultPrevented` as it made it. `src/links.ts` decides:

- A link to another site (`https:`, `http:`, `//host`), a mail address or a phone number is posted
  on the port, and the frame stays where it is:

  ```
  { "type": "link", "href": "https://example.com/" }
  ```

  `href` is absolute (the browser's reading of the link), at most 2,000 characters, with no
  character a person cannot see, and a web address has a host and no name or password before it
  (`https://bank.example.com@evil.example/` reads as one site and is another). The parent decides
  what to do with it; FormLogic shows the address and opens it when the person says so. Only a
  click the browser itself reports (`isTrusted`) is posted: the page's code calling `click()` on a
  link is said in the console instead, as its `location.href = …` to another site always was.
  A middle click posts it too. An app whose code runs in the frame's own scripts (host-js) can
  reach the port and post a link with no click at all, so a parent must take each as the frame's
  word: check the address again, and leave opening it to the person (FormLogic shows it only
  right after a press of the person's, and its Open waits until the address has been on screen a
  moment). An address on the frame's own site, by its host, is not another site, however it is
  written and whatever its scheme or port (`https:/api/…` with one slash is read against the frame;
  a session's cookies are the host's): it is kept and said in the console.
- A link drawn by an SVG `<use>` is followed as the link it draws (the copy a `<use>` makes is out
  of the click's reach), before any link that holds the `<use>`, as the browser follows it, and as
  it was drawn when the click began (the copy the browser follows). What a `<use>` draws is read from
  its address as the browser reads it: `" #a"`, `"#%61"` and `"index.html#a"` all draw `#a`, and a
  fragment is looked up decoded every way a browser decodes it (an element whose id is the fragment
  as written hides nothing). Where it draws several links, or a link holds the `<use>` as well (the
  click may be on the drawn link or beside it), which was clicked cannot be told, and the frame stays
  where it is. A `<use>` of one of the app's SVG files (`asset('icons.svg') + '#star'`) is read from
  the file the frame holds, where it is UTF-8 or UTF-16 with its mark: an icon from it is no link, and
  a link in it is not followed (Firefox follows one); one in another encoding cannot be read, and a
  click on it follows nothing.
- A link to one of the app's pages that core left to the browser (a `target`, a key held) is shown
  in place: there is no other window for it.
- A link that names no page of the app, or a `data:` or `blob:` address (which would replace the app
  with itself), keeps the frame where it is and is said in the console, where its author looks. A
  `data:` or `blob:` link with a `download` attribute saves its file: the frame clicks a link of its
  own once the click is over, which the browser saves where the frame may download
  (`allow-downloads`) and does nothing with where it may not.
- A link to a place on the same page (`#top`) goes there, as always: the frame takes the page there
  once the click is over (also where the link has a `download` attribute, as a browser does).

`ready` says `links: 1`. A parent that reads no `link` message sees such a link do nothing, where it
used to lose the app.

## Theme

`init.dark` is FormLogic's own theme, and an app whose project declares none is drawn in it, as
it always was. A project whose manifest declares `config.theme.mode` `"light"` or `"dark"` is
drawn on that side whatever `dark` says, as it is in the web runtime, on a single-app page and in
the desktop app; a page's own `<App theme>` wins over both, and `"system"` follows `dark`
(`src/appTheme.ts`; the rule is `@softn/components`' `app-theme.ts`). The frame is the app's
whole document, so the side is written on the document: its tokens, and the body's ground and
text colour with them.

## Two documents

`index.html` serves the ZIPP engines. `host.html` is the same file with one attribute —
`<html data-softn-logic-engine="host-js">` — and serves only `host-js`, which runs the app
author's `.logic` as this document's own JavaScript with no VM around it.

It is a second document rather than a flag because of the Content-Security-Policy. The shell
writes its policy as a `<meta>` element before it accepts anything from the parent, and a meta
policy can be tightened afterwards but never relaxed. `host-js` needs `'unsafe-eval'` in
`script-src`; `index.html` must not have it and could not drop it later if it did. So the shell
reads the attribute first, `src/framePolicy.ts` turns the engines that document serves into the
policy, and the only difference between the two strings is that one token.

Each document serves exactly what it announces: a `host-js` `init` on `index.html` and a ZIPP
`init` on `host.html` are both refused by name. `host-js` needs no `zippWasm` bytes. The engine
itself is `@softn/core/host-js`, imported by `src/hostEngine.ts` — the host entry, which refuses
unless this really is the host document and the frame really has an opaque origin, and which
`index.html` never loads. What contains host JavaScript is the frame, not the adapter: read the
adapter's own header before turning it on.

The release protocol grows one key: `softn-release.json` `protocols.hostedEngines`, which says
how many hosted-runtime entry documents a reader has to understand.

FormLogic performs one lazy, checksum-verified engine download per page. Its expression worker
and every hosted app receive cloned bytes; they never share a mutable WASM instance, memory,
guest engine or permission configuration. Bytes also work across an opaque iframe boundary,
where posting a compiled WebAssembly.Module can fail asynchronously with `messageerror`.
Never transfer the parent's cached buffer, because that would detach it for later consumers.

The hosted shell explicitly uses main-thread script execution. Its restrictive CSP and opaque
origin do not currently permit SoftN's additional URL-based sandbox workers; forwarding engine
bytes does not grant permission to create those workers or enable additional host APIs.

## Backend calls and errors

`softn.backend.call` goes to the parent over the transferred port as
`{type:'call', id, action, input}`; the parent answers `{id, result}`. The
shell keeps four calls in flight and up to thirty-two waiting behind them
(`src/backendQueue.ts`), sending each as a slot frees, with a thirty-five-second
deadline from the moment a call is sent: longer than the twenty-five seconds
FormLogic lets a native app's request run, so a write that was made is not
answered as a failure the app may try again. A thirty-third waiting call, a
deadline and a reply the port could not deserialise (`messageerror`) each
resolve to `{error}` with a sentence that says which. A deadline answers the
app but does not free the slot: the parent holds four calls at a time with no
deadline of its own and refuses a fifth, so a slot is freed only when the
parent answers that call, or the port fails. A call still waiting for a slot
thirty-five seconds after it was made answers that it timed out.

In the web frame (`index.html?format=web`) a call reaches the parent only by one of these names
(`src/containerBridge.ts`, `frameBackendCall`): `nativeRequest`, for one of the app's own routes
(an app-relative path under `/api/`, which `softn:api`'s `fetch` sends); `formlogicUpload`, its
shape checked first; and the four calls FormLogic's page answers itself, `formlogicWallet`,
`formlogicHost`, `formlogicDictate` and `formlogicAddApp`, which the page holds to what the app
declared and its owner allowed. Any other name is answered "Use an app-relative API route under
/api/." and never reaches the parent: the app's storage, its container's HTTP and its engine are
the frame's own calls, in the shape the parent checks. Up to v0.0.52 the four page calls were
refused there as well, so a web app that takes payments could not open the wallet after a declined
charge. An app nested in the app's page has no backend call of its own.

A native app's `softn.net.fetch` is answered by the frame itself
(`src/nativeFetch.ts`): it sends `nativeRequest` with the URL and the options,
its method upper-cased as a browser's `fetch` sends it, and the parent routes
it to the app's own backend. Nothing is added to the app's source; until
v0.0.28 a JavaScript app had a `<logic>` fragment prepended to its entry file,
which ran after its helper files, so a helper that fetched as it loaded was
refused.

The shell is a public
URL: anyone may embed it and drive it with their own `formlogic:init`, and
gets only their own files running in an opaque frame against a port they
supplied; no FormLogic state is reachable from it.

## Media and seed data

An app's `assets/` arrive in `init.assets`, each file under its path, and are served to the page
as `blob:` URLs (`src/media.ts`): pictures (PNG, JPEG, GIF, WebP, AVIF, ICO, BMP, SVG, HDR, EXR),
sound (MP3, WAV, Ogg, Opus, AAC, FLAC, M4A), video (MP4, WebM), fonts (WOFF, WOFF2, TTF, OTF), 3D
models (glTF and GLB with their `.bin`, OBJ, STL, FBX), and WGSL shaders, text and Markdown to
read, each under the type core's asset classification gives it. Nothing that runs (HTML,
JavaScript) or styles the page is served.

A file may come as base64 text, as it always could, or as bytes: a `Uint8Array` or an
`ArrayBuffer`. `ready` says `mediaBytes: 1` for this. A parent that reads it may send any file as
bytes; one that does not sends text, which works as before. The frame takes either, file by file.
Text that is not base64 is no file and is left out, as a file of a type the page is not given is.

In the web frame every file in `init.assets` goes into the archive the container opens, under its
own path and whatever its kind (`buildContainerSource`): the container serves the page's media from
there, and runs an archive the page nests (`<softn-app src="assets/widgets/clock.softn">`; FormLogic
keeps one with the app's media) in a container of its own, allowed no more than the app around it
and keeping nothing between visits. Frames of other sites stay off: this document's policy names no
`frame-src` (`FRAME_EMBEDS`).

The files used to be `data:` URLs, which carry a file as base64 text: a 24 MB model was a 32 MB
string, put into the page wherever it was named and decoded again each time it was read, and a
large app lagged. A `blob:` URL is a short name for bytes the frame holds once, which is how SoftN
Web gives an app its files, so `asset()` returns one here as well. A parent that sends bytes skips
base64 altogether: nothing is turned into text and back.

The policy names `blob:` beside `data:` wherever the page reads media: `img-src`, `media-src`,
`font-src`, and `connect-src` for `fetch`, which a model loader or a compute shader uses (three.js
reads the pictures inside a `.glb` that way too). None of them reaches a network: a `blob:` address
is one the frame made from bytes it holds, and an opaque origin reads no one else's. `data:` stays
for the app's JSON (below) and for files that carry `data:` URLs inside them, as a `.gltf` may.

When a newer version of the app (below) brings its media, every file comes again. One that holds
what it held keeps its address, so nothing showing it is loaded again: the frame reads the file
back and compares the bytes. An address no version has any more is let go of, unless the page was
given it. The app may keep that one in a variable, so it stays, with its file: up to 64 MB of such
files (`RETIRED_MEDIA_BYTES` in `src/update.ts`), the oldest let go of past that. Kept until the
frame closed, every save of an editing session that changed a large file held its last bytes.

The app's own JSON files, which arrive with its pages in `init.client` rather than under
`assets/`, are served by name as well, from their text (`fetch('data/levels.json')`,
`asset('data/levels.json')`), as SoftN Web and the single-app page serve them: a frame that served
media alone answered such a fetch 404. Media are looked up first. Each version's address for a
file is made once, so a page that asks on every frame of a game does not copy the file each time.
While a newer version is being taken its logic starts again, and reads that version's JSON files
beside its media (it read the last version's JSON with the new media); a version kept back changes
neither. Core starts the last version that worked again inside the same update when a new one fails
to start, and that start reads the new version's files until the update is answered: the frame
cannot tell the two starts apart.

The `.xdb` files `manifest.files.xdb` names are the app's seed records. Before it first draws,
the frame adds them to the app's database with core's reader and seeder (`src/seed.ts`), as SoftN
Web, the standalone runtime and the desktop loader do: once per record, never over a record the
person has, and a seed the person removed stays removed. A file that is missing, unreadable or
too large for the app's storage is named in the console and skipped; the app opens with the rest.
For a native app the seed is saved through the storage below, so it is held to its limits.

## App storage

A native app's (`init` with `native: true`) `localStorage` is a synchronous copy of the
snapshot `init` carries in `storage` (`src/storage.ts`). Each change goes to the parent as a
`nativeStorage` call, one at a time and in order. How a save counts depends on the parent:

- A parent that sends `storageLane: true` in `init` takes saves apart from its four calls,
  so the frame sends them in a lane of their own (ids from 1,000,000,000 up, one at a time):
  a screen whose own calls fill the four slots and the thirty-two places behind them no longer
  has a save refused as busy. Without it saves go with the calls, as before, since a parent
  that counts them against its four would refuse more of them.
- `ready` announces `storageProtocol: 1`. A parent that sends `storageProtocol: 1` in `init`
  gets acknowledged storage: a save counts only when the reply is `{result: {saved: true}}`
  with no `error`, read from the reply's own data fields. Each save has one deadline, twenty
  seconds from when the app made it, waiting included. A save sent and not answered by then
  has an unknown outcome, and later saves throw `InvalidStateError` until the parent answers it
  or the app is opened again. At most 32 saves wait at once, and one save as sent is at most
  32,768 characters. While saves are pending the frame says so, and closing the page asks
  first where the browser lets a frame ask: not in a sandbox without `allow-modals`, which
  FormLogic's frame is, so there the frame's own notice is all that shows.
  How much the store holds: a key of 256 characters, a value of 30,000, 200 entries, 256 KB
  for the whole store (as `JSON.stringify` of it measures), one save as sent of 32,768 and 256 KB
  of saves waiting at once. A parent that keeps the store somewhere larger than WebStorage says
  how much it takes in `init.storageLimits` (`value`, `entries`, `map`, `input`, `queued`); each
  is raised to what it names, up to 8 MiB for a value or a save and 64 MiB for the store or
  what waits, 2,000 entries, and none is ever lowered. A game's saved state is hundreds of
  kilobytes a slot. A parent that names none (FormLogic before v0.1.24) keeps the old limits.
  XDB's `createAsync`, `updateAsync` and `deleteAsync` resolve when their own save is
  confirmed, and an import goes as one `batch` the parent must commit whole.
- A parent that does not (protocol 0) gets the storage it always had: a reply without `error`
  is a save, and one with `error` shows the failed-save alert. A save is an ordinary call there,
  so it waits with the app's other calls under their limits: with four slow calls in flight it
  can expire at the thirty-five-second waiting deadline, or be refused as busy when 32 are waiting,
  and then it is not sent and the alert shows. XDB cannot report a save there as made: its
  async writes update the records and then reject with `persistence-unsupported`, imports and
  restores are refused, its status is `degraded`, and closing the page asks first where the
  browser lets the frame ask (above).

## Permissions

The app's own `permission.json` never reaches the frame (FormLogic replaces it), and the frame
runs it with nothing granted but what `init.permissions` grants: `{ files: true }` lets
`softn.files` open the files the person picks and save files they ask for (`src/permissions.ts`).
Nothing else can be granted there; the network, the camera and sync stay refused. The parent
settles the grant before the app opens, asking the person if its owner chose that, because a
grant changed under a running app restarts its logic. A saved file is a download, which the
frame's sandbox blocks unless the parent adds `allow-downloads` to it, which it should do only
where it grants files.

## Page height

The frame's page, its body and `#root` are the frame's whole height, as SoftN Web's are, so an
app drawn to fill its window (`height: 100%` on its root, as a game's often is) fills the frame.
It had no height of its own, and such an app was laid out and then cut off to nothing. A page
taller than the frame scrolls as before.

`{type: 'formlogic:dispose'}` on the port, or the page going away for good (a `pagehide` that
does not keep it in the back/forward cache), ends the app: waiting saves and calls are
cancelled, an acknowledged save already sent is marked unknown, and the app is unmounted.

An error is reported to the parent as `{type:'error', reason, phase}`. `phase` is `load` when
the app did not open (the frame shows the same one-line reason in its place, or the renderer
shows why) and `runtime` when it failed after its first page was drawn: it is still on screen,
and the renderer shows what went wrong inside it, so a parent should not put a "could not
load" message over it. `reason` and `phase` are additions; a parent that reads only `type` sees
what it always did, and one that reads `phase` should take a missing one as `load`, which is
what frames before v0.0.28 meant.

## A newer version of the app

`ready` also says `update: 1`: once the app is shown, the parent may hand the frame a newer
version of its files on the port, `{ type: 'formlogic:update', id, client, assets? }`, and the
frame answers `{ type: 'updated', id, outcome, … }` (`src/update.ts`; the messages are set out
in `docs/engineering/FORMLOGIC_INTEGRATION.md`). The frame still takes one `init`: the version
the app opens with reaches the renderer in its props, as before, and each later one goes to
core's live app (`createLiveApp`, `docs/engineering/LIVE_APPS.md`), which draws other markup,
styles and pages where the app stands, starts it again for other logic, and keeps the last
version that worked when the newest has a problem. The frame adds what is its own:

- `reopen` for what only a new frame can take: another main page, another request for
  permissions, logic in other languages or with other Python packages (the engine is chosen and
  configured once), an update before the app is shown or after it failed to load, a malformed
  message. A version whose manifest cannot be read, or whose files do not compose, is `kept`
  with the problem instead: a new frame could not open it either.
- Each version's logic has its imports answered from that version's files, and the page's media
  comes from the media of the version it has. Other media, or another declared theme, draws the
  frame's tree again without starting the app again.
- Nothing stored is touched, and seed records are not added again.
- One update at a time; those that come meanwhile are gathered, the newest taken and every `id`
  answered. `init` holds its parent to no size; an update is held to 4,000 text files and 32 MiB
  of characters, 4,000 media files and 128 MiB of media, and 32 waiting.
- An app showing another of its page files (above) stays on it while the version has that page:
  the version is composed with that page and handed to it, and answered as on the main page. A
  version without the page opens the app at its main page: the frame posts the new `place`
  (`/`), then answers `restarted` with `changed` holding `page`, `carried: false`, and a `reason`
  that says the page is not in the version. Where that version's main page does not parse, it
  is `kept` and the page showing stays.

Test the queue, the engine handshake, the protocol, the policy, media, seeding, updates and
places with `node --test "apps/formlogic-host/test/*.test.mjs"`. `update-live.test.mjs` and
`place-live.test.mjs` run core's built renderer and the installed engine in a jsdom page, so they
need `packages/@softn/core` built (and `packages/@softn/components`, for the NavItem in the
second), as `place.test.mjs` does for core's reading of which files are pages.

To exercise the built web frame, run
`node apps/formlogic-host/test/web-frame.smoke.mjs chromium` from the SoftN checkout.
The same check accepts `firefox` or `webkit`. Set `FORMLOGIC_REPO` to a FormLogic checkout
with its backend dependencies installed to exercise a real PHP handler and SQLite write.
The check also reopens a saved page and tries a file input with each host permission setting.

## Updating

SoftN installs the ZIPP release its `apps/softn-host-rust/Cargo.toml` names into the generated
`wasm-zipp/` (`npm run fetch:zipp`; the build hooks do it too), and FormLogic takes that same
install from the `zipp/` folder of `softn-formlogic-runtime-<tag>.zip`. `formlogic:ready` also names
`zipp.release`; FormLogic still compares only the version and SHA-256. From FormLogic's
`formlogic/ui` directory, run:

```sh
npm run build:hosted-runtime
npm run test:zipp-sharing
npm run build
```

The builder produces the hosted shell from this checkout and checks engine identity. Deploy
the parent UI and generated `public/hosted-runtime` assets together. The browser integration
check exercises both loading orders, concurrent startup, retry, stale-shell rejection, separate
app state and a local backend action without contacting an account or live API.
