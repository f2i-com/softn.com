import type { ExampleProject } from './index';
import picture from './birdLog.webp';

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="16" fill="#2f5d62"/><path d="M14 38c10 2 14-4 16-12 2-7 12-8 15-1l7 3-7 3c0 12-8 19-18 19-6 0-11-5-13-12z" fill="#fdf6e3"/><circle cx="40" cy="26" r="2" fill="#2f5d62"/></svg>`;

/** A web app in TypeScript, with no build step: one page, one script, and records kept on the device. */
export const BIRD_LOG: ExampleProject = {
  id: 'bird-log',
  name: 'Bird log (example)',
  card: { name: 'Bird log', kind: 'Birds seen, and how many', tag: 'TypeScript', picture },
  description: 'Write down the birds you see and compare how many there were of each.',
  files: [
    {
      path: 'manifest.json',
      content: JSON.stringify(
        {
          engine: 2,
          name: 'Bird log',
          version: '2.0.0',
          description: 'Write down the birds you see and compare how many there were of each.',
          main: 'index.html',
          icon: 'assets/icon.svg',
          files: {
            ui: ['index.html'],
            logic: ['app.ts'],
            xdb: ['xdb/sightings.xdb'],
            assets: ['assets/icon.svg', 'styles.css'],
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
  background: #f3efe4;
  color: #22302f;
  font-family: system-ui, sans-serif;
}
main { max-width: 36rem; margin: 0 auto; padding: 2.5rem 1.25rem; }
h1 { margin: 0; font-size: 2.25rem; letter-spacing: -0.02em; }
p { margin: 0.25rem 0 1.5rem; color: #5a6763; }
form { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: end; margin-bottom: 1.75rem; }
label { display: grid; gap: 0.25rem; font-size: 0.875rem; }
.bird { flex: 1 1 12rem; }
input, button { min-height: 2.75rem; border-radius: 8px; font: inherit; }
input { width: 100%; padding: 0 0.75rem; border: 1px solid #b9bfae; background: #fffdf6; color: inherit; }
.many input { width: 5.5rem; }
button { padding: 0 1.25rem; border: 0; background: #2f5d62; color: #fffdf6; font-weight: 600; cursor: pointer; }
ul { margin: 0; padding: 0; list-style: none; }
li { display: grid; grid-template-columns: 8rem 1fr 2rem; gap: 0.75rem; align-items: center; padding: 0.625rem 0; border-top: 1px solid #d8d6c6; }
li b { font-weight: 600; overflow-wrap: anywhere; }
.bar { height: 0.875rem; border-radius: 3px; background: #c98a2b; }
.count { text-align: right; font-variant-numeric: tabular-nums; }
`,
    },
    {
      path: 'index.html',
      content: `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Bird log</title>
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
import { useState } from 'preact/hooks';
import htm from 'htm';
import { db } from 'softn:db';

const html = htm.bind(h);

interface Sighting {
  id: string;
  bird: string;
  count: number;
}

// Kept on this device. The list starts with what is in xdb/sightings.xdb.
const all = () => db.query('sightings') as Sighting[];

function App() {
  const [sightings, setSightings] = useState<Sighting[]>(all);
  const [bird, setBird] = useState('');
  const [count, setCount] = useState('1');
  const most = Math.max(1, ...sightings.map((sighting) => sighting.count));
  const total = sightings.reduce((sum, sighting) => sum + sighting.count, 0);

  const add = (event: Event) => {
    event.preventDefault();
    const name = bird.trim();
    if (!name) return;
    const seen = Math.max(1, Math.floor(Number(count)) || 1);
    const known = sightings.find((sighting) => sighting.bird.toLowerCase() === name.toLowerCase());
    if (known) db.update(known.id, { count: known.count + seen });
    else db.create('sightings', { bird: name, count: seen });
    setSightings(all());
    setBird('');
    setCount('1');
  };

  return html\`
    <h1>Bird log</h1>
    <p>\${total} birds of \${sightings.length} kinds</p>
    <form onSubmit=\${add}>
      <label class="bird">
        Bird
        <input value=\${bird} onInput=\${(event: Event) => setBird((event.target as HTMLInputElement).value)} />
      </label>
      <label class="many">
        How many
        <input type="number" min="1" value=\${count} onInput=\${(event: Event) => setCount((event.target as HTMLInputElement).value)} />
      </label>
      <button type="submit">Add</button>
    </form>
    <ul>
      \${sightings.map((sighting) => html\`
        <li key=\${sighting.id}>
          <b>\${sighting.bird}</b>
          <span class="bar" style=\${{ width: \`\${Math.round((sighting.count / most) * 100)}%\` }}></span>
          <span class="count">\${sighting.count}</span>
        </li>
      \`)}
    </ul>
  \`;
}

const root = document.getElementById('app');
if (root) render(html\`<\${App} />\`, root);
`,
    },
    {
      path: 'xdb/sightings.xdb',
      content: JSON.stringify(
        {
          collection: 'sightings',
          records: [
            { id: 'sighting-1', bird: 'House sparrow', count: 14 },
            { id: 'sighting-2', bird: 'Goldfinch', count: 9 },
            { id: 'sighting-3', bird: 'Blackbird', count: 5 },
            { id: 'sighting-4', bird: 'Wren', count: 2 },
          ],
        },
        null,
        2
      ),
    },
  ],
};
