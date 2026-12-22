import type { ReactNode } from 'react';
import {
  DATA_GUIDE_HREF,
  FORMLOGIC_GUIDE_HREF,
  HTML_GUIDE_HREF,
  PERMISSIONS_GUIDE_HREF,
  PUBLISHING_GUIDE_HREF,
  RUNTIME_EXTENSIONS_GUIDE_HREF,
} from '../../lib/guides';

/**
 * What a newcomer asks before trying it, answered for SoftN as it is today. An answer that stops being true is a
 * bug. index.html carries the same questions and answers for search engines; test/home-faq.test.tsx keeps the two equal.
 */
const FAQ: Array<{ q: string; a: ReactNode }> = [
  {
    q: 'Do I need an account, or to pay?',
    a: (
      <>
        No. You can play, make and publish apps without an account, and SoftN is free and open source. To build with AI
        you connect an AI of your own, which may charge you. The add-ons for Flash, Office, Windows, Android and iPhone
        files are free for personal use and learning, and other uses need <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>a licence</a>.
      </>
    ),
  },
  {
    q: 'Is it safe to open somebody else’s app?',
    a: (
      <>
        An app runs in a sandbox: it cannot read your files, your other tabs or another app’s data. If it wants the
        camera, the microphone or the internet it has to say so, and you are asked, unless the site has marked the app as
        trusted. What you type into an app is up to you, so do not give a password to one you do not
        know. <a href={PERMISSIONS_GUIDE_HREF}>Permissions</a>
      </>
    ),
  },
  {
    q: 'Where is my data kept?',
    a: (
      <>
        On your device, unless the app says otherwise. Some apps also keep a database on the server they are published
        on, shared by everyone who uses them, and a hosted app keeps its data there. To give a team its own sign-in and
        records, host the app with <a href={FORMLOGIC_GUIDE_HREF}>FormLogic</a>. <a href={DATA_GUIDE_HREF}>Data and offline use</a>
      </>
    ),
  },
  {
    q: 'Does it work offline?',
    a: (
      <>
        Open the app once with a connection. When its card in Runtime says Offline ready, it opens without one. Anything
        the app gets from the internet or from a server still needs a connection.
      </>
    ),
  },
  {
    q: 'Can I change somebody else’s app?',
    a: (
      <>
        Yes, in your own copy: press Remix on its page, or open its .softn file in Agent or Builder. If you publish the
        copy, the original is credited. Only the person with the original’s <a href={PUBLISHING_GUIDE_HREF}>edit key</a> can
        change that one, and some hosted apps keep their server code to themselves and cannot be copied.
      </>
    ),
  },
  {
    q: 'Can I bring a website I already have?',
    a: (
      <>
        If it runs in the browser, yes. Zip the built site, with its index.html, and open the zip in Builder, Agent or
        Runtime. It can reach other sites only if you list them and the person using it allows
        it. <a href={HTML_GUIDE_HREF}>What carries across</a>
      </>
    ),
  },
];

export function HomeFaq() {
  return (
    <section className="band" id="faq" aria-labelledby="faq-heading">
      <div className="wrap faq-layout">
        <h2 className="band-title" id="faq-heading">Questions</h2>
        <div className="faq-list">
          {FAQ.map(({ q, a }) => (
            <details className="faq" key={q}>
              <summary className="faq-q">{q}</summary>
              <p className="faq-a">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
