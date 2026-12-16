// Runs in the app's local ZIPP worker. Only these four named operations can write.
declare const sqlite: {
  open(name: string): {
    execute(statement: string, params?: unknown[]): void;
    query(statement: string, params?: unknown[]): {rows: {id:number; title:string; done:number}[]};
    close(): void;
  };
};

function fail(status: number, error: string) {
  return {status, headers:{'Cache-Control':'no-store'}, json:{error}};
}

function ordersApi(req: {path:string; method:string; body:string}) {
  if (req.path !== '/api/orders') return fail(404, 'Unknown route.');
  if (req.method !== 'GET' && req.method !== 'POST') return fail(405, 'Use GET or POST.');
  const db = sqlite.open('app.db');
  try {
    if (req.method === 'POST') {
      if (typeof req.body !== 'string' || req.body.length > 1024) return fail(400, 'Expected a small JSON object.');
      let data;
      try { data = JSON.parse(req.body); }
      catch { return fail(400, 'Expected JSON.'); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return fail(400, 'Expected an order.');
      const {command, id} = data;
      const title = typeof data.title === 'string' ? data.title.trim() : '';
      if (!['add', 'rename', 'toggle', 'remove'].includes(command)) return fail(400, 'Unknown operation.');
      const needsTitle = command === 'add' || command === 'rename';
      const fields = ['command', ...(command !== 'add' ? ['id'] : []), ...(needsTitle ? ['title'] : [])];
      if (Object.keys(data).some(key => !fields.includes(key))) return fail(400, 'Unexpected order fields.');
      if (needsTitle && (!title || [...title].length > 80 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(title)))
        return fail(422, 'Supply a visible title up to 80 characters.');
      if (command !== 'add' && (!Number.isSafeInteger(id) || id < 1 || !db.query('SELECT id FROM orders WHERE id = ?', [id]).rows.length))
        return fail(404, 'Work order not found.');
      if (command === 'add') {
        if (db.query('SELECT id FROM orders LIMIT 1 OFFSET 79').rows.length) return fail(409, 'Remove an order first.');
        db.execute('INSERT INTO orders (title) VALUES (?)', [title]);
      }
      if (command === 'rename') db.execute('UPDATE orders SET title = ? WHERE id = ?', [title, id]);
      if (command === 'toggle') db.execute('UPDATE orders SET done = 1 - done WHERE id = ?', [id]);
      if (command === 'remove') db.execute('DELETE FROM orders WHERE id = ?', [id]);
    }
    const orders = db.query('SELECT id, title, done FROM orders ORDER BY id').rows;
    return {status:200, headers:{'Cache-Control':'no-store', 'X-SoftN-Flush':'sqlite'}, json:{orders}};
  } catch {
    return fail(500, 'Unable to reach the local order book.');
  } finally {
    db.close();
  }
}

Object.assign(globalThis, {handleRequest:ordersApi});
