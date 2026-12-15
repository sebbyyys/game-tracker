import { ExternalLink, Pencil, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Icon, Skel } from "../ui.tsx";
import { KEYSHOP_NOTE, ggDealsUrl, loadedUrl } from "./links.ts";
import { TargetEditor } from "./TargetEditor.tsx";
import { CheckedCell, CutChip, OfferCell, PriceCell } from "./cells.tsx";
import { EditPriceDialog } from "./EditPriceDialog.tsx";
import { formatMinor, safeStoreUrl } from "./price.ts";
import { PriceHistory } from "./PriceHistory.tsx";
import { useCheckPrice, useShownStores, useWishlistItem } from "./queries.ts";
// The drawer can open this from any page, so it brings its own styles (Wishlist.tsx is not always loaded).
import "../../styles/wishlist.css";

/** The drawer's price section for a game you don't own yet. It reads the cached wishlist, so it adds no request of its own. */
export function PriceBlock({ gameId }: { gameId: number }) {
  const q = useWishlistItem(gameId);
  const { check, busy } = useCheckPrice();
  const [editing, setEditing] = useState(false);
  const shown = useShownStores();
  if (q.isPending) return <Skel h={64} r={8} />;
  const item = q.data;
  if (!item) return null;
  const p = item.price;
  const href = safeStoreUrl(p.url);
  return (
    <div className="wl-pb">
      <div className="wl-pb-top">
        <PriceCell item={item} block />
        <CutChip item={item} />
        {p.overrideMinor != null && p.overrideNote ? <span className="muted">{p.overrideNote}</span> : null}
      </div>
      <dl className="wl-pb-facts">
        <div>
          <dt>Store</dt>
          <dd>
            {p.store ? (
              href ? (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {p.store}
                  <Icon icon={ExternalLink} />
                </a>
              ) : (
                p.store
              )
            ) : (
              <span className="dash">—</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Lowest ever</dt>
          <dd>{p.lowestMinor == null ? <span className="dash">—</span> : formatMinor(p.lowestMinor, p.currency)}</dd>
        </div>
        <div>
          <dt>Checked</dt>
          <dd>
            <CheckedCell item={item} />
          </dd>
        </div>
      </dl>
      {shown.length ? (
        <ul className="wl-pb-stores" aria-label="Prices at your shown stores">
          {shown.map((n) => (
            <li key={n}>
              <span>{n}</span>
              <OfferCell item={item} store={n} />
            </li>
          ))}
        </ul>
      ) : null}
      {p.stores.some((o) => o.kind === "keyshop") ? (
        <p className="wl-attr">
          Key shop prices from{" "}
          <a href="https://gg.deals" target="_blank" rel="noopener noreferrer">
            GG.deals
          </a>
          . Key shops sell activation keys, so check the seller before you buy.
        </p>
      ) : null}
      <div className="wl-links">
        <a className="btn" href={loadedUrl(item.title)} target="_blank" rel="noopener noreferrer">
          Search on Loaded
          <Icon icon={ExternalLink} />
        </a>
        <a className="btn" href={ggDealsUrl(item.title, item.steamAppId)} target="_blank" rel="noopener noreferrer">
          Compare key shops on GG.deals
          <Icon icon={ExternalLink} />
        </a>
      </div>
      <p className="wl-attr">{KEYSHOP_NOTE}</p>
      <TargetEditor item={item} />
      <div className="wl-pb-hist">
        <h4>Price history</h4>
        <PriceHistory item={item} />
      </div>
      <div className="wl-pb-acts">
        <button type="button" className="btn" onClick={() => setEditing(true)}>
          <Icon icon={Pencil} />
          Edit price
        </button>
        <button type="button" className="btn" disabled={busy.has(item.id)} onClick={() => void check(item)}>
          <Icon icon={RefreshCw} />
          {busy.has(item.id) ? "Checking…" : "Check now"}
        </button>
      </div>
      {editing ? <EditPriceDialog item={item} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}
