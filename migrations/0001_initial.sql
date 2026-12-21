-- Pixus Automation v3.1.0 Initial Schema
CREATE TABLE IF NOT EXISTS pixus_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO pixus_meta (key, value)
VALUES ('schema_version', '3.1.0');
