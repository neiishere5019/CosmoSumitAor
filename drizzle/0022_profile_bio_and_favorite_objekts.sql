ALTER TABLE account ADD COLUMN bio TEXT;
--> statement-breakpoint
CREATE TABLE profile_favorites (
  account_id INTEGER NOT NULL,
  artist TEXT NOT NULL,
  slug TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (account_id, artist, slug)
);
