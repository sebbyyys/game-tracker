/**
 * Game lookups in the demo. Nothing leaves the browser: the search, a pasted Steam link and the details that fill in a newly
 * added game all come from a short bundled list (seed/catalogue.json plus the seeded games). The matching and the writing are
 * the server's own; only the source is swapped.
 */
import { and, eq, gt, isNull, max } from "drizzle-orm";
import type { Hono } from "hono";
import catalogue from "../seed/catalogue.json";
import type { Db } from "../../server/src/db/client.ts";
import { toGame } from "../../server/src/db/mappers.ts";
import { games } from "../../server/src/db/schema.ts";
import { DetailsFiller, primaryGenre, type Found } from "../../server/src/enrich/details.ts";
import { LinkError, parseLink, type ParsedLink } from "../../server/src/enrich/links.ts";
import { normalizeTitle } from "../../server/src/enrich/match.ts";
import { apiError } from "../../server/src/http/errors.ts";
import type { Candidate } from "../../server/src/routes/gameinfo.ts";
import { findInTracker } from "../../server/src/wishlist/service.ts";
import { COVER_ENTRIES } from "./covers-manifest.ts";
import { NOT_IN_DEMO } from "./protocol.ts";

/** One game the demo can look up. A fact that isn't known is left out. */
export interface Known {
  title: string;
  appId: number;
  summary?: string;
  releaseYear?: number;
  releaseDate?: string;
  releaseNote?: string;
  /** The main one, as shown on a game. */
  genre?: string;
  genres?: string[];
  developers?: string[];
  series?: string[];
  criticScore?: number;
  isDlc?: boolean;
  earlyAccess?: boolean;
  ongoingHint?: string;
  deckStatus?: string;
  protondbTier?: string;
  hltbMainMin?: number;
  hltbExtraMin?: number;
  hltbCompletionistMin?: number;
}

interface SeedGame {
  title: string;
  releaseYear?: number | null;
  genre?: string | null;
  hltbMainMin?: number | null;
  hltbExtraMin?: number | null;
  hltbCompletionistMin?: number | null;
}

/** The parts of demo-seed.json the list is built from. */
export interface SeedFile {
  backlog?: SeedGame[];
  nowPlaying?: SeedGame[];
  completed?: SeedGame[];
  demoExtras?: Record<string, Pick<Known, "releaseDate" | "genres" | "developers" | "series" | "criticScore" | "deckStatus" | "protondbTier">>;
}

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null)) as T;

/** The list: the catalogue, then the seeded games. `seed` is the file as it reads on the day the demo was seeded. */
export function knownGames(seed: SeedFile): Known[] {
  const listed = (catalogue.games as unknown as Known[]).map((g) => clean({ ...g, genre: primaryGenre(g.genres ?? []) }) as Known);
  const storeDates = catalogue.seedDates as Record<string, string | null>;
  const own = new Map<string, Known>();
  for (const g of [...(seed.nowPlaying ?? []), ...(seed.backlog ?? []), ...(seed.completed ?? [])]) {
    const appId = COVER_ENTRIES.find((e) => e.title === g.title)?.appId;
    if (!appId) continue;
    const x = seed.demoExtras?.[g.title] ?? {};
    const date = x.releaseDate ?? storeDates[g.title];
    const entry = clean({
      title: g.title,
      appId,
      releaseYear: g.releaseYear ?? (date ? Number(date.slice(0, 4)) : undefined),
      releaseDate: date ?? undefined,
      genre: g.genre ?? undefined,
      genres: x.genres ?? (g.genre ? [g.genre] : undefined),
      developers: x.developers,
      series: x.series,
      criticScore: x.criticScore,
      deckStatus: x.deckStatus,
      protondbTier: x.protondbTier,
      hltbMainMin: g.hltbMainMin ?? undefined,
      hltbExtraMin: g.hltbExtraMin ?? undefined,
      hltbCompletionistMin: g.hltbCompletionistMin ?? undefined,
    });
    own.set(g.title, { ...entry, ...own.get(g.title) }); // a title twice in the seed: the first entry, completed from the next
  }
  return [...listed, ...own.values()];
}

// --- matching -------------------------------------------------------------------------------------------------

/** The words as typed: accents, case, apostrophes and punctuation aside. */
const plainWords = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").split(/[^a-z0-9]+/).filter(Boolean);

/** How well a title answers what was typed (lower is better), or null. Every typed word has to start a word of the title. */
function rank(query: string, title: string): number | null {
  // Also compared as the server cleans titles up ("II" = "2", a leading "the" dropped, "GTA" spelled out).
  const names = [plainWords(title), normalizeTitle(title).split(" ")];
  let best: number | null = null;
  for (const words of [plainWords(query), normalizeTitle(query).split(" ").filter(Boolean)]) {
    if (words.length === 0) continue;
    const joined = words.join("");
    for (const name of names) {
      // Spaces don't count from the start of a word on: "spiderman" finds "Spider-Man".
      const at = name.findIndex((_, i) => name.slice(i).join("").startsWith(joined));
      const r = name.join("") === joined ? 0 : at === 0 ? 1 : at > 0 ? 2 : words.every((w) => name.some((n) => n.startsWith(w))) ? 3 : null;
      if (r != null && (best == null || r < best)) best = r;
    }
  }
  return best;
}

export function searchKnown(list: Known[], query: string, limit = 8): Known[] {
  return list
    .flatMap((k) => {
      const r = rank(query, k.title);
      return r == null ? [] : [{ k, r }];
    })
    .sort((a, b) => a.r - b.r || a.k.title.length - b.k.title.length || a.k.title.localeCompare(b.k.title))
    .slice(0, limit)
    .map((x) => x.k);
}

/** The listed game a tracked one is: by Steam app, else by the same title (and not years apart, as the server's own match). */
export function matchKnown(list: Known[], game: { title: string; releaseYear: number | null; steamAppId: number | null }): Known | undefined {
  if (game.steamAppId != null) return list.find((k) => k.appId === game.steamAppId);
  const name = normalizeTitle(game.title);
  return list.find((k) => normalizeTitle(k.title) === name && !(game.releaseYear != null && k.releaseYear != null && Math.abs(k.releaseYear - game.releaseYear) > 1));
}

/** A search result, shaped like the server's. */
export function candidateOf(k: Known): Omit<Candidate, "alreadyInTracker"> {
  const times = { mainMin: k.hltbMainMin ?? null, extraMin: k.hltbExtraMin ?? null, fullMin: k.hltbCompletionistMin ?? null };
  return {
    igdbId: null,
    title: k.title,
    year: k.releaseYear ?? null,
    platforms: [],
    genres: [...new Set([...(k.genre ? [k.genre] : []), ...(k.genres ?? [])])], // the picker takes the first
    isDlc: !!k.isDlc,
    summary: k.summary ?? null,
    rating: null,
    coverImageId: null,
    wikiPageId: null,
    steamAppId: k.appId,
    times: Object.values(times).some((m) => m != null) ? times : null,
  };
}

/** A listed game's facts, as the server's sources would have reported them. */
export function foundFor(k: Known): Found {
  return clean({
    releaseYear: k.releaseYear,
    releaseDate: k.releaseDate,
    genre: k.genre,
    genres: k.genres,
    isDlc: k.isDlc,
    steamAppId: k.appId,
    hltbMainMin: k.hltbMainMin,
    hltbExtraMin: k.hltbExtraMin,
    hltb100Min: k.hltbCompletionistMin,
    steamDevelopers: k.developers,
    series: k.series,
    metacritic: k.criticScore,
    steam: { earlyAccess: !!k.earlyAccess, releaseNote: k.releaseNote ?? null, ongoingHint: k.ongoingHint ?? null, exactDate: k.releaseDate ?? null },
  });
}

// --- the routes -----------------------------------------------------------------------------------------------

/** The server's own details writer (only empty fields, one undoable change), with the list in place of IGDB and Steam. */
class ListedDetails extends DetailsFiller {
  private list: Known[];

  constructor(db: Db, list: Known[]) {
    super(db);
    this.list = list;
  }

  protected override async fromIgdb(game: typeof games.$inferSelect, f: Found): Promise<void> {
    const known = matchKnown(this.list, game);
    if (known) Object.assign(f, foundFor(known));
  }

  protected override async fromSteam(): Promise<void> {}
}

/** Register before the server's own routes: these answer first. */
export function mountLookups(app: Hono, db: Db, list: Known[]): void {
  const filler = new ListedDetails(db, list);

  /** Fills in one game. False: it isn't on the list. */
  async function fill(gameId: number): Promise<boolean> {
    const [game] = await db.select().from(games).where(and(eq(games.id, gameId), isNull(games.deletedAt)));
    const known = game && matchKnown(list, game);
    if (!known) return false;
    // Art and ratings are server-kept facts, not edits: written first and quietly, so the details are the only change to undo.
    const i = COVER_ENTRIES.findIndex((e) => e.appId === known.appId);
    const art = COVER_ENTRIES[i];
    await db
      .update(games)
      .set({
        ...(art ? { artStatus: "found" as const, artKinds: art.kinds, artVersion: i + 1 } : {}),
        deckStatus: game.deckStatus ?? known.deckStatus ?? null,
        protondbTier: game.protondbTier ?? known.protondbTier ?? null,
        compatCheckedAt: new Date(),
      })
      .where(eq(games.id, gameId));
    await filler.fillOne(gameId);
    return true;
  }

  // Whichever way games arrive (Add game, the wishlist, an import), the listed ones are filled in before the answer goes back.
  app.use("*", async (c, next) => {
    if (c.req.method === "GET") return next();
    const [last] = await db.select({ id: max(games.id) }).from(games);
    await next();
    if (!c.res.ok) return;
    const added = await db.select({ id: games.id }).from(games).where(and(gt(games.id, last?.id ?? 0), isNull(games.deletedAt), isNull(games.detailsCheckedAt)));
    for (const g of added) await fill(g.id).catch((e: unknown) => console.warn("[demo] couldn't fill in a game:", e));
  });

  const withTracked = async (found: Known[]) => {
    const tracked = await findInTracker(db, found.map((k) => ({ title: k.title })));
    return found.map((k, i) => ({ ...candidateOf(k), alreadyInTracker: tracked[i] ?? null }));
  };

  // "igdb" is the server's name for results that come with their details; the picker adds no note to these.
  app.get("/api/gameinfo/search", async (c) => c.json({ source: "igdb", results: await withTracked(searchKnown(list, c.req.query("q") ?? "")) }));

  // The wishlist page's search, shaped like the server's. No IGDB id here: the page adds a picked result by its title.
  app.get("/api/wishlist/search", async (c) => {
    const results = (await withTracked(searchKnown(list, c.req.query("q") ?? ""))).map(({ igdbId, title, year, genres, coverImageId, alreadyInTracker }) => ({ igdbId, title, year, platforms: [], genres, coverImageId, alreadyInTracker }));
    return c.json({ results });
  });

  app.get("/api/gameinfo/from-link", async (c) => {
    let link: ParsedLink;
    try {
      link = parseLink(c.req.query("url") ?? "");
    } catch (e) {
      if (!(e instanceof LinkError)) throw e;
      return c.json(apiError("bad_request", e.message), 400);
    }
    const known = link.kind === "steam" ? list.find((k) => k.appId === link.appId) : undefined;
    const [candidate = null] = known ? await withTracked([known]) : [];
    const note = known ? null : `The demo only reads Steam links to the ${list.length} games it knows. The real app looks up any game.`;
    return c.json({ candidate, matchedBy: link.kind === "slug" ? "title" : link.kind, note });
  });

  app.post("/api/games/:id{[0-9]+}/enrich", async (c) => {
    const id = Number(c.req.param("id"));
    if (!(await fill(id))) return c.json(apiError("demo", NOT_IN_DEMO), 503);
    const [row] = await db.select().from(games).where(eq(games.id, id));
    return c.json(toGame(row!), 202);
  });
}
