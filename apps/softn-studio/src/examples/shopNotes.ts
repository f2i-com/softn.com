import type { ExampleProject } from './index';
import picture from './shopNotes.webp';

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="16" fill="#0d9488"/><path d="M18 22h28v4H18zm0 10h20v4H18zm0 10h28v4H18z" fill="#ffffff"/><circle cx="46" cy="34" r="5" fill="#fde047"/></svg>`;

/** An app with a server part: a page in TypeScript that asks a PHP script, which keeps the notes in an SQLite database. */
export const SHOP_NOTES: ExampleProject = {
  id: 'shop-notes',
  name: 'Shop notes (example)',
  card: { name: 'Shop notes', kind: 'Notes kept in a database', tag: 'PHP', picture },
  description: 'Write down what has to be done, and cross it off. The notes are kept in a database.',
  files: [
    {
      path: 'manifest.json',
      content: JSON.stringify(
        {
          engine: 2,
          name: 'Shop notes',
          version: '2.0.0',
          description: 'Write down what has to be done, and cross it off. The notes are kept in a database.',
          main: 'index.html',
          icon: 'assets/icon.svg',
          backend: {
            runtime: 'php',
            entry: 'backend/index.php',
            mode: 'api',
            routes: ['/api/'],
          },
          databases: [
            {
              name: 'notes',
              engine: 'sqlite',
              file: 'notes.db',
              seedSql: 'backend/schema.sql',
              persist: true,
            },
          ],
          files: {
            ui: ['index.html'],
            logic: ['app.ts'],
            xdb: [],
            assets: ['assets/icon.svg', 'styles.css', 'backend/index.php', 'backend/schema.sql'],
          },
          config: {
            execution: 'worker',
          },
        },
        null,
        2
      ),
    },
    {
      path: 'permission.json',
      content: JSON.stringify({ permissions: {} }, null, 2),
    },
    {
      path: 'assets/icon.svg',
      content: ICON_SVG,
    },
    {
      path: 'styles.css',
      content: `* { box-sizing: border-box; }
body {
  margin: 0;
  background: #eef1f4;
  color: #1c2733;
  font-family: system-ui, sans-serif;
}
main { max-width: 38rem; margin: 0 auto; padding: 2.5rem 1.25rem; }
h1 { margin: 0; font-size: 2.25rem; letter-spacing: -0.02em; }
main > p { margin: 0.25rem 0 1.5rem; color: #566474; }
form { display: flex; flex-wrap: wrap; gap: 0.625rem; margin-bottom: 1.5rem; }
input, select, button { min-height: 2.75rem; border: 1px solid #b6c0cb; border-radius: 8px; background: #fff; color: inherit; font: inherit; }
input { flex: 1 1 12rem; min-width: 0; padding: 0 0.75rem; }
select { padding: 0 0.5rem; }
button { padding: 0 1rem; font-weight: 600; cursor: pointer; }
form button { border-color: #274c77; background: #274c77; color: #fff; }
article { display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.5rem; padding: 0.75rem 0.875rem; border-radius: 10px; background: #fff; }
article div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
article small { display: block; color: #566474; }
.done { color: #566474; text-decoration: line-through; }
`,
    },
    {
      path: 'index.html',
      content: `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Shop notes</title>
    <link rel="icon" href="./assets/icon.svg" />
    <link rel="stylesheet" href="./styles.css" />
  </head>
  <body>
    <main id="app"></main>
    <script type="module" src="./app.ts"></script>
  </body>
</html>
`,
    },
    {
      path: 'app.ts',
      content: `import { h, render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import htm from 'htm';

const html = htm.bind(h);
const PLACES = ['Kitchen', 'Front desk', 'Orders'];

interface Note {
  id: number;
  title: string;
  tag: string;
  done: number;
}

function App() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [title, setTitle] = useState('');
  const [tag, setTag] = useState(PLACES[0]);

  async function loadNotes() {
    const res = await fetch('/api/notes');
    const data = await res.json();
    setNotes(Array.isArray(data.notes) ? data.notes : []);
  }

  useEffect(() => {
    void loadNotes();
  }, []);

  async function addNote(e: Event) {
    e.preventDefault();
    const clean = title.trim();
    if (!clean) return;
    await fetch('/api/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: clean, tag }),
    });
    setTitle('');
    await loadNotes();
  }

  async function toggleNote(id: number) {
    await fetch(\`/api/notes/\${id}\`, { method: 'PATCH' });
    await loadNotes();
  }

  async function deleteNote(id: number) {
    await fetch(\`/api/notes/\${id}\`, { method: 'DELETE' });
    await loadNotes();
  }

  const open = notes.filter((note) => !note.done).length;

  return html\`
    <h1>Shop notes</h1>
    <p>\${open} to do</p>
    <form onSubmit=\${addNote}>
      <input
        aria-label="Note"
        value=\${title}
        onInput=\${(e: Event) => setTitle((e.target as HTMLInputElement).value)}
        placeholder="What has to be done?"
      />
      <select
        aria-label="Where"
        onChange=\${(e: Event) => setTag((e.target as HTMLSelectElement).value)}
      >
        \${PLACES.map((place) => html\`<option selected=\${place === tag}>\${place}</option>\`)}
      </select>
      <button type="submit">Add</button>
    </form>
    \${notes.map(
      (note) => html\`
        <article key=\${note.id}>
          <div class=\${note.done ? 'done' : ''}>
            \${note.title}
            <small>\${note.tag}</small>
          </div>
          <button type="button" onClick=\${() => toggleNote(note.id)}>\${note.done ? 'Reopen' : 'Done'}</button>
          <button type="button" onClick=\${() => deleteNote(note.id)}>Delete</button>
        </article>
      \`
    )}
  \`;
}

const root = document.getElementById('app');
if (root) render(html\`<\${App} />\`, root);
`,
    },
    {
      path: 'backend/schema.sql',
      content: `CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT 'Kitchen',
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO notes (title, tag, done) VALUES ('Order oat milk before Friday', 'Orders', 0);
INSERT INTO notes (title, tag, done) VALUES ('Descale the coffee machine', 'Kitchen', 0);
INSERT INTO notes (title, tag, done) VALUES ('Print the new opening hours', 'Front desk', 1);
`,
    },
    {
      path: 'backend/index.php',
      content: `<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');

$pdo = new PDO('sqlite:notes.db');
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/api/notes', PHP_URL_PATH) ?: '/api/notes';

if ($method === 'GET' && $path === '/api/notes') {
    $rows = $pdo->query('SELECT id, title, tag, done FROM notes ORDER BY id DESC')->fetchAll();
    echo json_encode(['notes' => $rows]);
    exit;
}

if ($method === 'POST' && $path === '/api/notes') {
    $payload = json_decode(file_get_contents('php://input') ?: '{}', true);
    $title = trim((string)($payload['title'] ?? ''));
    $tag = trim((string)($payload['tag'] ?? 'Kitchen')) ?: 'Kitchen';
    if ($title === '') {
        http_response_code(422);
        echo json_encode(['error' => 'Title is required']);
        exit;
    }
    $stmt = $pdo->prepare('INSERT INTO notes (title, tag, done) VALUES (?, ?, 0)');
    $stmt->execute([$title, $tag]);
    $id = (int)$pdo->lastInsertId();
    $row = $pdo->query('SELECT id, title, tag, done FROM notes WHERE id = ' . $id)->fetch();
    http_response_code(201);
    echo json_encode(['note' => $row]);
    exit;
}

if ($method === 'PATCH' && preg_match('#^/api/notes/(\\d+)$#', $path, $m)) {
    $id = (int)$m[1];
    $stmt = $pdo->prepare('UPDATE notes SET done = CASE WHEN done = 0 THEN 1 ELSE 0 END WHERE id = ?');
    $stmt->execute([$id]);
    $row = $pdo->query('SELECT id, title, tag, done FROM notes WHERE id = ' . $id)->fetch();
    echo json_encode(['note' => $row]);
    exit;
}

if ($method === 'DELETE' && preg_match('#^/api/notes/(\\d+)$#', $path, $m)) {
    $id = (int)$m[1];
    $stmt = $pdo->prepare('DELETE FROM notes WHERE id = ?');
    $stmt->execute([$id]);
    echo json_encode(['deleted' => $id]);
    exit;
}

http_response_code(404);
echo json_encode(['error' => 'Not found', 'path' => $path]);
`,
    },
  ],
};
