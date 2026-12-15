ALTER TABLE "completions" ADD COLUMN "started_on" date;--> statement-breakpoint
ALTER TABLE "playthroughs" ADD COLUMN "on_hold" boolean DEFAULT false NOT NULL;