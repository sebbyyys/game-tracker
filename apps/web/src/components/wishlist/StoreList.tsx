import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { useSettings } from "../../lib/queries.ts";
import { Icon } from "../ui.tsx";
import { ggDealsUrl } from "./links.ts";
import { formatMinor, safeStoreUrl } from "./price.ts";
import { useWishlistStatus, type StoreOffer, type WishlistItem } from "./queries.ts";
import { isNotOutYet } from "./release.ts";

type Item = Pick<WishlistItem, "id" | "title" | "year" | "releaseDate" | "steamAppId" | "price">;

/** The store the checked price came from, when the check saved no per-store list (older rows). */
function fallbackOffer(p: WishlistItem["price"]): StoreOffer[] {
  return p.currentMinor != null && p.store ? [{ store: p.store, kind: "retail", priceMinor: p.currentMinor, regularMinor: p.regularMinor, cutPct: p.cutPct, url: p.url, source: p.source ?? "itad" }] : [];
}

function Row({ item, o, name, note }: { item: Item; o: StoreOffer; name?: string; note?: string }) {
  const cur = item.price.currency;
  const href = safeStoreUrl(o.url);
  const label = name ?? o.store;
  const hasRegular = o.regularMinor != null && o.regularMinor > o.priceMinor;
  return (
    <li className="wl-sl-row">
      <span className="wl-sl-name">
        <span className="wl-sl-store">{label}</span>
        {note ? <span className="wl-sl-note">{note}</span> : null}
      </span>
      <b className="wl-price wl-sl-price">{formatMinor(o.priceMinor, cur)}</b>
      <span className="wl-sl-reg">
        {hasRegular ? <s aria-label={`Regular price ${formatMinor(o.regularMinor, cur)}`}>{formatMinor(o.regularMinor, cur)}</s> : null}
        {o.cutPct ? <span className="wl-cut">-{o.cutPct}%</span> : null}
      </span>
      {href ? (
        <a className="wl-sl-link" href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open ${item.title} at ${label} in a new tab`}>
          Open
          <Icon icon={ExternalLink} />
        </a>
      ) : (
        <span />
      )}
    </li>
  );
}

/**
 * Every store's latest price for one game: retail stores, then key shops. The GG.deals key-shop number is one price for the cheapest
 * key shop (its API doesn't name the shop), so it is labelled that way and links to the GG.deals page, where CDKeys, Loaded and the
 * rest are compared. Used in the game drawer and in the table's expanded row.
 */
export function StoreList({ item, className = "" }: { item: Item; className?: string }) {
  const status = useWishlistStatus();
  const showKeys = useSettings().data?.prices.showKeyshops ?? true;
  const p = item.price;
  const all = p.stores.length ? p.stores : fallbackOffer(p);
  const retail = all.filter((o) => o.kind === "retail");
  const named = all.filter((o) => o.kind === "keyshop" && o.source !== "ggdeals");
  const gg = all.find((o) => o.kind === "keyshop" && o.source === "ggdeals");
  const ggHref = safeStoreUrl(gg?.url) ?? ggDealsUrl(item.title, item.steamAppId);
  const empty = retail.length + named.length === 0 && !gg;
  const needKey = showKeys && status.data != null && status.data.prices !== "off" && !status.data.keyshops;
  return (
    <div className={`wl-sl ${className}`.trim()}>
      {empty ? (
        <p className="wl-sl-empty">{isNotOutYet(item) ? "Not out yet. Stores list a price once the game has a store page." : p.checkedAt ? "No store had a price when this was last checked." : "The price hasn't been checked yet."}</p>
      ) : (
        <ul className="wl-sl-list" aria-label="Prices at every store">
          {retail.map((o) => (
            <Row key={`r-${o.store}`} item={item} o={o} />
          ))}
          {named.map((o) => (
            <Row key={`k-${o.store}`} item={item} o={o} note="Key shop" />
          ))}
          {gg ? (
            <li className="wl-sl-row wl-sl-gg">
              <span className="wl-sl-name">
                <span className="wl-sl-store">Cheapest key shop (via GG.deals)</span>
              </span>
              <b className="wl-price wl-sl-price">{formatMinor(gg.priceMinor, p.currency)}</b>
              <a className="wl-sl-link" href={ggHref} target="_blank" rel="noopener noreferrer" aria-label={`Compare key shops for ${item.title} on GG.deals in a new tab`}>
                Compare key shops
                <Icon icon={ExternalLink} />
              </a>
            </li>
          ) : null}
        </ul>
      )}
      {!gg && needKey ? (
        <p className="wl-sl-hint">
          <Link to="/settings" hash="sources">
            Add a GG.deals key
          </Link>{" "}
          to see key-shop prices
        </p>
      ) : null}
      {!gg && !needKey && showKeys && status.data?.keyshops ? (
        <p className="wl-sl-hint">
          No key shop price found.{" "}
          <a href={ggDealsUrl(item.title, item.steamAppId)} target="_blank" rel="noopener noreferrer">
            Compare key shops on GG.deals
            <Icon icon={ExternalLink} />
          </a>
        </p>
      ) : null}
    </div>
  );
}
