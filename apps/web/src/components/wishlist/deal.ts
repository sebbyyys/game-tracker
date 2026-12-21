/**
 * The one "good deal" rule for the wishlist, and the "lowest ever" figure it and every view read. Pure, so it is unit
 * tested. Both sides are store prices: key-shop offers never set the current price or the low. A price you set by hand
 * wins, as everywhere else. A low quoted in another currency is never stored by the server, so it reads as unknown.
 */
import type { WishlistPrice } from "./queries.ts";

export type DealKind = "lowest" | "near" | "target";

export const DEAL_REASON: Record<DealKind, string> = {
  lowest: "At its lowest ever",
  near: "Within 10% of its lowest ever",
  target: "At or under your target",
};

/** For the narrow table column, where the full reason doesn't fit on one line. */
export const DEAL_SHORT: Record<DealKind, string> = { lowest: "lowest ever", near: "near lowest", target: "on target" };

/** The lowest store price seen: the stored low, or today's store price when that is under it. Null when no low is known. */
export function lowestEver(p: Pick<WishlistPrice, "currentMinor" | "lowestMinor">): number | null {
  if (p.lowestMinor == null) return null;
  return p.currentMinor == null ? p.lowestMinor : Math.min(p.lowestMinor, p.currentMinor);
}

/** Why this is a good time to buy, or null. The first reason that holds wins, in the order of {@link DealKind}. */
export function goodDeal(item: {
  price: Pick<WishlistPrice, "effectiveMinor" | "currentMinor" | "regularMinor" | "lowestMinor">;
  priceTargetMinor?: number | null;
}): DealKind | null {
  const price = item.price.effectiveMinor;
  const regular = item.price.regularMinor;
  const low = lowestEver(item.price);
  if (price == null || price <= 0 || low == null) return null; // unknown, or free
  if (regular != null && price === regular && low >= regular) return null; // never been discounted
  if (price <= low) return "lowest";
  if (regular != null && price < regular && price * 10 <= low * 11) return "near";
  if (item.priceTargetMinor != null && price <= item.priceTargetMinor) return "target";
  return null;
}
