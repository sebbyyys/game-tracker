ALTER TABLE "completions" ADD COLUMN "story_on" date;--> statement-breakpoint
ALTER TABLE "completions" ADD COLUMN "story_min" integer;--> statement-breakpoint
ALTER TABLE "playthroughs" ADD COLUMN "story_on" date;--> statement-breakpoint
ALTER TABLE "playthroughs" ADD COLUMN "story_min" integer;--> statement-breakpoint
ALTER TABLE "completions" ADD CONSTRAINT "completions_story_chk" CHECK (story_min IS NULL OR story_min >= 0);--> statement-breakpoint
ALTER TABLE "playthroughs" ADD CONSTRAINT "playthroughs_story_chk" CHECK (story_min IS NULL OR story_min >= 0);