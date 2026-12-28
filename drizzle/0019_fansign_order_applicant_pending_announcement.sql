ALTER TABLE fansign_entries ADD COLUMN applicant_name TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE fansign_entries ADD COLUMN contact TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE fansign_entries ADD COLUMN call_account TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE fansign_entries ADD COLUMN order_no TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE fansign_entries ADD COLUMN payment_method TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE fansign_entries ADD COLUMN unit_price_krw INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE fansign_entries ADD COLUMN total_price_krw INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE fansign_entries ADD COLUMN status TEXT NOT NULL DEFAULT 'announced';
--> statement-breakpoint
ALTER TABLE fansign_entries ADD COLUMN revealed_at INTEGER;
