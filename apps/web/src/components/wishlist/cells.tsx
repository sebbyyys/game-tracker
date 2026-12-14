import { ExternalLink } from "lucide-react";
import { Icon } from "../ui.tsx";
import { formatMinor, relativeTime, safeStoreUrl } from "./price.ts";
import type { WishlistItem } from "./queries.ts";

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
export function PriceCell({ item, block = false }: { item: Pick<WishlistItem, "price">; block?: boolean }) {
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
