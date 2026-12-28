DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE account (
  id INTEGER PRIMARY KEY,
  nickname TEXT NOT NULL,
  avatar_color TEXT NOT NULL,
  avatar_blob_key TEXT,
  como INTEGER NOT NULL,
  spin_tickets INTEGER NOT NULL,
  last_gift_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE catalog (
  slug TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL,
  season TEXT NOT NULL,
  member TEXT NOT NULL,
  artist TEXT NOT NULL,
  collection_no TEXT NOT NULL,
  class TEXT NOT NULL,
  thumb_url TEXT NOT NULL,
  front_url TEXT NOT NULL,
  back_url TEXT NOT NULL,
  bg_color TEXT NOT NULL,
  text_color TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX catalog_artist_class ON catalog (artist, class);
--> statement-breakpoint
CREATE INDEX catalog_member_season ON catalog (artist, member, season);
--> statement-breakpoint
CREATE TABLE owned (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  serial TEXT NOT NULL,
  claimed INTEGER NOT NULL,
  source TEXT NOT NULL,
  obtained_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX owned_slug ON owned (slug);
--> statement-breakpoint
CREATE TABLE image_cache (
  slug TEXT PRIMARY KEY,
  thumb_key TEXT,
  front_key TEXT,
  back_key TEXT
);
--> statement-breakpoint
CREATE TABLE transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  direction TEXT NOT NULL,
  nickname TEXT NOT NULL,
  slug TEXT NOT NULL,
  collection_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE spin_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug_in TEXT NOT NULL,
  collection_id_in TEXT NOT NULL,
  class_in TEXT NOT NULL,
  success INTEGER NOT NULL,
  slug_out TEXT,
  collection_id_out TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE grid_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist TEXT NOT NULL,
  member TEXT NOT NULL,
  season TEXT NOT NULL,
  como INTEGER NOT NULL,
  claimed_at INTEGER NOT NULL,
  UNIQUE (artist, member, season)
);
--> statement-breakpoint
CREATE TABLE gravity_polls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  options TEXT NOT NULL,
  ends_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE gravity_votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id INTEGER NOT NULL,
  option_idx INTEGER NOT NULL,
  como INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE como_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
