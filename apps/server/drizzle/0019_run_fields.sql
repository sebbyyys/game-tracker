ALTER TABLE "playthroughs" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "playthroughs" ADD COLUMN "result" text;--> statement-breakpoint
ALTER TABLE "playthroughs" ADD COLUMN "ended_on" date;--> statement-breakpoint
ALTER TABLE "playthroughs" ADD COLUMN "review" text;--> statement-breakpoint
ALTER TABLE "playthroughs" ADD CONSTRAINT "playthroughs_result_chk" CHECK (result IS NULL OR result IN ('dropped','shelved'));