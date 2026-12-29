# The browser a web container gives an app

An app in a web container has no DOM. Its code runs on the ZIPP engine in a Worker, and finds a document, a `window` and the web's APIs written in plain JavaScript, compiled with the app at its start. What it does to its document crosses to the page as a list of changes; the page draws them (`dom-patcher.ts`) and sends events back.

## What is compiled at a start

| Source | What it gives | When |
|---|---|---|
| `core/src/document-shell/shell-source.ts` | The document, elements, events, selectors, mutation observers | Always |
| `guest-canvas-and-ext.ts` | The canvas, `fetch`, `Response`, `softn:*` modules | Always |
| `guest-bundle.ts` | Modules | Always |
| `guest-browser-globals.ts` | The rest of `window`, style sheets written by rule, errors nobody caught | Always |
| `guest-web-apis.ts` | Blobs, forms, requests, custom elements, Workers, `DOMParser` | Always |
| `guest-web-extras.ts`, `guest-canvas-paths.ts`, `guest-game-input.ts`, `guest-media.ts`, `guest-sound.ts` | What few apps call, in groups | A group whose names the app's files contain |
| `guest-indexeddb.ts`, `guest-webgl.ts`, `guest-worker-scope.ts` and others | One API each | As above |

Every line that is always compiled is paid for by every app at every start, about 0.2 ms for a thousand characters of source. A new API that most apps never call goes in `guest-web-extras.ts`.

### Groups

`web-extras-names.ts` has a pattern for each group: `table`, `fields`, `document`, `css`, `performance`, `text`, `response`, `streams`, `channel`, `range`, `path`, `xml`, `styles`, `pointer`, `gamepad`, `media`, `sound` and `samples`. `worker-runtime.ts` tests the app's files against them and compiles the groups that match. To add one:

1. Add its pattern to `web-extras-names.ts` and its source to `guest-web-extras.ts`. A group must run without the others; `guest-web-extras.test.ts` starts an app with each alone.
2. A pattern should name what only that API has. `.rows` matches a great deal of data code, and is only acceptable because its group is small.
3. An app can reach an API without its files naming it: a script read from another site, or a name put together from pieces. It then finds the browser as it was without the group. `DOMParser` falls back to reading XML as HTML.
4. The file is a chunk of the runtime. The offline install (`apps/softn-web/src/lib/containerOfflineInstall.ts`) always holds it.

An app's own Worker is given only the groups that need no document.

## What stays inside the app

- `BroadcastChannel` joins the parts of one app's page. The browser's own is never opened: it is one for the whole site, and every app on the site would share it.
- `fetch` answers `data:` addresses and the app's own files itself, for `HEAD` as for `GET`. Nothing is asked of the network.
- `getComputedStyle` is worked out from the app's own `<style>` elements, linked files and `style` attributes. It never reads the page.

## Modules and scripts

The engine has no module loader. `esm-linker.ts` writes each module as a function (`transformEsModule`) and gives the app a table of them (`ESM_REGISTRY_PREAMBLE`). Exports are getters on the module's namespace, an imported name is read from its module where it is written, and imports run first, so live bindings and cycles behave as in a browser. So do these:

- A module is strict and its `this` is undefined.
- One that stopped has run: each later import of it fails with the same error. One that could not be read or compiled is asked for again.
- An import at the top of a module of a name the other does not export stops the module that asks, before its code runs. Some cases differ. A library SoftN supplies (`three`, `react`, `htm`) is only spoken of in the console, because its version is not the app's choice, and where the browser has no `OffscreenCanvas` its `three` is a stand-in with few names. A name in a TypeScript file is not checked, because it may be a type, nor one of a style sheet or a JSON file. In a cycle, a name of a module that is still running is not checked.

One difference is left: `./x.js?v=2` is the same module as `./x.js`. A second copy would be compiled while the app runs, where the engine takes 64 KB at most and no TypeScript, so an app that works would stop.

A classic script is run by an indirect `eval` (`scriptForEval`), and one past what the engine compiles there is written into the program as a function (`classicScriptAsFunction`). The engine refuses a `let` or `const` of a pattern at the top of evaluated code (`const { a } = x`), so a script with one goes in as a function too, with its names made global. `importScripts` in a Worker of the app's prepares its files the same way.

## Object layouts in an app with three.js

ZIPP keeps 4,096 object layouts (the same properties added in the same order), never frees one, and reads an object without one three to four times slower. Loading three.js takes what is left of them, so a game's own objects had none. For an app that uses three.js, the first line of the program makes an object of each list in `guest-three-layouts.ts`: 700 layouts, of the 1,100 the container's own code leaves. More made no game faster.

`scripts/build/three-layouts.mjs` makes that file by playing example games. Run it again when three.js changes, or when `packages/@softn/game/test/layouts.test.ts` says a class the SDK holds many of has changed. A list that no longer matches costs speed and nothing else.

## Errors nobody caught

`__softnReportError` tells the app first, through `window` `error` listeners, `window.onerror`, `unhandledrejection` and `reportError`, and then the host, whatever the app did with it. A listener that throws does not stop the others and is not reported to itself.

The engine's web build has no hook for a promise rejected with nobody waiting. So `heldCalls` in `esm-linker.ts` marks the calls whose answers a script drops (`load();` becomes `__softnHeld=load();`), and what is set to that name is heard of if it is a promise that fails. Marked are any call at the top of a script, and in a function the calls that surely answer with a promise: of an `async` function the app declares, `fetch`, `import()`, `Promise.…`, or one that ends in `.then()`. Such a promise that is kept (`const loading = load();`) goes through `__softnKept(…)`: it is heard of if it fails and nothing had awaited it, or asked for its `then`, by then. The answers of an `async` function given to `forEach` or `new Promise` go the same way (`__softnEach(…)`). Not heard of are a promise from a library's function called inside another, one put straight into a list or an object, and code made by `new Function`.

A listener, a handler or an observer's callback answers with a promise too, when it is `async`. The layers call each of them through `__softnShell.callApp` (`shell-source.ts`), or set its answer to `__softnHeld`, so that one that fails is heard of. Do the same for any new place that calls a function of the app's.

In a Worker of the app's, an error in a timer, a listener or the script goes to the Worker's own `error` listeners and `onerror`, then to its `Worker` object, and then to the window. One of them that takes it ends that. A failed promise is told only to the Worker's own listeners. `guest-worker-scope.ts` does this. Messages begin with `Uncaught`, as a browser's do.

## The window's handlers, languages and the clipboard

- **`window.on…`** and `<body on…>` are one handler for each event (`windowHandler` in `guest-browser-globals.ts`), heard in the place among the listeners where the first was given.
- **Languages.** The engine writes American English alone. For any other language or country, and for what it writes otherwise than a browser in that one (money but for dollars, euros, pounds and yen, and the names of time zones), `guest-intl.ts` asks the browser through the Worker (`app-intl.ts`), at once. `navigator.language` and what is written for no language in particular are the person's, as the page is told them. An agent's run is always `en-US`.
- **The clipboard** (`guest-clipboard.ts`) is written by `writeText`, `write` and `execCommand('copy')`, as text, for a few seconds after the person's click or key, through the same gate as `softn.device.clipboardWrite`. It is never read.
- **Popovers** (`guest-popover.ts`) are drawn as marked elements over the page (`data-softn-popover`). They are not in the browser's top layer, which would let an app draw over the site: an ancestor that cuts off what overflows it cuts off a popover too.
- **`crypto.subtle`** is the Worker's own, or the page's where the Worker has none: Chromium gives none to a Worker of a frame with an origin of its own. Keys stay on that side.
- **Sizes.** What the page was drawn with is measured before the app's first script, for an app whose code reads sizes. What the app makes later is measured before its next frame, up to 400 elements for each, and from the first time it asks on, whenever the size changes. In the turn it is made in, an element's size is 0. A box is sent whenever it moved or changed, for `getBoundingClientRect()`; a `ResizeObserver` is told only of another width or height. Where a transform draws an element at another size, its `offsetWidth` and `offsetHeight` are sent as well, and the observer goes by those. What is hidden at first (a closed `<dialog>`, a tab's panel) is measured again, with what is in it, before the frame it is shown in.

## The 2D canvas

A canvas is drawn on the page, so a call only adds a command to the canvas's list. What an app asks at once is answered on its own side:

- A text's width, a point in a path, and a colour or font as a browser writes it are asked of a small canvas in the Worker that nobody draws on (`canvas-ask.ts`). It has the app's own `@font-face` files. Where the browser has no `OffscreenCanvas`, a width is an estimate, a path is worked out by `guest-canvas-paths.ts`, and a colour or font is read back as it was given.
- `Path2D`, `DOMMatrix`, `DOMPoint`, patterns, conic gradients and hit tests are the group `path`. A context's path and transform are kept only for an app that names one of them.
- Setting a canvas's size, by property or by attribute, makes its context as new.
- A call with a number that is `NaN` or missing draws nothing. A property set to a number it cannot have stays as it was.

A call that throws in a browser (a negative radius, a picture that is broken) draws nothing here and does not throw. `OffscreenCanvas`, `createImageBitmap` and `FontFace` are missing. `document.fonts.load()` answers before the page has the font, so a canvas drawn once straight after it may show the next font in the list.

## Fields and typing

A `<select>`'s choice belongs to its options, as in a browser: an option stays chosen when others come and go around it, and the first that can be chosen is taken when it leaves. The page is told at the end of the turn, after the options, and only where it would show another choice or the app made one.

The person can type the next letter before the app has answered the last. `typed-ahead.ts` keeps what was typed until the app answers it. If the answer replaces the field or writes in it, the letters are typed again where the app left the caret. Only plain typing is kept: a composition (IME), a paste over a selection, and fields without a caret (`number`, `email`) are left as the app's answer has them. So is a key that types nothing, such as Enter: pressed on a field the app is about to replace, it is lost.

## Custom elements

Reactions run in the turn that causes them, before the next line of the app's code: the shell calls `heed` for each change as it is made, and `guest-web-apis.ts` keeps a queue for each element, as the HTML standard describes.

## getComputedStyle

The page has the real answer and is a thread away. `styles` reads the sheets instead. A sheet is cut into rules once; what a rule says is parsed when a property in it is first asked for; rules are kept by the id, class or name their selector ends in, so that a reading asks only those its element could match. The sheets are looked at again only when a `<style>` or `<link>` changes.

An answer is what the browser would give, or `''` where only the page can know it. `page-facts.ts` tells the app what the sheets go by: the window's size, the media features, what the page inherits from the site's, and what the pointer is over. An app is told these from its first `getComputedStyle` on; one that never calls it costs nothing.

- During a transition the answer is the value it ends at.
- A property that a CSS animation or a running `animate()` changes is `''`, as it may keep the animation's last value.
- A width or a height that follows from the layout, a field's own look and a link's colour are `''`.
- A sheet switched off (`sheet.disabled`, `link.disabled`, `media`) counts for nothing, here and on the page.

The answers are held to Chromium's by `test/web-battery` and `e2e/tests/web-battery.spec.ts`.

## Sound

An app has `new Audio()`, `<audio>` and `<video>` elements it can play, and Web Audio: `AudioContext`, `OfflineAudioContext` and their nodes. None of them needs a permission, as none of them hears anything.

| File | What it does |
|---|---|
| `guest-sound.ts` | Web Audio in the app: groups `sound` and `samples` |
| `guest-media.ts` | `play()`, `pause()`, the time, the volume and the events of an element: groups `media` and `player` |
| `sound-nodes.ts` | The nodes, parameters and attributes there are, for both sides |
| `worker-sound.ts` | Carries samples and files between the two |
| `sound-length.ts` | Counts how much sound a file holds, before the browser reads it |
| `sound-graph.ts` | The real contexts and nodes, on the page |
| `page-media.ts` | The real elements, on the page |

A context, a node or a parameter in the app is a stand-in. What the app asks of it is checked there as a browser checks it, and sent with the turn as `['sound', what, …]`. The page checks it again and does it to the real one. An app that writes its own operations gets no further than one that calls the API: only what `sound-nodes.ts` names is made, called or set.

- **Time.** `currentTime` runs in the app, from what the page last said of its clock, 20 ms ahead of it. A sound asked for "now" is on the page before that moment, and is heard whole.
- **Values.** What a parameter reads during a ramp is worked out in the app.
- **Samples.** A buffer the app makes lies in the app, and is sent when a source of it starts and it has changed. What `decodeAudioData` and `startRendering` give stays on the page. Its samples come to the app only if its files name `getChannelData`, `copyFromChannel` or `copyToChannel`.
- **An analyser** answers with what it saw when it was last asked, which in a picture of the sound is one frame ago.
- **A ScriptProcessor** plays the blocks it fills, about 80 ms ahead. Its input is silent. There is no `AudioWorklet`, as no code of the app's runs on the page, and nothing that records.
- **`new Audio()`** plays through `softn.audio`, as it always has. In an app whose files name `canPlayType`, `canplaythrough`, `loadedmetadata` or `HTMLAudioElement`, as a library that plays sound does, it is an `<audio>` element, with a length, a time and all of its events.

The page has the last word. An app's sound begins with the person's first click or key, as the browser wants it. It is silent while the app is not on screen (`setActive`), which the app is not told, follows `softn.audio.setVolume()`, and ends with the app's page. That holds for every `<audio>` and `<video>`, whether the app's script has a use for it or not. One that is on no page, and which the app has let go of, plays to its end and is then given nothing to play any more: a browser has only so many players for a page.

An app has at most 6 contexts, 16,384 nodes and 65,536 connections (1,024 of one node), and room for half a gigabyte of samples at a time.

- What a node takes in the browser counts too: an analyser as 160,000 samples, a convolver as 40 for each sample of its buffer, a change scheduled of a parameter as 64 until it is over. The figures were measured in Chromium. A delay line has two channels unless the app asks for more, and then counts for as many.
- What is put in the place of another counts as the other until the browser has taken it.
- A number stands for one context, node, buffer or wave. A second one with the same number is refused: the first could no longer be stopped.
- What the app lets go of counts until nothing plays through it. A sound it forgets while it plays is stopped. (The app's side keeps such a sound, so an app that calls the API never meets this.)
- A sound file is counted before it is read, because `decodeAudioData` cannot be stopped and a hundred kilobytes of FLAC can hold three hours of silence. `sound-length.ts` walks the frames of WAV, MP3, AAC, FLAC, Ogg, WebM and MP4 and believes no header. A file of another kind is refused with `EncodingError`. Where a reader could take the file for two things, or a table for one of two, the larger count holds.
- AAC cannot be counted: a block of sound has no length written on it, and four bytes may make 4096 samples. A file of it that could hold too much is cut into pieces of about 120 KB, each of which could not. The page reads those one by one first, adds them up, and stops where it is enough.
- A long rendering is held every few seconds of its sound, and given up there once its page is gone. Firefox has no `OfflineAudioContext.suspend()`, so there it runs to its end, and nobody waits for it.

`e2e/tests/web-audio.spec.ts` runs one program in the browser itself and in an app, and both must say the same.

## The mouse and gamepads

An app can hold the mouse (`requestPointerLock`) and read gamepads (`navigator.getGamepads`) without a question to the person. Both work only while the person is using the app itself.

| File | What it does |
|---|---|
| `guest-game-input.ts` | The two APIs in the app: groups `pointer` and `gamepad` |
| `page-input.ts` | Decides whether the person is using the app, and takes and lets go of the mouse |
| `page-gamepads.ts` | Reads the pads, tells the app what changed, plays a rumble |
| `person-asked.ts` | Knows whether SoftN is asking the person something |

The app asks with one operation, `['input', what, …]`: `lock`, `unlock`, `pads`, `rumble` or `still`. The page answers with the events `softn:pointer-lock`, `softn:gamepads` and `softn:gamepad-effect`, which the guest keeps from the app's own listeners. Each rule is held on the page's side. An app that writes its own operations gets no further than one that calls the API.

### When the person is using the app

`person-in-app.ts` keeps one answer for every app on the page: the person is in one app at most. They come to an app by a click or a touch in it, or by Tab into it. They leave it for another app, for the site around it, for an app nested in it, or for a frame. The app has to be drawn, in view and on screen (`setActive`), and the window has to have the focus. The app's own `focus()` counts neither for it nor against another app.

A key pressed with nothing in focus belongs to the page around the app. A host that shows one app as its whole page mounts it with `wholePage: true`, or rests the focus on a box that holds the app and nothing else. Then keys and gamepads reach the app before the first click.

### The mouse

- It is captured at most five seconds after a click, a touch or a key in the app. Escape and a key held down do not count.
- It is refused, and let go of, while a question is open. Every place in the container that asks one calls `asking()` with the bar, or with the promise of the answer. A host marks its own bar `data-softn-consent="asking"` for as long as it waits, and leaves the value empty once it is folded away.
- It is let go of when the person stops using the app, follows a link out of it or presses Escape, and when the element or the app goes.
- Let go of by anything but the app's own `exitPointerLock()`, it is captured again only after a new click or touch. A key is not enough: one held down through the Escape would take the mouse straight back.
- A frame gets none, by its sandbox. An app nested in another captures it for its own elements, after a click in its own box.

### Gamepads

- They are read once a frame, from the first `getGamepads()` or `gamepadconnected` listener on, and only while a pad is connected and the person is using the app. At other times the app sees every button up and every stick centred.
- Only a place that changed is sent, and the next change waits until the app has answered for the last. A button pressed and let go of in between is still told as pressed once.
- The app is told of four places at most, 32 buttons and 16 axes, to three decimals. Every pad's `id` is `Gamepad`. Its maker, model, serial, pose, hand, touch surfaces and light stay on the page.
- `playEffect('dual-rumble', …)` runs for five seconds at most, its delay included, and stops when the person stops using the app. `vibrationActuator` is null where the browser has none.
- Every frame an app makes carries `allow="gamepad 'none'"`, because Chromium and Firefox give gamepads to every frame unless told not to.

A headless session has neither: `getGamepads()` gives four empty places and `requestPointerLock()` is refused with `NotSupportedError`.

### On somebody else's page

A page that shows a SoftN app of another site in an `<iframe>` gives the frame `allow="gamepad"`. Chromium and Firefox let the frame have gamepads without it, and another browser may not. If the page's server sends a `Permissions-Policy` header that names `gamepad`, the header has to list the app's site too. A frame with a `sandbox` attribute needs `allow-pointer-lock` among its words for the mouse. Without these the app sees no gamepad and the capture is refused, with no other error. SoftN's own servers send no `Permissions-Policy` that names `gamepad`.

## Comparing with a browser

`packages/@softn/container/test/web-battery/` holds scripts that ask some 280 small things of the page they are in.

- `web-battery.test.ts` runs them in a container and compares with the answers Chromium gave, in `chromium-answers.json`.
- `e2e/tests/web-battery.spec.ts` runs them in a plain page and in the built runtime, and compares the two. With `SOFTN_BATTERY_RECORD=1` it writes the answers anew.
- `known-differences.json` names each check that differs, with why. When one is fixed, take its line out.
