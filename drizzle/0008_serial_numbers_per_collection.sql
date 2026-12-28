ALTER TABLE owned ADD COLUMN serial_no INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE transfers ADD COLUMN serial_no INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE TABLE serial_counters (
  slug TEXT PRIMARY KEY,
  minted INTEGER NOT NULL
);
--> statement-breakpoint
UPDATE owned SET serial_no = (
  SELECT COUNT(*) FROM owned AS o2
  WHERE o2.slug = owned.slug AND o2.id <= owned.id
);
--> statement-breakpoint
UPDATE owned SET serial = printf('#%05d', serial_no) || CASE WHEN z_type = 1 THEN 'Z' ELSE '' END;
--> statement-breakpoint
INSERT INTO serial_counters (slug, minted)
SELECT slug, COUNT(*) FROM owned GROUP BY slug
ON CONFLICT(slug) DO UPDATE SET minted = excluded.minted;
--> statement-breakpoint
INSERT INTO serial_counters (slug, minted)
SELECT slug_in, COUNT(*) FROM spin_history GROUP BY slug_in
ON CONFLICT(slug) DO UPDATE SET minted = minted + excluded.minted;
--> statement-breakpoint
INSERT INTO serial_counters (slug, minted)
SELECT slug, COUNT(*) FROM transfers WHERE direction = 'out' GROUP BY slug
ON CONFLICT(slug) DO UPDATE SET minted = minted + excluded.minted;
