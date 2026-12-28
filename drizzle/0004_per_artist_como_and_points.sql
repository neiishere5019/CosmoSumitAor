ALTER TABLE account ADD COLUMN points INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE owned ADD COLUMN como_granted INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE owned ADD COLUMN como_months_granted INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE owned ADD COLUMN grid_locked INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE como_ledger ADD COLUMN artist TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE como_balances (
  artist TEXT PRIMARY KEY,
  balance INTEGER NOT NULL
);
