const answer = (status, json) => ({ status, json });
/** What changes something is answered once the browser has it. */
const saved = (status, json) => ({ status, headers: { 'X-SoftN-Flush': 'sqlite' }, json });

globalThis.handleRequest = (req) => {
  const db = sqlite.open('customers.db');
  try {
    if (req.path === '/api/customers' && req.method === 'GET') {
      // All of it, for its own page. What other apps get of this is the fields in manifest.json that the person allowed.
      const after = Number(/(?:^|&)after=(\d+)/.exec(req.query || '')?.[1] || 0);
      const rows = db.query('SELECT id, name, email, phone, note FROM customers WHERE id > ? ORDER BY id LIMIT 101', [after]).rows;
      return answer(200, { customers: rows.slice(0, 100), next: rows.length > 100 ? rows[99].id : null });
    }
    if (req.path === '/api/customers' && req.method === 'POST') {
      const { name, email, phone, note } = JSON.parse(req.body);
      if (!name || !email) return answer(422, { error: 'Give a name and an email.' });
      db.execute('INSERT INTO customers (name, email, phone, note) VALUES (?, ?, ?, ?)', [name, email, phone || null, note || null]);
      return saved(201, {});
    }
    if (req.path === '/api/activity' && req.method === 'GET') {
      return answer(200, { activity: db.query('SELECT a.customer_id, a.what, a.app, c.name FROM activity a LEFT JOIN customers c ON c.id = a.customer_id ORDER BY a.rowid DESC LIMIT 50').rows });
    }
    if (req.path === '/api/activity' && req.method === 'POST') {
      // From another app. It can come twice, with the same id: the id is the key, so it is kept once.
      const { customer_id, what } = JSON.parse(req.body);
      if (!db.query('SELECT id FROM customers WHERE id = ?', [customer_id]).rows.length) return answer(422, { error: 'There is no such customer.' });
      db.execute('INSERT OR IGNORE INTO activity (delivery, app, customer_id, what) VALUES (?, ?, ?, ?)',
        [req.headers['x-softn-delivery'], decodeURIComponent(req.headers['x-softn-from'] || ''), customer_id, what]);
      return saved(200, {});
    }
    return answer(404, { error: 'Unknown route.' });
  } finally {
    db.close();
  }
};
