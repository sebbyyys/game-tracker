CREATE TABLE "steam_wishlist_items" (
	"app_id" integer PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"type" text DEFAULT 'Game' NOT NULL,
	"added_on" date,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "steam_wishlist_items_state_chk" CHECK (state IN ('pending', 'ignored', 'added')),
	CONSTRAINT "steam_wishlist_items_type_chk" CHECK (type IN ('Game', 'DLC'))
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "source" text;--> statement-breakpoint
CREATE INDEX "steam_wishlist_items_state_idx" ON "steam_wishlist_items" USING btree ("state");