<div align="center">

<img src="apps/softn-site/public/favicon.svg" width="72" alt="" />

# SoftN

**A whole app in one file. It opens in your browser and stays in its sandbox.**

[**Try it at softn.com**](https://softn.com/) · [Apps](https://softn.com/apps) · [Make an app](https://softn.com/studio/) · [Make a game](https://softn.com/game/) · [Documentation](https://softn.com/docs/)

<a href="https://softn.com/web/?open=/examples/Offshore.softn"><img src="docs/readme-assets/game-offshore.jpg" width="840" alt="A surfer on the face of a breaking turquoise wave, with snowy mountains behind" /></a>

*[Offshore](https://softn.com/web/?open=/examples/Offshore.softn), a surfing game in one file. Click to play it.*

</div>

## What is SoftN?

SoftN packs an app or a game into one `.softn` file: its pages, its pictures, and its own backend and database if it needs them. Anyone can open that file in a browser. There is nothing to install, no account to make and no server to run.

- **Safe to open.** An app runs in a sandbox. It cannot reach your files, your camera or the internet unless it asks and you say yes.
- **Yours to keep.** The app and what you save in it stay on your device. It works offline, and you can pass the file on.
- **Yours to change.** Open anybody's app in an editor, change it and share your own version.
- **Ready to grow.** When a team needs the same data, put the same file on a server. The app's code stays as it is.

You can make one with ordinary HTML and JavaScript, from a React or Vue build, by dragging parts together, or by telling an AI what you want.

**On this page:** [See what it can do](#see-what-it-can-do) · [Make your own](#make-your-own) · [How it stays safe](#how-it-stays-safe) · [What an app can use](#what-an-app-can-use) · [Put it online](#put-it-online) · [Work on SoftN](#work-on-softn) · [Licence](#licence)

## See what it can do

### Games

These were made in SoftN's Game Studio and are part of this repository. Click one to play it, then open it in Game Studio to see how it is made.

<table>
<tr>
<td width="33%" valign="top"><a href="https://softn.com/web/?open=/examples/Snowcap-Sprint.softn"><img src="docs/readme-assets/game-snowcap-sprint.jpg" alt="A snowboarder carving down a groomed slope" /></a><br /><b>Snowcap Sprint</b><br />Snowboarding, with gates, jumps and rivals</td>
<td width="33%" valign="top"><a href="https://softn.com/web/?open=/examples/Dune-Rally.softn"><img src="docs/readme-assets/game-dune-rally.jpg" alt="A rally car crossing a desert below red rocks" /></a><br /><b>Dune Rally</b><br />Desert stages with a co-driver who calls the bends</td>
<td width="33%" valign="top"><a href="https://softn.com/web/?open=/examples/Skyport.softn"><img src="docs/readme-assets/game-skyport.jpg" alt="A pilot jumping between the docks of a harbour above the clouds" /></a><br /><b>Skyport</b><br />A platformer in a harbour above the clouds</td>
</tr>
<tr>
<td valign="top"><a href="https://softn.com/web/?open=/examples/Tilt-Garden.softn"><img src="docs/readme-assets/game-tilt-garden.jpg" alt="A glass marble on a stone path in a small Japanese garden" /></a><br /><b>Tilt Garden</b><br />Roll a marble through eight Japanese gardens</td>
<td valign="top"><a href="https://softn.com/web/?open=/examples/Motor-Works.softn"><img src="docs/readme-assets/game-motor-works.jpg" alt="A pinball table with ramps, bumpers and a gear in its middle" /></a><br /><b>Motor Works</b><br />Build a car on a pinball table</td>
<td valign="top"><a href="https://softn.com/web/?open=/examples/Cargo-Drop.softn"><img src="docs/readme-assets/game-cargo-drop.jpg" alt="A harbour crane lowering a container onto a ship" /></a><br /><b>Cargo Drop</b><br />Load ships with a crane while the wind swings the cargo</td>
</tr>
</table>

### Business apps, with a real backend and database

![Order Desk running in Agent, with its project files on the left and a table of orders on the right](docs/readme-assets/fullstack-preview.jpg)

**Order Desk** ([source](examples/fullstack-crud/README.md)) has a PHP backend and an SQLite database, and both run in the browser tab. The page calls `fetch('/api/orders')` as it would on any website. SoftN answers it from the app's own `backend/index.php`, and the orders are kept on the device.

[softn-Examples](https://github.com/f2i-com/softn-Examples) has 29 more, from a café's till to a clinic's front desk.

<details>
<summary>Look behind Order Desk: its PHP and its database</summary>

<table>
<tr>
<td width="50%" valign="top"><img src="docs/readme-assets/fullstack-backend-code.jpg" alt="The PHP file of the backend open in the code editor" /><br />Edit the backend beside the page it serves</td>
<td width="50%" valign="top"><img src="docs/readme-assets/fullstack-sqlite-data.jpg" alt="The orders table open in the database view, with buttons to edit each row" /><br />Browse and change the database, or run SQL on it</td>
</tr>
</table>

</details>

## Make your own

There are three editors, all in the browser. They work on the same `.softn` files, so you can start in one and go on in another.

| | Best for | |
| :--- | :--- | :--- |
| **Agent** | Saying what you want and having an AI build it while you watch it run | [Open Agent](https://softn.com/studio/) |
| **Builder** | Designing pages, editing data in tables and writing code | [Open Builder](https://softn.com/builder/) |
| **Game Studio** | 2D and 3D games | [Open Game Studio](https://softn.com/game/) |

**Agent** works with your own OpenAI or Anthropic key, or with a model on your own computer through Ollama or LM Studio. You can also leave the AI out and edit the files yourself.

**Builder** shows your app on a desktop, tablet or phone screen as you work. This is [Fieldnotes](examples/fieldnotes/README.md), an example to learn from:

![Builder showing the example app Fieldnotes in its preview, with Design, Data, Preview and Code views at the top](docs/readme-assets/builder-preview.jpg)

<details>
<summary>The same app's data, in dark mode and on a phone</summary>

![Builder's Data view with the fields of a task and five sample records](docs/readme-assets/builder-data.jpg)

<table>
<tr>
<td width="72%" valign="top"><img src="docs/readme-assets/app-dark.jpg" alt="Fieldnotes in dark mode in Runtime" /></td>
<td width="28%" valign="top"><img src="docs/readme-assets/app-mobile.jpg" alt="Fieldnotes in dark mode on a phone" /></td>
</tr>
</table>

</details>

**Game Studio** has models, terrain, lights, physics and sound. Give a game its rules without code, or write scripts in JavaScript and TypeScript, and press Play. It also opens Blender and Godot projects. [Everything it can do](packages/@softn/game/README.md)

![Skyport open in Game Studio, with its scene in the middle and the things it is made of below](docs/readme-assets/game-studio-skyport.jpg)

### Write one by hand

An app can be a single web page. Save this as `index.html`:

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Shopping list</title>
  </head>
  <body>
    <h1>Shopping list</h1>
    <form><input name="what" placeholder="Milk" required /> <button>Add</button></form>
    <ul></ul>
    <script type="module">
      const items = JSON.parse(localStorage.getItem('items') ?? '[]');
      const form = document.querySelector('form');

      function show() {
        document.querySelector('ul').replaceChildren(
          ...items.map((item) => {
            const line = document.createElement('li');
            line.textContent = item;
            return line;
          })
        );
      }

      form.addEventListener('submit', (event) => {
        event.preventDefault();
        items.push(form.elements.what.value);
        localStorage.setItem('items', JSON.stringify(items));
        form.reset();
        show();
      });
      show();
    </script>
  </body>
</html>
```

Zip it, name the zip `list.softn`, and open it in [Runtime](https://softn.com/web/), the page that runs apps. That is the whole app.

### Bring one you already have

In [Runtime](https://softn.com/web/), choose **Open a folder** and pick any folder with an `index.html` in it, such as the `dist/` of a Vite build. React, Vue, Svelte, Solid, Preact and Lit builds run as they are. To share it, zip the folder and name it `.softn`.

## How it stays safe

```text
  Your browser tab
  ┌───────────────────────────────────────────────────────────────┐
  │  Page        HTML, CSS, JavaScript, React, Vue …              │
  │              its code runs in a Worker, not on the page       │
  └──────────────────────────────┬────────────────────────────────┘
                                 │  fetch('/api/orders')
  ┌──────────────────────────────▼────────────────────────────────┐
  │  Backend     PHP, JavaScript, TypeScript, Rust or Python      │
  │  (optional)  in a Worker of its own                           │
  └──────────────────────────────┬────────────────────────────────┘
                                 │  PDO, sqlite …
  ┌──────────────────────────────▼────────────────────────────────┐
  │  Database    SQLite 3, kept on this device                    │
  └───────────────────────────────────────────────────────────────┘
```

- **An app's code never runs on the page that shows it.** It runs inside [ZIPP](https://github.com/f2i-com/zipp.org), an engine written in Rust and compiled to WebAssembly, in a Worker. The app sees a document and the web's usual APIs there. SoftN draws what it makes on a closed part of the real page.
- **You decide what it may do.** The network, the camera, your files and the like have to be named in the app's `permission.json`, and you are asked first. [How permissions work](https://softn.com/docs/permissions/)
- **Each app keeps its own data.** One app cannot read what another has saved, unless you connect the two. [What an app saves](docs/engineering/APP_DATA.md)
- **It stays small.** Only the engine that an app needs is downloaded. Most apps start on one of about 835 KiB.

## What an app can use

| For | An app has |
| :--- | :--- |
| **Pages** | HTML, CSS, JavaScript modules, TypeScript and Python, custom elements, Shadow DOM, dialogs and forms |
| **Frameworks** | React 18 and 19, Vue 3, Svelte 5, Solid, Preact and Lit, without changes |
| **Backend** | PHP 8 with Slim 4, JavaScript, TypeScript, Rust with Axum, or Python, behind the app's own `/api/` |
| **Data** | SQLite 3, `localStorage`, `IndexedDB`, and collections that sync, with `softn:db` |
| **Graphics and sound** | Canvas 2D, WebGL 2, Three.js on the graphics card, `<audio>`, `<video>` and Web Audio |
| **Games** | Mouse capture, gamepads and touch |
| **Speed** | WebAssembly from the app's own files, and Workers |
| **When you allow it** | The network, camera, microphone, files, QR codes, the GPU, and AI models that run on the device |

`preact`, `htm`, `three` and `marked` come with SoftN, so an app need not bring them. [The browser an app is given](docs/engineering/WEB_CONTAINER_BROWSER.md) says how it all works and where it differs from an ordinary browser.

<details>
<summary>What is in a <code>.softn</code> file</summary>

It is a zip. Only the page is needed.

```text
my-app.softn
├── index.html          # the page (or public/index.html)
├── app.ts              # .js, .mjs, .ts or .py
├── backend/index.php   # optional: a backend
├── backend/schema.sql  # optional: its database, or a ready *.db
├── xdb/*.xdb           # optional: records for softn:db
├── manifest.json       # optional: name, version, icon, "engine": 2
└── permission.json     # optional: what it asks for
```

SoftN also has a page language of its own, `.ui`, with more than 100 ready components. See the [technical reference](docs/engineering/REFERENCE.md).

</details>

### Programs from other platforms

Optional packs let a SoftN app run programs that were not made for the web: Flash (`zipp-flash`), .NET and VB6 (`zipp-dotnet`), Access and Excel with VBA (`zipp-office`), Power BI projects (`zipp-bi`), Android (`zipp-android`) and, as an experiment, iOS (`zipp-ios`). softn.com has them, and loads one when an app needs it. [Flash Arcade](examples/flash-arcade/README.md) plays five Flash games in one app.

They have a [licence of their own](#licence), and the releases of SoftN contain none of them. [What each one runs](docs/engineering/ZIPP_EXTENSIONS.md)

## Put it online

| Where | What you get | Guide |
| :--- | :--- | :--- |
| **softn.com** | A page of its own in the [app directory](https://softn.com/apps) | [Publishing](https://softn.com/docs/publishing/) |
| **Your website** | Your app alone on a page, without SoftN's name on it | [Single app](docs/engineering/SINGLE_APP_RUNTIME.md) |
| **PHP hosting** | The same, with the app's files and backend kept private | [Private app](docs/engineering/SINGLE_APP_PRIVATE.md) |
| **Your own server** | One backend and database for everybody who uses the app | [Rust host](apps/softn-host-rust/PRIVATE_BACKEND.md) · [PHP host](apps/softn-host-php/SINGLE_APP_DEPLOYMENT.md) |
| **[FormLogic](https://formlogic.com)** | Hosted tables, sign-in and a workspace for a team | [FormLogic](docs/engineering/FORMLOGIC_INTEGRATION.md) |
| **A stream** | The app runs on your computer, and people see its picture | [SoftN Stream](apps/softn-stream/README.md) |
| **A page you already have** | The app inside it, as `<softn-app>` | [Web containers](https://softn.com/docs/web-containers/) |

> Never put passwords or keys in an app's files: whoever opens the file can read them. Keep them on a server.

An AI agent can publish an app, edit your listings for a limited time, or use an app after asking you: [publishing](docs/engineering/AGENT_PUBLISHING.md) · [editing](docs/engineering/AGENT_EDITING.md) · [using an app](docs/engineering/AGENT_BRIDGE.md).

## Work on SoftN

You need **Node.js 24.19 or newer** and npm. Rust is only needed for the native hosts and the kernel.

```bash
git clone https://github.com/f2i-com/softn.com.git
cd softn.com
npm ci
npm run build:packages    # the first time, this also downloads the ZIPP engine and checks it
npm run dev               # http://localhost:1420
```

| Address | What is there |
| :--- | :--- |
| `/` and `/apps` | The front page and the app directory |
| `/web/` | Runtime |
| `/studio/`, `/builder/`, `/game/` | Agent, Builder and Game Studio |
| `/docs/` | The documentation, from [`docs/content/softn-docs.json`](docs/README.md) |
| `/api/` | The directory's PHP API, when PHP 8.1 or newer is on your `PATH` |

**Where things are**

| Folder | What is in it |
| :--- | :--- |
| [`apps/`](apps/README.md) | What people open and servers run: the site, Runtime, the editors, the desktop app and the hosts |
| [`packages/`](packages/README.md) | What those are built from: the sandbox (`container`), the engine, the components and the game engine |
| [`crates/`](crates) | The Rust kernel and the local database, XDB |
| [`examples/`](examples) | Apps and games to learn from. `npm run demo:container` serves three of them |
| [`docs/`](docs/README.md) | The published guides, and [design notes](docs/engineering) |

**Before you send a change**

```bash
npm run typecheck && npm run lint
npm test                              # every suite; npm run test:shard -- 1/2 runs half of them
npm run docs:validate && npm run licenses:check
npm run build:site                    # the whole website, in dist/
npm run e2e:install && npm run e2e    # the built site in Chromium
```

Pull requests run all of these but the browser tests ([ci.yml](.github/workflows/ci.yml)). A release waits for those too ([release.yml](.github/workflows/release.yml)).

### Read more

- **Guides:** [softn.com/docs](https://softn.com/docs/)
- **[Technical reference](docs/engineering/REFERENCE.md):** how the parts fit together, the `.ui` language and its components, the engines, and the security model
- **Data:** [what an app saves](docs/engineering/APP_DATA.md) · [app tables and API](docs/engineering/APP_APIS.md) · [apps that use each other](docs/engineering/APP_CONNECTIONS.md)
- **Finding faults:** [developer tools](docs/engineering/DEVELOPER_TOOLS.md) · [what changed in each version](CHANGELOG.md)
- **AI:** [models on the device](docs/engineering/LOCAL_MODELS.md) · [an agent in the editors](docs/engineering/STUDIO_AGENT.md)

## Licence

**SoftN is open source under [Apache-2.0](LICENSE)** ([notices](NOTICE)). What you make with it is yours, under any licence you like.

**The optional runtime packs are not.** They belong to Website Live Pty Ltd (ABN 71 656 677 280, [f2i.com](https://f2i.com)) and come under `LicenseRef-ZIPP-Runtime-Proprietary` v1.1. They are free for personal, educational and non-commercial use on your own computer, in the official SoftN and OAIY, and an organisation can try them for 30 days. Commercial use needs a licence from [formlogic.com](https://formlogic.com), and so does every public site that hosts them, commercial or not. [The terms](docs/engineering/ZIPP_EXTENSIONS.md)

Built with [ZIPP](https://github.com/f2i-com/zipp.org) v0.0.58, [XDB](https://github.com/f2i-com/xdb.org) v0.1.9, [Tauri](https://tauri.app), [React](https://react.dev), [Three.js](https://threejs.org) and [Yjs](https://yjs.dev).
