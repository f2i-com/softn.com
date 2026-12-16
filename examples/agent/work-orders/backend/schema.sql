CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO orders (id, title, done) VALUES
  (1, 'Inspect the delivery van', 0),
  (2, 'Restock the tool cabinet', 1);
