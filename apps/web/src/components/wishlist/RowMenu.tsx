import { BadgeCheck, BellOff, BellRing, ExternalLink, Eraser, LineChart, Pencil, RefreshCw, Trash2, Info } from "lucide-react";
import { actions, useRunAction } from "../../lib/actions.ts";
import { api, type Mutation } from "../../lib/api.ts";
import type { Game } from "../../lib/types.ts";
import { Menu, MenuOpt } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import { ggDealsUrl, loadedUrl } from "./links.ts";
import { formatMinor, safeStoreUrl } from "./price.ts";
import { setOverride, setTarget, type WishlistItem } from "./queries.ts";

/** What the shared actions menu is open for: a game, and the button it hangs from. */
export interface RowPop {
  item: WishlistItem;
  anchor: HTMLElement;
}

/** The row's "more" button: three dots drawn with one element, like the backlog's. */
export function Kebab({ item, onOpen }: { item: WishlistItem; onOpen: (item: WishlistItem, anchor: HTMLElement) => void }) {
  return (
    <button type="button" className="ibtn2 kebab" aria-label={`More actions for ${item.title}`} aria-haspopup="menu" onClick={(e) => onOpen(item, e.currentTarget)}>
      <span className="kdots" aria-hidden="true" />
    </button>
  );
}

/** One actions menu for the whole list, anchored to whichever button was clicked. */
export function RowMenu({
  pop,
  open,
  onClose,
  onEditPrice,
  onCheck,
  onDetails,
  onHistory,
  onAlert,
}: {
  pop: RowPop | null;
  open: boolean;
  onClose: () => void;
  onEditPrice: (item: WishlistItem) => void;
  onCheck: (item: WishlistItem) => void;
  onDetails: (id: number) => void;
  onHistory: (item: WishlistItem) => void;
  onAlert: (item: WishlistItem) => void;
}) {
  const { run } = useRunAction();
  if (!pop) return null;
  const { item, anchor } = pop;
  const href = safeStoreUrl(item.price.url);
  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <Menu anchor={anchor} open={open} onClose={onClose} label={`Actions for ${item.title}`} align="end">
      <MenuOpt onSelect={act(() => onEditPrice(item))}>
        <Icon icon={Pencil} /> Edit price
      </MenuOpt>
      {item.price.overrideMinor != null ? (
        <MenuOpt onSelect={act(() => void run(() => setOverride(item.id, null, null), `Cleared your price for ${item.title}.`))}>
          <Icon icon={Eraser} /> Clear override
        </MenuOpt>
      ) : null}
      <MenuOpt onSelect={act(() => onHistory(item))}>
        <Icon icon={LineChart} /> Price history
      </MenuOpt>
      <MenuOpt onSelect={act(() => onCheck(item))}>
        <Icon icon={RefreshCw} /> Check price now
      </MenuOpt>
      <MenuOpt
        onSelect={act(
          () =>
            void run(
              () => api<Mutation<Game>>(`/api/games/${item.id}`, { method: "PATCH", json: { owned: true } }),
              `Marked ${item.title} as bought${item.price.effectiveMinor != null ? ` at ${formatMinor(item.price.effectiveMinor, item.price.currency)}` : ""}. It's in your backlog now.`,
            ),
        )}
      >
        <Icon icon={BadgeCheck} /> Mark as bought
      </MenuOpt>
      <MenuOpt onSelect={act(() => onAlert(item))}>
        <Icon icon={BellRing} /> {item.priceTargetMinor != null ? "Change price alert" : "Set price alert"}
      </MenuOpt>
      {item.priceTargetMinor != null ? (
        <MenuOpt onSelect={act(() => void run(() => setTarget(item.id, null), `Cleared the price alert for ${item.title}.`))}>
          <Icon icon={BellOff} /> Clear price alert
        </MenuOpt>
      ) : null}
      <a className="opt" role="menuitem" href={loadedUrl(item.title)} target="_blank" rel="noopener noreferrer" onClick={onClose}>
        <Icon icon={ExternalLink} /> Search on Loaded
      </a>
      <a className="opt" role="menuitem" href={ggDealsUrl(item.title, item.steamAppId)} target="_blank" rel="noopener noreferrer" onClick={onClose}>
        <Icon icon={ExternalLink} /> Compare key shops on GG.deals
      </a>
      {href ? (
        <a className="opt" role="menuitem" href={href} target="_blank" rel="noopener noreferrer" onClick={onClose}>
          <Icon icon={ExternalLink} /> Open store page
        </a>
      ) : null}
      <MenuOpt onSelect={act(() => onDetails(item.id))}>
        <Icon icon={Info} /> Open details
      </MenuOpt>
      <MenuOpt onSelect={act(() => void run(() => actions.deleteGame(item.id), `Removed ${item.title} from your wishlist.`))}>
        <Icon icon={Trash2} /> Remove from wishlist
      </MenuOpt>
    </Menu>
  );
}

