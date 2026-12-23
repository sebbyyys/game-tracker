import { BadgeCheck, ExternalLink, TrendingDown } from "lucide-react";
import { Icon } from "../ui.tsx";
import { DEAL_REASON, DEAL_SHORT, goodDeal, lowestEver } from "./deal.ts";
import { findOffer } from "./history.ts";
import { formatMinor, relativeTime, safeStoreUrl } from "./price.ts";
import { atTarget, type WishlistItem } from "./queries.ts";
import { atLowestEver, isNotOutYet } from "./release.ts";
import { AlertIcon } from "../icons/OwnIcon.tsx";

const dash = <span className="dash">—</span>;

/** The cut shown as "-50%". Only for a checked price: a price you set by hand has no sale to speak of. Deals of half off or more, and a price at its lowest ever, stand out. */
export function CutChip({ item }: { item: Pick<WishlistItem, "price"> }) {
  const { cutPct, overrideMinor } = item.price;
  if (overrideMinor != null || !cutPct || cutPct <= 0) return null;
  const low = atLowestEver(item.price);
  return (
    <span className={`wl-cut${cutPct >= 50 ? " hot" : ""}${low ? " low" : ""}`} title={low ? `${cutPct}% off, and the lowest price seen` : `${cutPct}% off the regular price`}>
      {low ? <Icon icon={TrendingDown} size={12} /> : null}-{cutPct}%
      {low ? <span className="vh"> Lowest ever</span> : null}
    </span>
  );
}

/** Effective price, the regular price struck through when on sale, and an Override marker when you set it. `compact` is the gallery card: the price alone. */
export function PriceCell({ item, block = false, compact = false }: { item: Pick<WishlistItem, "price" | "priceTargetMinor" | "year" | "releaseDate">; block?: boolean; compact?: boolean }) {
  const p = item.price;
  if (p.effectiveMinor == null) {
    if (isNotOutYet(item)) return <span className="wl-none" title="This game isn't released yet, so stores have no price for it">Not out yet</span>;
    return <span className="wl-none" title={p.checkedAt ? "No store had a price when it was last checked" : "The price hasn't been checked yet"}>{p.checkedAt ? "No price found" : "Not checked yet"}</span>;
  }
  const overridden = p.overrideMinor != null;
  const showRegular = !compact && !overridden && p.regularMinor != null && p.currentMinor != null && p.regularMinor > p.currentMinor;
  return (
    <span className={`wl-pc${block ? " block" : ""}${compact ? " compact" : ""}`} title={overridden ? (p.overrideNote ? `Your price: ${p.overrideNote}` : "You set this price by hand") : p.source === "itad" ? "From IsThereAnyDeal" : p.source === "steam" ? "From Steam" : undefined}>
      <b className="wl-price">{formatMinor(p.effectiveMinor, p.currency)}</b>
      {showRegular ? (
        <s className="wl-reg" aria-label={`Regular price ${formatMinor(p.regularMinor, p.currency)}`}>
          {formatMinor(p.regularMinor, p.currency)}
        </s>
      ) : null}
      {overridden ? <span className="wl-ovr">Override</span> : null}
      {compact ? null : atTarget(item) ? (
        <span className={`wl-hit${block ? "" : " slot"}`} title={`Target met: at or below your alert price of ${formatMinor(item.priceTargetMinor, p.currency)}`}>
          <Icon icon={AlertIcon} size={12} />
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

export function CheckedCell({ item }: { item: Pick<WishlistItem, "price" | "year" | "releaseDate"> }) {
  const at = item.price.checkedAt;
  if (!at) return isNotOutYet(item) ? dash : <span className="muted">Never</span>;
  return (
    <time dateTime={at} title={new Date(at).toLocaleString("en-GB")}>
      {relativeTime(at)}
    </time>
  );
}

export const LowestCell = ({ item }: { item: Pick<WishlistItem, "price"> }) => {
  const low = lowestEver(item.price);
  return low == null ? dash : <>{formatMinor(low, item.price.currency)}</>;
};

/** "Good deal" and why, in words. Nothing when the rule in deal.ts doesn't hold. `short` is the table: a few words shown, the full reason for screen readers and on hover. */
export function DealMark({ item, short = false }: { item: Pick<WishlistItem, "price" | "priceTargetMinor">; short?: boolean }) {
  const kind = goodDeal(item);
  if (!kind) return null;
  return (
    <span className="wl-deal" title={short ? DEAL_REASON[kind] : undefined}>
      <span className="wl-deal-tag">
        <Icon icon={BadgeCheck} size={12} />
        Good deal
      </span>{" "}
      {short ? (
        <>
          <span className="wl-deal-why" aria-hidden="true">
            {DEAL_SHORT[kind]}
          </span>
          <span className="vh">{DEAL_REASON[kind]}</span>
        </>
      ) : (
        <span className="wl-deal-why">{DEAL_REASON[kind]}</span>
      )}
    </span>
  );
}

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
