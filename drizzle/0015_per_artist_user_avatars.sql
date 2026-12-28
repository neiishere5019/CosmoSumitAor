CREATE TABLE artist_avatars (
  account_id INTEGER NOT NULL,
  artist TEXT NOT NULL,
  avatar_color TEXT NOT NULL,
  avatar_blob_key TEXT,
  avatar_slug TEXT,
  avatar_crop TEXT,
  PRIMARY KEY (account_id, artist)
);
--> statement-breakpoint
INSERT INTO artist_avatars (account_id, artist, avatar_color, avatar_blob_key, avatar_slug, avatar_crop)
SELECT id, 'triples', avatar_color, avatar_blob_key, avatar_slug, avatar_crop FROM account;
--> statement-breakpoint
INSERT INTO artist_avatars (account_id, artist, avatar_color, avatar_blob_key, avatar_slug, avatar_crop)
SELECT id, 'artms', avatar_color, avatar_blob_key, avatar_slug, avatar_crop FROM account;
--> statement-breakpoint
INSERT INTO artist_avatars (account_id, artist, avatar_color, avatar_blob_key, avatar_slug, avatar_crop)
SELECT id, 'idntt', avatar_color, avatar_blob_key, avatar_slug, avatar_crop FROM account;
