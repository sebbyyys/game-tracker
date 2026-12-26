ALTER TABLE "users" ADD COLUMN "calendar_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "users_calendar_key_idx" ON "users" USING btree ("calendar_key");