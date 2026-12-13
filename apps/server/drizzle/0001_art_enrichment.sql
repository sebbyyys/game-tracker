ALTER TABLE "games" ADD COLUMN "art_status" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "art_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "art_kinds" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "not_on_steam" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "enriched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "enrich_error" text;--> statement-breakpoint
ALTER TABLE "lookup_items" ADD COLUMN "hltb_url" text;--> statement-breakpoint
CREATE INDEX "games_art_status_idx" ON "games" USING btree ("art_status");--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_art_status_chk" CHECK (art_status IS NULL OR art_status IN ('pending', 'found', 'not_found', 'skipped', 'error'));