ALTER TABLE "games" ADD COLUMN "developers" text[];--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "series" text[];--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "critic_score" integer;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "critic_source" text;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_critic_score_chk" CHECK (critic_score IS NULL OR critic_score BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_critic_source_chk" CHECK (critic_source IS NULL OR critic_source IN ('metacritic', 'igdb'));