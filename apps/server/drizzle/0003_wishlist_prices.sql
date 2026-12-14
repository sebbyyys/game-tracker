CREATE TABLE "game_prices" (
	"game_id" integer PRIMARY KEY NOT NULL,
	"currency" text DEFAULT 'GBP' NOT NULL,
	"current_minor" integer,
	"regular_minor" integer,
	"lowest_minor" integer,
	"cut_pct" integer,
	"store" text,
	"url" text,
	"source" text,
	"checked_at" timestamp with time zone,
	"override_minor" integer,
	"override_note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "igdb_id" integer;--> statement-breakpoint
ALTER TABLE "game_prices" ADD CONSTRAINT "game_prices_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "games_igdb_id_idx" ON "games" USING btree ("igdb_id");