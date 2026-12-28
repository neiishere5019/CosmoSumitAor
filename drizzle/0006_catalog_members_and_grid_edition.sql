ALTER TABLE catalog ADD COLUMN members TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE grid_claims ADD COLUMN edition TEXT NOT NULL DEFAULT '1st';
