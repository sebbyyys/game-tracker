ALTER TABLE "games" ADD COLUMN "protondb_tier" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "deck_status" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "compat_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_deck_status_chk" CHECK (deck_status IS NULL OR deck_status IN ('verified', 'playable', 'unsupported', 'unknown'));