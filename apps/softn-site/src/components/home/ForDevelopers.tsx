import { useState } from 'react';
import { REPO_URL } from '../../lib/appUrls';
import { Code, type HighlightLanguage } from '../../lib/highlight';
import { Starters } from './Starters';
import { FORMAT_GUIDE_HREF, HOSTING_GUIDE_HREF, HTML_GUIDE_HREF, WEB_CONTAINERS_GUIDE_HREF } from '../../lib/guides';

const FRONTEND = `import { useEffect, useState } from 'react';

export default function Orders() {
  const [items, setItems] = useState([]);
  const load = () => fetch('/api/items').then((r) => r.json()).then(setItems);
  useEffect(() => { load(); }, []);

  const add = (event) => {
    event.preventDefault();
    const title = new FormData(event.target).get('title');
    fetch('/api/items', { method: 'POST', body: JSON.stringify({ title }) }).then(load);
  };

  return (
    <form onSubmit={add}>
      <input name="title" />
      <button>Add</button>
      <ul>{items.map((item) => <li key={item.id}>{item.title}</li>)}</ul>
    </form>
  );
}`;

const BACKEND = `<?php
header('Content-Type: application/json');
$db = new PDO('sqlite:app.db');

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  $body = json_decode(file_get_contents('php://input'), true);
  $add = $db->prepare('INSERT INTO items (title) VALUES (?)');
  $add->execute([$body['title']]);
}

$rows = $db->query('SELECT id, title FROM items ORDER BY id DESC');
echo json_encode($rows->fetchAll(PDO::FETCH_ASSOC));`;

const MANIFEST = `{
  "engine": 2,
  "name": "Order Desk",
  "main": "public/index.html",
  "frontendRoot": "public",
  "backend": {
    "runtime": "php",
    "entry": "backend/index.php",
    "mode": "api",
    "routes": ["/api/"]
  },
  "databases": [
    { "name": "app", "engine": "sqlite", "file": "app.db", "seedSql": "backend/schema.sql", "persist": true }
  ]
}`;

const TABS: Array<{ id: string; file: string; language: HighlightLanguage; note: string; source: string }> = [
  { id: 'frontend', file: 'App.jsx', language: 'markup', note: 'An ordinary React component. Vue and plain HTML work the same way.', source: FRONTEND },
  { id: 'backend', file: 'backend/index.php', language: 'php', note: 'JavaScript, TypeScript, Rust and Python can stand here too.', source: BACKEND },
  { id: 'manifest', file: 'manifest.json', language: 'json', note: 'Says what the file holds: the pages, the backend and the database.', source: MANIFEST },
];

const GUIDES = [
  { href: '/docs/first-app/', label: 'Make your first app', detail: 'Change one line of a working app and keep the file.' },
  { href: WEB_CONTAINERS_GUIDE_HREF, label: 'Pages, backend and SQLite', detail: 'What runs where, and which languages a backend can use.' },
  { href: FORMAT_GUIDE_HREF, label: 'Inside a .softn file', detail: 'A zip with a manifest, your source and what the app may use.' },
  { href: HOSTING_GUIDE_HREF, label: 'Host it yourself', detail: 'Put the same file on your own server for many people.' },
];

/** What a developer wants to see before reading a guide: the code, and where the rest is written down. */
export function ForDevelopers() {
  const [active, setActive] = useState(TABS[0]);
  const [copied, setCopied] = useState(false);

  const select = (tab: (typeof TABS)[number]) => {
    setActive(tab);
    setCopied(false);
  };
  const copy = () => {
    navigator.clipboard?.writeText(active.source).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }, () => { /* The code can still be selected. */ });
  };

  return (
    <section className="band" id="developers" aria-labelledby="developers-heading">
      <div className="wrap dev-layout">
        <div className="band-head">
          <h2 className="band-title" id="developers-heading">For developers</h2>
          <p className="band-sub">
            A .softn file is a web app in a zip: <a href={HTML_GUIDE_HREF}>HTML, React or Vue</a> in front, and PHP,
            JavaScript, TypeScript, Rust or Python with SQLite behind it. The ZIPP engine runs all of it in WebAssembly
            in the browser, and the backend can run on your own server instead.
          </p>
        </div>
        <div className="dev-code">
          <div className="dev-bar">
            <div className="dev-tabs" role="tablist" aria-label="Files of one app">
              {TABS.map((tab, index) => (
                <button key={tab.id} id={'dev-tab-' + tab.id} type="button" role="tab" aria-selected={tab === active}
                  aria-controls="dev-panel" tabIndex={tab === active ? 0 : -1} onClick={() => select(tab)}
                  onKeyDown={(event) => {
                    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 }[event.key];
                    if (next === undefined) return;
                    event.preventDefault();
                    const tab = TABS[(next + TABS.length) % TABS.length];
                    select(tab);
                    document.getElementById('dev-tab-' + tab.id)?.focus();
                  }}>
                  {tab.file}
                </button>
              ))}
            </div>
            <button type="button" className="dev-copy" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <div id="dev-panel" role="tabpanel" aria-labelledby={'dev-tab-' + active.id}>
            <Code source={active.source} className="lang-code" label={active.file} language={active.language} />
            <p className="dev-note">{active.note}</p>
          </div>
        </div>
        <div id="docs">
          <ul className="dev-guides">
            {GUIDES.map(({ href, label, detail }) => (
              <li key={href}>
                <a href={href}><strong>{label}</strong><span>{detail}</span></a>
              </li>
            ))}
          </ul>
          <p className="dev-more">
            <a className="quiet-link" href="/docs/">All guides</a>
            <a className="quiet-link" href={REPO_URL} target="_blank" rel="noreferrer">Source on GitHub</a>
          </p>
        </div>
        <Starters />
      </div>
    </section>
  );
}
