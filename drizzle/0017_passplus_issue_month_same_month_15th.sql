UPDATE pass_entitlements
SET sub_month = strftime('%Y-%m', issue_at / 1000, 'unixepoch', '+8 hours')
WHERE sub_month <> strftime('%Y-%m', issue_at / 1000, 'unixepoch', '+8 hours');
--> statement-breakpoint
UPDATE pass_subscriptions
SET last_accrued_month = strftime('%Y-%m', date(last_accrued_month || '-01', '+1 month'))
WHERE last_accrued_month IS NOT NULL;
