CREATE TABLE grid_claims_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL DEFAULT 1,
  artist TEXT NOT NULL,
  member TEXT NOT NULL,
  season TEXT NOT NULL,
  como INTEGER NOT NULL,
  claimed_at INTEGER NOT NULL,
  edition TEXT NOT NULL DEFAULT '1st'
);
--> statement-breakpoint
INSERT INTO grid_claims_new (id, account_id, artist, member, season, como, claimed_at, edition)
  SELECT id, account_id, artist, member, season, como, claimed_at, edition FROM grid_claims;
--> statement-breakpoint
DROP TABLE grid_claims;
--> statement-breakpoint
ALTER TABLE grid_claims_new RENAME TO grid_claims;
