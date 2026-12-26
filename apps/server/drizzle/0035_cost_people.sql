ALTER TABLE "completions" ADD COLUMN "played_with" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "paid_minor" integer;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "paid_currency" text;--> statement-breakpoint
ALTER TABLE "playthroughs" ADD COLUMN "played_with" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_paid_chk" CHECK (paid_minor IS NULL OR paid_minor >= 0);--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_paid_pair_chk" CHECK ((paid_minor IS NULL) = (paid_currency IS NULL));