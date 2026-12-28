DELETE FROM owned WHERE source = '起始卡包' OR source LIKE '收件箱%';
--> statement-breakpoint
DELETE FROM transfers WHERE direction = 'in';
