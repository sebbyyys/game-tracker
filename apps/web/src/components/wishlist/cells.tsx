import { BellRing, ExternalLink } from "lucide-react";
import { Icon } from "../ui.tsx";
import { findOffer } from "./history.ts";
import { formatMinor, relativeTime, safeStoreUrl } from "./price.ts";
import { atTarget, type WishlistItem } from "./queries.ts";

const dash = <span className="dash">—</span>;

/** The cut shown as "-50%". Only for a checked price: a price you set by hand has no sale to speak of. */
export function CutChip({ item }: { item: Pick<WishlistItem, "price"> }) {
  const { cutPct, overrideMinor } = item.price;
  if (overrideMinor != null || !cutPct || cutPct <= 0) return null;
  return (
    <span className="wl-cut" title={`${cutPct}% off the regular price`}>
      -{cutPct}%
    </span>
  );
}

/** Effective price, the regular price struck through when on sale, and an Override marker when you set it. */
export function PriceCell({ item, block = false }: { item: Pick<WishlistItem, "price" | "priceTargetMinor">; block?: boolean }) {
  const p = item.price;
  if (p.effectiveMinor == null)
    return <span className="wl-none" title={p.checkedAt ? "No store had a price when it was last checked" : "The price hasn't been checked yet"}>{p.checkedAt ? "No price found" : "Not checked yet"}</span>;
  const overridden = p.overrideMinor != null;
  const showRegular = !overridden && p.regularMinor != null && p.currentMinor != null && p.regularMinor > p.currentMinor;
  return (
    <span className={`wl-pc${block ? " block" : ""}`} title={overridden ? (p.overrideNote ? `Your price: ${p.overrideNote}` : "You set this price by hand") : p.source === "itad" ? "From IsThereAnyDeal" : p.source === "steam" ? "From Steam" : undefined}>
      <b className="wl-price">{formatMinor(p.effectiveMinor, p.currency)}</b>
      {showRegular ? (
        <s className="wl-reg" aria-label={`Regular price ${formatMinor(p.regularMinor, p.currency)}`}>
          {formatMinor(p.regularMinor, p.currency)}
        </s>
      ) : null}
      {overridden ? <span className="wl-ovr">Override</span> : null}
      {atTarget(item) ? (
        <span className={`wl-hit${block ? "" : " slot"}`} title={`Target met: at or below your alert price of ${formatMinor(item.priceTargetMinor, p.currency)}`}>
          <Icon icon={BellRing} size={12} />
          {block ? "Target met" : <span className="vh">Target met</span>}
        </span>
      ) : block ? null : (
        <span className="wl-hit slot empty" aria-hidden="true" />
      )}
    </span>
  );
}

/** The store name, as a link only when the address is https. */
export function StoreCell({ item }: { item: Pick<WishlistItem, "price" | "title"> }) {
  const { store, url } = item.price;
  if (!store) return dash;
  const href = safeStoreUrl(url);
  if (!href) return <span title={store}>{store}</span>;
  return (
    <a className="wl-store" href={href} target="_blank" rel="noopener noreferrer" title={`Open ${item.title} at ${store} in a new tab`}>
      <span>{store}</span>
      <Icon icon={ExternalLink} />
    </a>
  );
}

export function CheckedCell({ item }: { item: Pick<WishlistItem, "price"> }) {
  const at = item.price.checkedAt;
  if (!at) return <span className="muted">Never</span>;
  return (
    <time dateTime={at} title={new Date(at).toLocaleString("en-GB")}>
      {relativeTime(at)}
    </time>
  );
}

export const LowestCell = ({ item }: { item: Pick<WishlistItem, "price"> }) =>
  item.price.lowestMinor == null ? dash : <>{formatMinor(item.price.lowestMinor, item.price.currency)}</>;

/** One shown store's price and cut on a row, or a dash when that store has no offer for the game. */
export function OfferCell({ item, store }: { item: Pick<WishlistItem, "price" | "title">; store: string }) {
  const o = findOffer(item.price.stores, store);
  if (!o) return <span className="dash" title={`${store} has no offer for ${item.title}`}>—</span>;
  const href = safeStoreUrl(o.url);
  const inner = (
    <>
      <b className="wl-price">{formatMinor(o.priceMinor, item.price.currency)}</b>
      {o.cutPct ? <span className="wl-cut" title={`${o.cutPct}% off the regular price`}>-{o.cutPct}%</span> : null}
    </>
  );
  return href ? (
    <a className="wl-offer" href={href} target="_blank" rel="noopener noreferrer" title={`Open ${item.title} at ${o.store} in a new tab`}>
      {inner}
    </a>
  ) : (
    <span className="wl-offer">{inner}</span>
  );
}

/** Shown stores as "Store price" pairs, for the gallery and phone cards. Stores without an offer are left out. */
export function ShownOffers({ item, stores }: { item: Pick<WishlistItem, "price">; stores: string[] }) {
  const have = stores.map((s) => findOffer(item.price.stores, s)).filter((o): o is NonNullable<typeof o> => !!o);
  if (!have.length) return null;
  return (
    <>
      {have.map((o) => (
        <span key={o.store} className="wl-shownoffer">
          {o.store} <b>{formatMinor(o.priceMinor, item.price.currency)}</b>
        </span>
      ))}
    </>
  );
}
