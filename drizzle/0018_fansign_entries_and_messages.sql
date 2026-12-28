CREATE TABLE fansign_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  artist TEXT NOT NULL,
  platform TEXT NOT NULL,
  member TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  won INTEGER NOT NULL,
  special_slug TEXT,
  call_status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE fansign_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
