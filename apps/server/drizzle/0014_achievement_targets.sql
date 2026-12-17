ALTER TABLE "achievements" ADD COLUMN "target" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "achievements" ADD COLUMN "targeted_at" timestamp with time zone;