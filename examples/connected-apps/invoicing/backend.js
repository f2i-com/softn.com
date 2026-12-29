const answer = (status, json) => ({ status, json });
/** What changes something is answered once the browser has it. */
const saved = (status, json) => ({ status, headers: { 'X-SoftN-Flush': 'sqlite' }, json });

globalThis.handleRequest = (req) => {
  const db = sqlite.open('invoicing.db');
  try {
    if (req.path === '/api/invoices' && req.method === 'GET') return answer(200, { invoices: db.query('SELECT * FROM invoices ORDER BY id DESC').rows });
    if (req.path === '/api/invoices' && req.method === 'POST') {
      const i = JSON.parse(req.body);
      if (!i.key || !i.customer || !i.item || !(i.quantity > 0)) return answer(422, { error: 'Choose a customer, an item and how many.' });
      db.execute('INSERT INTO invoices (key, customer_id, customer, item_id, item, quantity, total) VALUES (?, ?, ?, ?, ?, ?, ?)', [i.key, i.customer_id, i.customer, i.item_id, i.item, i.quantity, i.total]);
      return saved(201, db.query('SELECT * FROM invoices WHERE key = ?', [i.key]).rows[0]);
    }
    const told = /^\/api\/told\/(\d+)$/.exec(req.path);
    if (told && req.method === 'POST') {
      db.execute('UPDATE invoices SET told = 1 WHERE id = ?', [Number(told[1])]);
      return saved(200, {});
    }
    return answer(404, { error: 'Unknown route.' });
  } finally {
    db.close();
  }
};
