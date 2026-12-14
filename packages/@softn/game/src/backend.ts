/** Authoring source only. The guest talks to this backend through /api/. */
export interface GameBackend {
  language: 'js' | 'ts';
  code: string;
  schema: string;
}

export const gameBackendSourceLimit = 100_000;

/** Optional ZIPP frontend hook for a new game using the starter leaderboard. */
export const gameScoreHook = `export function win(game) {
  game.jump();
  fetch('/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Player', score: game.totalScore }),
  }).then(response => {
    if (!response.ok) throw new Error('Score request returned ' + response.status);
    return response.json();
  }).then(data => {
    if (game.won && data.scores.length) {
      document.getElementById('message').textContent =
        'All collected!   ·   Best score ' + data.scores[0].score + '   ·   Restart to play again';
    }
  }).catch(error => {
    if (game.won) document.getElementById('message').textContent = 'All collected!   ·   Could not save score';
    console.warn(String(error));
  });
}
`;

export function validateGameBackend(value: unknown): asserts value is GameBackend {
  const b = value as GameBackend;
  if (!b || (b.language !== 'js' && b.language !== 'ts') ||
      typeof b.code !== 'string' || b.code.length > gameBackendSourceLimit ||
      typeof b.schema !== 'string' || b.schema.length > gameBackendSourceLimit) {
    throw new Error('Check the game backend. Use JavaScript or TypeScript and up to 100,000 characters per source file.');
  }
}

/** Small local leaderboard starter. Scores are player-supplied, for casual play. */
export function createGameBackend(language: GameBackend['language'] = 'js'): GameBackend {
  const types = language === 'ts' ? `interface GameRequest {
  method: string;
  path: string;
  body: string;
}

declare const sqlite: {
  open(file: string): {
    query(sql: string): { rows: unknown[] };
    execute(sql: string, params?: unknown[]): unknown;
    close(): void;
  };
};

` : '';
  return {
    language,
    schema: `CREATE TABLE IF NOT EXISTS scores (
  name TEXT PRIMARY KEY NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 1000000000)
);
`,
    code: `${types}// The ZIPP backend receives local fetch('/api/...') calls from the game.
function handleRequest(req${language === 'ts' ? ': GameRequest' : ''}) {
  if (req.path !== '/api/scores') return { status: 404, json: { error: 'Unknown route' } };
  if (req.method !== 'GET' && req.method !== 'POST') {
    return { status: 405, json: { error: 'Use GET or POST' } };
  }
  const db = sqlite.open('game.db');
  try {
    if (req.method === 'POST') {
      let input;
      try { input = JSON.parse(req.body); }
      catch { return { status: 400, json: { error: 'Expected JSON' } }; }
      const name = input && typeof input.name === 'string' ? input.name.trim() : '';
      if (!name || name.length > 32 || !Number.isInteger(input.score) ||
          input.score < 0 || input.score > 1000000000) {
        return { status: 422, json: { error: 'Use a player name and a whole score from 0 to 1000000000' } };
      }
      db.execute('INSERT INTO scores (name, score) VALUES (?, ?) ' +
        'ON CONFLICT(name) DO UPDATE SET score = MAX(score, excluded.score)', [name, input.score]);
      db.execute('DELETE FROM scores WHERE name NOT IN (SELECT name FROM scores ORDER BY score DESC, name LIMIT 100)');
    }
    const scores = db.query('SELECT name, score FROM scores ORDER BY score DESC, name LIMIT 10').rows;
    return { status: 200, json: { scores } };
  } finally {
    db.close();
  }
}
`,
  };
}

/** The same v2 container declarations are used by Play, the API tester and exported games. */
export function gameBackendFiles(backend?: GameBackend) {
  const files: Record<string, string> = {};
  if (backend === undefined) return { manifest: {}, files };
  validateGameBackend(backend);
  if (!backend.code.trim() || !backend.schema.trim()) {
    throw new Error('Add a backend handler and an XDB schema before running or exporting the game.');
  }
  const entry = 'backend/index.' + backend.language;
  const seedSql = 'backend/schema.sql';
  files[entry] = backend.code;
  files[seedSql] = backend.schema;
  const runtime = backend.language === 'ts' ? 'typescript' as const : 'javascript' as const;
  const manifest = {
    backend: { runtime, entry, mode: 'api' as const, routes: ['/api/'] },
    databases: [{ name: 'game', engine: 'sqlite' as const, file: 'game.db', seedSql, persist: true }],
  };
  return { manifest, files };
}
