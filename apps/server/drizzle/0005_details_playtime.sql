ALTER TABLE "games" ADD COLUMN "release_date" date;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "details_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "steam_playtime_min" integer;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "steam_last_played_on" date;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "steam_playtime_synced_at" timestamp with time zone;