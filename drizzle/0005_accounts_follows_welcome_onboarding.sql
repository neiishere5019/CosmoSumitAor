ALTER TABLE account ADD COLUMN username TEXT;
--> statement-breakpoint
ALTER TABLE account ADD COLUMN password_hash TEXT;
--> statement-breakpoint
ALTER TABLE account ADD COLUMN salt TEXT;
--> statement-breakpoint
ALTER TABLE account ADD COLUMN is_guest INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE account ADD COLUMN last_artist TEXT;
--> statement-breakpoint
ALTER TABLE account ADD COLUMN como_migrated INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE UNIQUE INDEX account_username_idx ON account (username) WHERE username IS NOT NULL;
--> statement-breakpoint
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE follows (
  account_id INTEGER NOT NULL,
  artist TEXT NOT NULL,
  member TEXT NOT NULL,
  welcome_slug TEXT NOT NULL,
  followed_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, artist)
);
--> statement-breakpoint
ALTER TABLE owned ADD COLUMN account_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE transfers ADD COLUMN account_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE spin_history ADD COLUMN account_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE gravity_votes ADD COLUMN account_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE como_ledger ADD COLUMN account_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE TABLE grid_claims_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL DEFAULT 1,
  artist TEXT NOT NULL,
  member TEXT NOT NULL,
  season TEXT NOT NULL,
  como INTEGER NOT NULL,
  claimed_at INTEGER NOT NULL,
  UNIQUE (account_id, artist, member, season)
);
--> statement-breakpoint
INSERT INTO grid_claims_new (id, account_id, artist, member, season, como, claimed_at)
  SELECT id, 1, artist, member, season, como, claimed_at FROM grid_claims;
--> statement-breakpoint
DROP TABLE grid_claims;
--> statement-breakpoint
ALTER TABLE grid_claims_new RENAME TO grid_claims;
--> statement-breakpoint
CREATE TABLE como_balances_new (
  account_id INTEGER NOT NULL DEFAULT 1,
  artist TEXT NOT NULL,
  balance INTEGER NOT NULL,
  PRIMARY KEY (account_id, artist)
);
--> statement-breakpoint
INSERT INTO como_balances_new (account_id, artist, balance)
  SELECT 1, artist, balance FROM como_balances;
--> statement-breakpoint
DROP TABLE como_balances;
--> statement-breakpoint
ALTER TABLE como_balances_new RENAME TO como_balances;
