ALTER TABLE "games" ADD COLUMN "custom_cover" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "custom_banner" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "cover_focus" jsonb;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "banner_focus" jsonb;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "art_fetched" text[];