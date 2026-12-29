// The benchmark's TypeScript backend: the same requests and the same rows as backend.php.
declare const sqlite: {
  open(name: string): {
    execute(statement: string, params?: unknown[]): void;
    query(statement: string, params?: unknown[]): { rows: Record<string, unknown>[] };
    close(): void;
  };
};
interface Seed { table: 'customers' | 'invoices' | 'papers'; from: number; to: number; customers: number }

const CITIES = ['Hobart', 'Perth', 'Cairns', 'Darwin', 'Geelong'];

function ledger(req: { path: string; query?: unknown; url?: string; body: string }) {
  const [path, search = ''] = req.path.split('?');
  const db = sqlite.open('ledger.db');
  try {
    if (path === '/api/seed') {
      const { table, from, to, customers } = JSON.parse(req.body) as Seed;
      db.execute('BEGIN');
      for (let i = from; i < to; i++) {
        if (table === 'customers') db.execute('INSERT INTO customers (id, name, city) VALUES (?, ?, ?)', [i, `Customer ${i}`, CITIES[i % 5]]);
        else if (table === 'invoices') db.execute('INSERT INTO invoices (id, customer_id, cents, note) VALUES (?, ?, ?, ?)', [i, (i * 7919) % customers + 1, (i * 104729) % 99900 + 100, `Work done, job ${i}`]);
        else db.execute('INSERT INTO papers (id, body) VALUES (?, ?)', [i, `Paper ${i} `.repeat(6000)]);
      }
      db.execute('COMMIT');
      return { status: 200, json: { ok: true } };
    }
    if (path === '/api/summary')
      return { status: 200, json: db.query('SELECT (SELECT count(*) FROM customers) AS customers, (SELECT count(*) FROM invoices) AS invoices, (SELECT sum(cents) FROM invoices) AS cents, (SELECT sum(paid) FROM invoices) AS paid, (SELECT count(*) FROM papers) AS papers').rows[0] };
    if (path === '/api/invoice') {
      const id = Number(/(?:^|&)id=(\d+)/.exec(search || String(req.query ?? ''))?.[1]);
      return { status: 200, json: db.query('SELECT i.id, i.cents, i.paid, c.name FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?', [id]).rows[0] ?? { id: 0 } };
    }
    if (path === '/api/list')
      return { status: 200, json: { rows: db.query('SELECT i.id, i.cents, c.name FROM invoices i JOIN customers c ON c.id = i.customer_id ORDER BY i.id LIMIT 50').rows } };
    if (path === '/api/pay') {
      db.execute('BEGIN');
      for (const id of (JSON.parse(req.body) as { ids: number[] }).ids) db.execute('UPDATE invoices SET paid = paid + 1 WHERE id = ?', [id]);
      db.execute('COMMIT');
      return { status: 200, headers: { 'X-SoftN-Flush': 'sqlite' }, json: { ok: true } };
    }
    return { status: 404, json: { error: path } };
  } finally {
    db.close();
  }
}

Object.assign(globalThis, { handleRequest: ledger });
