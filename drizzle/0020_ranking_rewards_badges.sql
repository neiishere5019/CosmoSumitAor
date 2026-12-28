CREATE TABLE ranking_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  artist TEXT NOT NULL,
  season TEXT NOT NULL,
  category TEXT NOT NULL,
  member TEXT,
  rank INTEGER NOT NULL,
  value INTEGER NOT NULL,
  reward_season TEXT NOT NULL,
  reward_slug TEXT NOT NULL,
  owned_id INTEGER,
  granted_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX ranking_rewards_unique
  ON ranking_rewards (account_id, artist, season, category);
