import { ExternalLink, Pencil, RefreshCw } from "lucide-react";
import { useState } from "react";
import { FromSteam } from "../steam/wishlistSync.tsx";
import { Icon, Skel } from "../ui.tsx";
import { TargetEditor } from "./TargetEditor.tsx";
import { CheckedCell, CutChip, PriceCell } from "./cells.tsx";
import { StoreList } from "./StoreList.tsx";
import { EditPriceDialog } from "./EditPriceDialog.tsx";
import { formatMinor, safeStoreUrl } from "./price.ts";
import { PriceHistory } from "./PriceHistory.tsx";
import { useCheckPrice, useWishlistItem } from "./queries.ts";
// The drawer can open this from any page, so it brings its own styles (Wishlist.tsx is not always loaded).
import "../../styles/wishlist.css";
import "../../styles/steam-wishlist.css";

/** The drawer's price section for a game you don't own yet. It reads the cached wishlist, so it adds no request of its own. */
export function PriceBlock({ gameId }: { gameId: number }) {
  const q = useWishlistItem(gameId);
  const { check, busy } = useCheckPrice();
  const [editing, setEditing] = useState(false);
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
        {item.fromSteam ? <FromSteam words /> : null}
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
      <div className="wl-pb-sec">
        <h4>Prices at every store</h4>
        <StoreList item={item} />
        {p.stores.some((o) => o.kind === "keyshop") ? <p className="wl-attr">Key shops sell activation keys, so check the seller before you buy.</p> : null}
      </div>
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
