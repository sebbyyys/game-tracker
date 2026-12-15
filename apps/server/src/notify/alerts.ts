/**
 * Price alerts. After a wishlist game's price check: when the lowest current price (retail stores, plus key shops when
 * Settings → prices.alertKeyshops is on) is at or below the game's target and lower than the price last alerted at,
 * send one price_drop notification. When the price is back above the target the alert re-arms.
 */
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { games } from "../db/schema.ts";
import { getSettings } from "../services/settings.ts";
import type { PriceRow } from "../wishlist/service.ts";
import type { StoreEntry } from "../wishlist/prices.ts";
import type { Notifier } from "./notifier.ts";

/** "£12.49" for GBP; other currencies as the en-GB formatter writes them, or "12.49 XYZ" when the code is unknown. */
export function formatMoney(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

interface Offer {
  priceMinor: number;
  store: string | null;
  url: string | null;
}

/** The cheapest offer in a saved price row; key shops only when `keyshops`. Null when no store lists a price. */
export function lowestOffer(row: Pick<PriceRow, "stores" | "currentMinor" | "store" | "url">, keyshops: boolean): Offer | null {
  const list = Array.isArray(row.stores) ? (row.stores as StoreEntry[]) : [];
  let best: Offer | null = null;
  for (const e of list) {
    if (!e || !Number.isInteger(e.priceMinor)) continue;
    if (e.kind === "keyshop" && !keyshops) continue;
    if (!best || e.priceMinor < best.priceMinor) best = { priceMinor: e.priceMinor, store: e.store, url: e.url ?? null };
  }
  if (!best && row.currentMinor != null) best = { priceMinor: row.currentMinor, store: row.store, url: row.url };
  return best;
}

/** Only links to the web: a store URL from a price source is shown as a link in notifications. */
const webUrl = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);

/**
 * Check one game against its price target using its latest saved price. Returns true when a notification was sent.
 * Safe to call after every check: the alerted price is claimed with one conditional update, so two checks never both notify.
 */
export async function checkPriceAlert(db: Db, notifier: Notifier, gameId: number, row: PriceRow): Promise<boolean> {
  const [g] = await db
    .select({ title: games.title, target: games.priceTargetMinor, alerted: games.priceAlertedMinor })
    .from(games)
    .where(and(eq(games.id, gameId), isNull(games.deletedAt), eq(games.owned, false)));
  if (!g || g.target == null) return false;
  const { prices } = await getSettings(db);
  const offer = lowestOffer(row, prices.alertKeyshops);
  if (!offer) return false;
  const keepUpdatedAt = sql`${games.updatedAt}`;
  if (offer.priceMinor > g.target) {
    if (g.alerted != null) await db.update(games).set({ priceAlertedMinor: null, updatedAt: keepUpdatedAt }).where(eq(games.id, gameId));
    return false;
  }
  const claimed = await db
    .update(games)
    .set({ priceAlertedMinor: offer.priceMinor, updatedAt: keepUpdatedAt })
    .where(and(eq(games.id, gameId), eq(games.priceTargetMinor, g.target), or(isNull(games.priceAlertedMinor), sql`${games.priceAlertedMinor} > ${offer.priceMinor}`)))
    .returning({ id: games.id });
  if (claimed.length === 0) return false;
  const money = (n: number) => formatMoney(n, row.currency);
  await notifier.notify({
    kind: "price_drop",
    gameId,
    title: `${g.title} is ${money(offer.priceMinor)}`,
    body: `Below your ${money(g.target)} target${offer.store ? ` at ${offer.store}` : ""}.`,
    url: webUrl(offer.url) ?? "/wishlist",
  });
  return true;
}
