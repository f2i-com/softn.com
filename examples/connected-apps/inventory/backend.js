const answer = (status, json) => ({ status, json });
/** What changes something is answered once the browser has it. */
const saved = (status, json) => ({ status, headers: { 'X-SoftN-Flush': 'sqlite' }, json });

globalThis.handleRequest = (req) => {
  const db = sqlite.open('inventory.db');
  try {
    if (req.path === '/api/items' && req.method === 'GET') {
      const after = Number(/(?:^|&)after=(\d+)/.exec(req.query || '')?.[1] || 0);
      const rows = db.query(`SELECT id, name, price, bought - (SELECT COALESCE(SUM(quantity), 0) FROM sold WHERE item_id = items.id) AS in_stock
        FROM items WHERE id > ? ORDER BY id LIMIT 101`, [after]).rows;
      return answer(200, { items: rows.slice(0, 100), next: rows.length > 100 ? rows[99].id : null });
    }
    if (req.path === '/api/items' && req.method === 'POST') {
      const { name, price, in_stock } = JSON.parse(req.body);
      if (!name || !(price >= 0) || !Number.isInteger(in_stock) || in_stock < 0) return answer(422, { error: 'Give a name, a price and how many there are.' });
      db.execute('INSERT INTO items (name, price, bought) VALUES (?, ?, ?)', [name, price, in_stock]);
      return saved(201, {});
    }
    if (req.path === '/api/sold' && req.method === 'POST') {
      const { item_id, quantity } = JSON.parse(req.body);
      if (!db.query('SELECT id FROM items WHERE id = ?', [item_id]).rows.length || !(quantity > 0)) return answer(422, { error: 'There is no such item.' });
      // The id of the delivery is the key: sent twice, it is sold once.
      db.execute('INSERT OR IGNORE INTO sold (delivery, item_id, quantity) VALUES (?, ?, ?)', [req.headers['x-softn-delivery'], item_id, quantity]);
      return saved(200, {});
    }
    return answer(404, { error: 'Unknown route.' });
  } finally {
    db.close();
  }
};
