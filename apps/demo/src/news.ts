import { and, eq, isNull } from "drizzle-orm";
import { addDays } from "@gt/core";
import type { Db } from "../../server/src/db/client.ts";
import { games } from "../../server/src/db/schema.ts";

/**
 * The demo can't reach Steam, so two of its games get made-up posts that say they are made up. Every other game has none.
 * The links go to the game's real news page on Steam.
 */
const POSTS: Record<string, { daysAgo: number; title: string; excerpt: string }[]> = {
  "Hollow Knight: Silksong": [
    { daysAgo: 3, title: "Demo post: a patch with small fixes", excerpt: "Made up for this demo. In your own tracker, the newest announcements from the game's Steam page show here." },
    { daysAgo: 16, title: "Demo post: the soundtrack is out", excerpt: "Made up for this demo. A title, its date and the first two lines of each post, with a link to read the rest." },
    { daysAgo: 41, title: "Demo post: a note from the team", excerpt: "Made up for this demo. Up to three posts are listed." },
  ],
  Hades: [{ daysAgo: 9, title: "Demo post: weekend sale", excerpt: "Made up for this demo. In your own tracker, the newest announcements from the game's Steam page show here." }],
};

export async function demoNews(db: Db, gameId: number, today: string) {
  const [game] = await db
    .select({ title: games.title, appId: games.steamAppId })
    .from(games)
    .where(and(eq(games.id, gameId), isNull(games.deletedAt)));
  if (!game?.appId) return [];
  return (POSTS[game.title] ?? []).map((p, i) => ({ id: `demo-${i}`, title: p.title, url: `https://store.steampowered.com/news/app/${game.appId}`, date: addDays(today, -p.daysAgo), excerpt: p.excerpt }));
}
