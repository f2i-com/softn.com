CREATE TABLE IF NOT EXISTS voyage (
  slot TEXT PRIMARY KEY NOT NULL CHECK (slot = 'local'),
  schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  payload TEXT NOT NULL,
  previous TEXT
);
