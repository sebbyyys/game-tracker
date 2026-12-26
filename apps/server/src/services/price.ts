/**
 * What you paid for a game: an amount and a currency, always kept together, and the currency a new price starts with.
 */
import { and, desc, inArray, isNotNull, isNull } from "drizzle-orm";
import { defaultCurrency } from "@gt/core";
import type { StoredUndo } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import { activity, games } from "../db/schema.ts";
import { ValidationError } from "./errors.ts";
import { getSettings } from "./settings.ts";

export interface Currencies {
  /** What a new price starts with. */
  preferred: string;
  /** Currencies on your games, the most used first. */
  used: string[];
}

/**
 * The currency of the game priced most recently (read from the activity log, so nothing extra is stored), else of the
 * priced game changed last, else the price region's, else GBP.
 */
export async function paidCurrencies(db: Db | Tx): Promise<Currencies> {
  const priced = await db
    .select({ id: games.id, paidCurrency: games.paidCurrency, updatedAt: games.updatedAt })
    .from(games)
    .where(and(isNull(games.deletedAt), isNotNull(games.paidCurrency)));
  const byId = new Map(priced.map((g) => [g.id, g.paidCurrency!]));
  const recent = priced.length
    ? await db
        .select({ undo: activity.undo })
        .from(activity)
        .where(and(isNull(activity.undoneAt), inArray(activity.action, ["game.create", "game.update"])))
        .orderBy(desc(activity.id))
        .limit(200)
    : [];
  // A game added with a price is undone by deleting it; a price set later by putting the two columns back.
  const setsPrice = (o: StoredUndo["ops"][number]) => o.op === "delete" || (o.op === "update" && ("paidMinor" in o.values || "paidCurrency" in o.values));
  let last: string | undefined;
  for (const a of recent) {
    for (const o of (a.undo as StoredUndo | null)?.ops ?? []) {
      if (o.op !== "insert" && o.table === "games" && setsPrice(o)) last ??= byId.get(o.id);
    }
    if (last) break;
  }
  const counts = new Map<string, number>();
  for (const g of priced) counts.set(g.paidCurrency!, (counts.get(g.paidCurrency!) ?? 0) + 1);
  return {
    preferred: last ?? defaultCurrency(priced, (await getSettings(db)).prices.region),
    used: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c),
  };
}

/**
 * Completes the price in `values` before it is written to `current` (nothing for a new game). An amount on its own takes
 * the game's currency, else the default; clearing the amount clears both.
 */
export async function pairPrice(tx: Tx, values: Partial<typeof games.$inferInsert>, current?: { paidMinor: number | null; paidCurrency: string | null }): Promise<void> {
  const { paidMinor, paidCurrency } = values;
  if (paidMinor === undefined && paidCurrency === undefined) return;
  if (paidMinor === null) {
    values.paidCurrency = null;
    return;
  }
  if ((paidMinor ?? current?.paidMinor ?? null) === null) {
    if (paidCurrency != null) throw new ValidationError("Give the amount paid as well as the currency.");
    delete values.paidCurrency;
    return;
  }
  values.paidCurrency = paidCurrency ?? current?.paidCurrency ?? (await paidCurrencies(tx)).preferred;
}
