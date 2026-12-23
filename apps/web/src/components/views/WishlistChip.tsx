import { Icon } from "../ui.tsx";
import { WishlistIcon } from "../icons/OwnIcon.tsx";
import "../../styles/views.css";

/**
 * Marks a game that is on the wishlist (not owned). Pair it with the row / card class `wish`, which draws the
 * 3px left rule in `--h-wish`. The chip text stays in normal ink; only the icon, border and tint use the wishlist colour.
 */
export function WishlistChip({ className = "" }: { className?: string }) {
  return (
    <span className={`wishchip ${className}`} title="On the wishlist, not owned">
      <Icon icon={WishlistIcon} small />
      Wishlist
    </span>
  );
}
