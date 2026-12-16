ALTER TABLE "games" ADD COLUMN "ongoing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "ongoing_hint" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "ongoing_reviewed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "early_access" boolean;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "release_note" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "steam_extras_checked_at" timestamp with time zone;