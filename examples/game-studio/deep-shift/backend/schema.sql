CREATE TABLE IF NOT EXISTS shift_slot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL CHECK (version > 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  payload TEXT NOT NULL,
  checksum INTEGER NOT NULL,
  previous TEXT,
  previous_checksum INTEGER
);
