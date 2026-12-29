const answer = (status, json) => ({ status, json });
/** What changes something is answered once the browser has it. */
const saved = (status, json) => ({ status, headers: { 'X-SoftN-Flush': 'sqlite' }, json });

globalThis.handleRequest = (req) => {
  const db = sqlite.open('appointments.db');
  try {
    if (req.path === '/api/appointments' && req.method === 'GET') return answer(200, { appointments: db.query('SELECT * FROM appointments ORDER BY at').rows });
    if (req.path === '/api/appointments' && req.method === 'POST') {
      const a = JSON.parse(req.body);
      if (!a.key || !a.customer || !a.at) return answer(422, { error: 'Choose a customer, a day and a time.' });
      db.execute('INSERT INTO appointments (key, customer_id, customer, at) VALUES (?, ?, ?, ?)', [a.key, a.customer_id, a.customer, a.at]);
      return saved(201, db.query('SELECT * FROM appointments WHERE key = ?', [a.key]).rows[0]);
    }
    const told = /^\/api\/told\/(\d+)$/.exec(req.path);
    if (told && req.method === 'POST') {
      db.execute('UPDATE appointments SET told = 1 WHERE id = ?', [Number(told[1])]);
      return saved(200, {});
    }
    return answer(404, { error: 'Unknown route.' });
  } finally {
    db.close();
  }
};
