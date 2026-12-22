/**
 * "Are a new game's lookups still on their way?" The web polls a game while this is true, so art, details and Linux
 * ratings show without a reload. Only for a couple of minutes after the game was added, and only for lookups that are on.
 */
import { eq } from "drizzle-orm";
import type { Game } from "@gt/core";
import type { Db } from "../db/client.ts";
import { games } from "../db/schema.ts";
import { getSettings } from "../services/settings.ts";
import { compatFor } from "./compat.ts";
import { detailsFor } from "./details.ts";
import type { Enricher } from "./enricher.ts";

export const LOOKING_MS = 2 * 60_000;

export async function lookingUp(db: Db, game: Game, enricher: Enricher | undefined): Promise<boolean> {
  const art = !!enricher && !enricher.paused && (game.artStatus == null || game.artStatus === "pending");
  const linux = !!compatFor(db)?.enabled && game.steamAppId != null && game.compatCheckedAt == null;
  const details = !!detailsFor(db)?.enabled && game.detailsCheckedAt == null && (await getSettings(db)).details.autoFill;
  if (!art && !linux && !details) return false;
  const [row] = await db.select({ createdAt: games.createdAt }).from(games).where(eq(games.id, game.id));
  return !!row && Date.now() - row.createdAt.getTime() < LOOKING_MS;
}
