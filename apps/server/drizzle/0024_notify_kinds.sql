ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_chk";--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_chk" CHECK (kind IN ('price_drop', 'release', 'test', 'backup', 'stale', 'digest'));
