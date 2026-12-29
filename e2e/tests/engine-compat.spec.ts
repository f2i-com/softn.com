/**
 * What an app's data rests on, on the engines as they are built and shipped: one form written in
 * React, and behind it the same small backend in each language an app can be written in. Each
 * one makes its database, takes what is typed, and has it again when the app is opened anew.
 *
 * ZIPP and XDB come from releases of their own. Every other suite runs them in Node, or runs one
 * language; a release of either that breaks one of the five in a browser is found here. With the
 * tests marked `@engines` elsewhere this is the suite a SoftN release has to pass whenever ZIPP
 * or XDB changed, whatever else was skipped (scripts/release/release-checks.mjs).
 */
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { containerBundle } from '../helpers/bundle';
import { clickIn, keepShadowRoots, openBundle, seeIn, shown, textIn } from '../helpers/container';
import { kept } from '../helpers/databases';
import { savedApp } from '../helpers/library';

const SCHEMA = 'CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL)';

const PAGE = `import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
function Notes() {
  const [notes, setNotes] = useState(null);
  const [text, setText] = useState('');
  const [trouble, setTrouble] = useState('');
  const ask = async (init) => {
    const answer = await fetch('/api/notes', init);
    const body = await answer.text();
    if (!answer.ok) return setTrouble(answer.status + ' ' + body);
    setNotes(JSON.parse(body).notes);
  };
  useEffect(() => { ask().catch((error) => setTrouble(String(error))); }, []);
  const send = async (event) => {
    event.preventDefault();
    await ask({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    setText('');
  };
  return <main>
    <form onSubmit={send}><input id="text" value={text} onChange={(event) => setText(event.target.value)} /><button id="save">Save</button></form>
    <p id="count">{notes ? notes.length + ' kept' : 'Opening'}</p>
    <ol id="notes">{(notes ?? []).map((note) => <li key={note.id}>{note.text}</li>)}</ol>
    <p id="trouble">{trouble}</p>
  </main>;
}
createRoot(document.getElementById('app')).render(<Notes />);`;

/** Each language's own way to a database: what somebody who writes in it would write. */
const BACKENDS: Record<string, { entry: string; files: Record<string, string> }> = {
  javascript: { entry: 'backend/server.js', files: { 'backend/server.js': `globalThis.handleRequest = (req) => {
  const db = sqlite.open('app.db');
  if (req.method === 'POST') db.run('INSERT INTO notes (text) VALUES (?)', [JSON.parse(req.body).text]);
  return { status: 200, json: { notes: db.all('SELECT id, text FROM notes ORDER BY id') } };
};` } },
  typescript: { entry: 'backend/server.ts', files: { 'backend/server.ts': `interface Note { id: number; text: string }
interface Ask { method: string; body: string }
declare const sqlite: { open(name: string): { run(sql: string, values?: unknown[]): void; all(sql: string): Note[] } };
(globalThis as any).handleRequest = (req: Ask) => {
  const db = sqlite.open('app.db');
  if (req.method === 'POST') db.run('INSERT INTO notes (text) VALUES (?)', [(JSON.parse(req.body) as Note).text]);
  const notes: Note[] = db.all('SELECT id, text FROM notes ORDER BY id');
  return { status: 200, json: { notes } };
};` } },
  python: { entry: 'backend/server.py', files: { 'backend/server.py': `import json

def handle_request(req):
    db = sqlite.open("app.db")
    if req["method"] == "POST":
        db.run("INSERT INTO notes (text) VALUES (?)", [json.loads(req["body"])["text"]])
    return {"status": 200, "json": {"notes": db.all("SELECT id, text FROM notes ORDER BY id")}}
` } },
  php: { entry: 'backend/index.php', files: { 'backend/index.php': `<?php
$db = new PDO('sqlite:app.db');
$db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $in = json_decode(file_get_contents('php://input'), true);
    $db->beginTransaction();
    $db->prepare('INSERT INTO notes (text) VALUES (?)')->execute([$in['text']]);
    $db->commit();
}
header('Content-Type: application/json');
echo json_encode(['notes' => $db->query('SELECT id, text FROM notes ORDER BY id')->fetchAll(PDO::FETCH_ASSOC)]);
` } },
  rust: { entry: 'backend/src/main.rs', files: { 'backend/Cargo.toml': '[package]\nname = "notes"\nversion = "0.1.0"\nedition = "2021"\n', 'backend/src/main.rs': `use axum::{extract::State, routing::get, Json, Router};
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};

#[derive(Serialize)]
struct Note { id: i64, text: String }
#[derive(Serialize)]
struct Notes { notes: Vec<Note> }
#[derive(Deserialize)]
struct NewNote { text: String }

async fn all(pool: &SqlitePool) -> Json<Notes> {
    let rows = sqlx::query("SELECT id, text FROM notes ORDER BY id").fetch_all(pool).await.unwrap();
    let notes = rows.into_iter().map(|r| Note { id: r.get::<i64, _>(0), text: r.get::<String, _>(1) }).collect();
    Json(Notes { notes })
}
async fn list(State(pool): State<SqlitePool>) -> Json<Notes> { all(&pool).await }
async fn add(State(pool): State<SqlitePool>, Json(body): Json<NewNote>) -> Json<Notes> {
    sqlx::query("INSERT INTO notes (text) VALUES (?)").bind(&body.text).execute(&pool).await.unwrap();
    all(&pool).await
}

#[tokio::main]
async fn main() {
    let pool = SqlitePool::connect("sqlite:app.db").await.unwrap();
    let app = Router::new().route("/api/notes", get(list).post(add)).with_state(pool);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8080").await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
` } },
};

let script = '';
test.beforeAll(async () => {
  const out = await build({
    stdin: { contents: PAGE, loader: 'jsx', resolveDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..') },
    bundle: true, write: false, format: 'esm', jsx: 'automatic', minify: true, define: { 'process.env.NODE_ENV': '"production"' },
  });
  script = out.outputFiles[0].text;
});

/** The notes in the app's one kept database, by Node's SQLite alone. */
async function keptNotes(page: Page, info: TestInfo): Promise<string[]> {
  const records = await kept(page);
  if (records.length === 0) return [];
  expect(records.map((record) => record.dbKey)).toEqual(['app.db']);
  const file = info.outputPath('kept.db');
  writeFileSync(file, Buffer.from(records[0].bytes));
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    return db.prepare('SELECT text FROM notes ORDER BY id').all().map((row) => String(row.text));
  } finally {
    db.close();
  }
}

/** The notes on the page; what went wrong instead, where something did. */
const listed = async (page: Page) => [await textIn(page, '#count'), await textIn(page, '#notes'), await textIn(page, '#trouble')];

async function write(page: Page, text: string): Promise<void> {
  await clickIn(page, '#text');
  await page.keyboard.type(text);
  await expect.poll(async () => (await seeIn(page, '#text'))?.value).toBe(text);
  await page.keyboard.press('Enter');
}

const COVERS: Record<string, string[]> = {
  javascript: ['JavaScript requests', 'a React form'],
  typescript: ['TypeScript requests'],
  python: ['Python requests'],
  php: ['PHP PDO requests'],
  rust: ['Rust requests'],
};

for (const [language, { entry, files }] of Object.entries(BACKENDS)) {
  test(`a React form's notes are kept by a ${language} backend, and are there when the app is opened again`, { tag: '@engines', annotation: COVERS[language].map((description) => ({ type: 'covers', description })) }, async ({ page }, info) => {
    test.setTimeout(150_000);
    await keepShadowRoots(page);
    const name = `Notes in ${language}`;
    await openBundle(page, 'Notes.softn', containerBundle({
      'manifest.json': JSON.stringify({
        name, version: '1.0.0', engine: 2, main: 'index.html',
        backend: { runtime: language, entry, mode: 'api', routes: ['/api/'] },
        databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true, seedSql: SCHEMA }],
      }),
      'index.html': '<!doctype html><title>Notes</title><div id="app"></div><script type="module" src="./page.js"></script>',
      'page.js': script,
      ...files,
    }));
    await expect.poll(() => shown(page), { timeout: 60_000 }).toContain('Save');
    await expect.poll(() => listed(page), { timeout: 60_000 }).toEqual(['0 kept', '', '']);
    await write(page, `It’s kept, "${language}"`);
    await expect.poll(() => listed(page)).toEqual(['1 kept', `It’s kept, "${language}"`, '']);
    await expect.poll(() => keptNotes(page, info), { timeout: 30_000 }).toEqual([`It’s kept, "${language}"`]);

    await page.goto('/web/');
    await savedApp(page, name).open.click({ timeout: 60_000 });
    await expect.poll(() => listed(page), { timeout: 60_000 }).toEqual(['1 kept', `It’s kept, "${language}"`, '']);
    await write(page, 'A second');
    await expect.poll(() => listed(page)).toEqual(['2 kept', `It’s kept, "${language}"A second`, '']);
    await expect.poll(() => keptNotes(page, info), { timeout: 30_000 }).toEqual([`It’s kept, "${language}"`, 'A second']);
  });
}
