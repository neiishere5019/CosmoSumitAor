CREATE TABLE pass_subscriptions (
  account_id INTEGER NOT NULL,
  artist TEXT NOT NULL,
  plan TEXT NOT NULL,
  tier INTEGER NOT NULL,
  members TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  last_accrued_month TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, artist)
);
--> statement-breakpoint
CREATE TABLE pass_entitlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  artist TEXT NOT NULL,
  member TEXT NOT NULL,
  sub_month TEXT NOT NULL,
  issue_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  slug TEXT,
  owned_id INTEGER,
  granted_at INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX pass_entitlements_unique
  ON pass_entitlements (account_id, artist, member, sub_month);
--> statement-breakpoint
CREATE TABLE pass_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  artist TEXT NOT NULL,
  member TEXT NOT NULL,
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
