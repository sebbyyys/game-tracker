ALTER TABLE "games" ADD COLUMN "steam_last_played_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "play_sessions" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
-- Sessions the Steam sync wrote are the ones noted "From Steam".
UPDATE "play_sessions" SET "source" = 'steam' WHERE "note" = 'From Steam';--> statement-breakpoint
-- One Steam row per playthrough per day: add the minutes of same-day rows into the lowest id, then drop the others.
-- Playthrough totals are not touched (they already include every one of these minutes), so nothing changes in total.
UPDATE "play_sessions" AS p SET "minutes" = s."total"
  FROM (SELECT min("id") AS "keep_id", sum("minutes")::integer AS "total" FROM "play_sessions" WHERE "source" = 'steam' GROUP BY "playthrough_id", "played_on" HAVING count(*) > 1) AS s
  WHERE p."id" = s."keep_id";--> statement-breakpoint
DELETE FROM "play_sessions" AS p USING (SELECT "playthrough_id", "played_on", min("id") AS "keep_id" FROM "play_sessions" WHERE "source" = 'steam' GROUP BY "playthrough_id", "played_on") AS s
  WHERE p."source" = 'steam' AND p."playthrough_id" = s."playthrough_id" AND p."played_on" = s."played_on" AND p."id" <> s."keep_id";--> statement-breakpoint
CREATE UNIQUE INDEX "play_sessions_steam_day_idx" ON "play_sessions" USING btree ("playthrough_id","played_on") WHERE source = 'steam';--> statement-breakpoint
ALTER TABLE "play_sessions" ADD CONSTRAINT "play_sessions_source_chk" CHECK (source IN ('manual', 'steam'));
