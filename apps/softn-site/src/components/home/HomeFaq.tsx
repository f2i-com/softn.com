import React from 'react';
import { BUILDER_HREF } from '../../lib/appUrls';
import { Reveal } from '../Reveal';
import {
  AI_PUBLISHING_GUIDE_HREF,
  DATA_GUIDE_HREF,
  FORMLOGIC_GUIDE_HREF,
  GAME_STUDIO_GUIDE_HREF,
  HOSTING_GUIDE_HREF,
  HTML_GUIDE_HREF,
  NESTED_APPS_GUIDE_HREF,
  PUBLISHING_GUIDE_HREF,
  RUNTIME_EXTENSIONS_GUIDE_HREF,
  WEB_CONTAINERS_GUIDE_HREF,
} from '../../lib/guides';

interface Answer {
  q: string;
  a: React.ReactNode;
}

/**
 * The questions a newcomer asks, answered for SoftN as it is today. An answer that stops being true is a bug: these
 * claim nothing the runtime, the directory or FormLogic does not do.
 */
const FAQ: Answer[] = [
  {
    q: 'How do Agent and Game Studio work together?',
    a: (
      <>
        Under <a href="#games">3D games</a>, choose <strong>Create a game with AI</strong>. In Agent, connect a
        model and describe the scene, controls and win condition. Ask Agent to playtest the game and prepare a
        link, then choose <strong>Play in universal player</strong> in chat. To move objects yourself, open
        Game Studio from the toolbar, choose <strong>Apply changes</strong> and then <strong>Run</strong>.
        To build a game yourself, choose <strong>New → Game Studio</strong> in <a href={BUILDER_HREF}>Builder</a>
        and start with Maple Shrine or a blank scene.{' '}
        <a href={GAME_STUDIO_GUIDE_HREF}>Read the Game Studio guide</a>.
      </>
    ),
  },
  {
    q: 'Can SoftN run real backend code locally in my browser?',
    a: (
      <>
        Yes. A SoftN v2 Web Container bundles standard frontend files alongside a real HTTP backend — PHP (including Slim
        4 and PDO SQLite), JavaScript, TypeScript, Rust, or Python — and an XDB SQLite database inside one{' '}
        <code>.softn</code> file. When opened in your browser, the backend executes inside a ZIPP WebAssembly Worker with
        IndexedDB persistence, so full-stack apps run completely locally with no server or Docker install.{' '}
        <a href={WEB_CONTAINERS_GUIDE_HREF}>Full-Stack Web Containers</a>
      </>
    ),
  },
  {
    q: 'Can I host the same app multi-user, and is backend code still sandboxed?',
    a: (
      <>
        Yes. Run the exact same <code>.softn</code> bundle through the directory’s flexible hosting (<code>browser</code>,{' '}
        <code>server</code>, or <code>hybrid</code> with <code>?mode=local</code>), on <code>softn-server</code>{' '}
        (single-app or multi-tenant), or on <code>softn-host-php</code> with zero app code changes. Every incoming
        backend request still executes inside ZIPP’s interpreter-only <code>safe-sandbox</code> VM (no native OS PHP,
        Python, or shell execution, strict memory and time bounds) against shared WAL SQLite on disk.{' '}
        <a href={HOSTING_GUIDE_HREF}>Hosting and multi-user sandboxing</a>
      </>
    ),
  },
  {
    q: 'Is this HTML?',
    a: (
      <>
        Yes. A web container draws HTML and CSS and runs your app’s scripts in a WebAssembly Worker. You can
        also use SoftN’s optional <code>.ui</code> templates. <a href={HTML_GUIDE_HREF}>HTML and SoftN</a>
      </>
    ),
  },
  {
    q: 'What does Runtime download for offline use?',
    a: (
      <>
        Open the app online once. Runtime saves its files and the engine its code needs. Many vanilla JavaScript,
        React and Vue apps use the lite engine. Python and code that uses <code>Intl</code> need the full engine.
        A classic <code>.ui</code> app also installs its renderer and the components its pages use.
        Runtime Home shows when an app is ready to reopen offline. External services still need a connection.{' '}
        <a href={DATA_GUIDE_HREF}>Offline use and local data</a>
      </>
    ),
  },
  {
    q: 'Can I edit the React or Vue starter after exporting it?',
    a: (
      <>
        Yes. Reopen its <code>.softn</code> file in Agent or Builder and edit <code>app.js</code>,{' '}
        <code>App.jsx</code> or <code>App.vue</code>. Preview runs your change. Each editor downloads the
        JSX or Vue tools when you first preview that format, then keeps them for offline editing. If you
        import a compiled site, you can edit the files you included in the upload.
        {' '}<a href={HTML_GUIDE_HREF}>Working with web apps</a>
      </>
    ),
  },
  {
    q: 'Can I bring a website?',
    a: (
      <>
        Yes — client-side web apps and compiled static builds (<code>dist/index.html</code> from Vite, React, Preact, Vue,
        or Vanilla JS) can be zipped directly into a <code>.softn</code> container with zero rewrites, even without a{' '}
        <code>manifest.json</code>. External network calls stay blocked unless declared in <code>permission.json</code> and
        approved by the user. <a href={HTML_GUIDE_HREF}>What carries across</a>
      </>
    ),
  },
  {
    q: 'Can I edit someone else’s app?',
    a: (
      <>
        Open a directory bundle in Agent or Builder to edit your own copy of its files. Publishing your changes
        as a remix credits the original author. Updating their original listing requires their edit key.
      </>
    ),
  },
  {
    q: 'Where does my data live?',
    a: (
      <>
        In your browser, by default: the runtime keeps each app’s records on your device, and you can export them. An app
        that declares storage also gets a database on the server it is published to, shared by everyone who runs it, and
        the page asks you before it is used. Hosted with FormLogic, an app’s records live on that FormLogic site.{' '}
        <a href={DATA_GUIDE_HREF}>Data and offline use</a>
      </>
    ),
  },
  {
    q: 'What does FormLogic add?',
    a: (
      <>
        FormLogic hosts SoftN apps inside a workspace: sign-in and members with roles, a database with forms and records,
        automations, server code and your own domain. The app keeps its source; FormLogic adds the people and the data
        around it. <a href={FORMLOGIC_GUIDE_HREF}>SoftN and FormLogic</a>
      </>
    ),
  },
  {
    q: 'How can an AI publish for me?',
    a: (
      <>
        SoftN Agent writes and changes apps. You decide when to publish. An AI agent connected to a FormLogic site can build
        an app there and prepare it for the directory, then hand you a link: nothing is public until you approve it.{' '}
        <a href={AI_PUBLISHING_GUIDE_HREF}>Publish with your AI agent</a>. A script can also publish a <code>.softn</code>{' '}
        with one request to the directory’s API, which answers with an edit key: whoever holds it can update the app, so
        keep it out of a model’s reach. <a href={PUBLISHING_GUIDE_HREF}>Publishing</a>
      </>
    ),
  },
  {
    q: 'Can a SoftN web app embed other apps or Flash .swf files?',
    a: (
      <>
        Yes. A v2 web container can nest archive-local <code>.softn</code> apps or embed binaries directly with{' '}
        <code>{'<softn-app src="games/clock.swf">'}</code> (plus classic <code>{'<embed>'}</code> /{' '}
        <code>{'<object>'}</code> Flash tags, which SoftN rewrites into sandboxed closed-ShadowRoot{' '}
        <code>{'<softn-app>'}</code> boxes). Every embed reuses the container’s verified runtime pack while keeping
        each instance isolated in its own dedicated Web Worker with ephemeral storage and default-deny permissions.{' '}
        <a href={NESTED_APPS_GUIDE_HREF}>Nested and embedded apps</a>
      </>
    ),
  },
  {
    q: 'Is SoftN open source — and how are ZIPP runtime extensions licensed?',
    a: (
      <>
        SoftN Core, ZIPP Core, and the container integration SDK are <strong>Apache License 2.0</strong> (default core
        builds include zero proprietary binaries). Optional signed sibling runtimes (<code>zipp-dotnet</code> + VB6,{' '}
        <code>zipp-flash</code>, <code>zipp-android</code>, <code>zipp-office</code>, <code>zipp-bi</code>, and
        experimental <code>zipp-ios</code>) are distributed
        separately by Website Live Pty Ltd (ABN 71 656 677 280, ACN 656 677 280) under{' '}
        <code>LicenseRef-ZIPP-Runtime-Proprietary</code> v1.0: free for personal, educational, and non-commercial
        development in SoftN and OAIY, plus a single 30-day organisation-wide non-production evaluation; commercial use
        and all public or production hosting require a licence via{' '}
        <a href="https://formlogic.com" target="_blank" rel="noreferrer">
          FormLogic
        </a>
        . Apps you build always remain yours. <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>Runtime extensions</a>
      </>
    ),
  },
];

export function HomeFaq(): React.ReactElement {
  return (
    <Reveal as="section" className="band band-split band-faq" id="faq">
      <div className="wrap">
        <div className="band-head">
          <p className="eyebrow">Questions</p>
          <h2 className="band-title">What people ask first.</h2>
        </div>
        <div className="faq-list">
          {FAQ.map((item) => (
            <details className="faq" key={item.q}>
              <summary className="faq-q">{item.q}</summary>
              <div className="faq-a">{item.a}</div>
            </details>
          ))}
        </div>
      </div>
    </Reveal>
  );
}
