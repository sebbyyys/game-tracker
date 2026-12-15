import { Gamepad2 } from "lucide-react";
import type { CSSProperties } from "react";
import type { Game } from "@gt/core";
import { Icon } from "./ui.tsx";
import "../styles/compat.css";

type Compat = Pick<Game, "protondbTier" | "deckStatus">;

const TIER: Record<string, { label: string; color: string | null }> = {
  platinum: { label: "Platinum", color: "var(--h-lookup)" },
  gold: { label: "Gold", color: "var(--h-goal)" },
  silver: { label: "Silver", color: "var(--text3)" },
  bronze: { label: "Bronze", color: "var(--pri-med)" },
  borked: { label: "Borked", color: "var(--err)" },
  pending: { label: "Pending", color: null },
};
const DECK: Record<string, { label: string; color: string }> = {
  verified: { label: "Verified", color: "var(--h-done)" },
  playable: { label: "Playable", color: "var(--h-goal)" },
  unsupported: { label: "Unsupported", color: "var(--err)" },
};

/** Sort key: best first. Games with no data sort last. */
export function compatRank(g: Compat): number | null {
  const t = g.protondbTier ? ["platinum", "gold", "silver", "bronze", "pending", "borked"].indexOf(g.protondbTier) : -1;
  const d = g.deckStatus ? ["verified", "playable", "unknown", "unsupported"].indexOf(g.deckStatus) : -1;
  if (t < 0 && d < 0) return null;
  return (t < 0 ? 6 : t) * 10 + (d < 0 ? 5 : d);
}

/** ProtonDB tier and Steam Deck rating: always a word, with a dot for the colour (never colour alone). Nothing known shows a dash. */
export function CompatBadge({ game }: { game: Compat }) {
  const tier = game.protondbTier ? TIER[game.protondbTier] : undefined;
  const deck = game.deckStatus ? DECK[game.deckStatus] : undefined;
  if (!tier && !deck) return <span className="dash">—</span>;
  return (
    <span className="cmp">
      {tier ? (
        <span className="cmp-i" title={`ProtonDB rating: ${tier.label}`} style={tier.color ? ({ "--c": tier.color } as CSSProperties) : undefined} data-hollow={tier.color ? undefined : ""}>
          <span className="cmp-dot" aria-hidden="true" />
          {tier.label}
        </span>
      ) : null}
      {deck ? (
        <span className="cmp-i deck" title={`Steam Deck: ${deck.label}`} style={{ "--c": deck.color } as CSSProperties}>
          <Icon icon={Gamepad2} />
          <span className="cmp-dot" aria-hidden="true" />
          {deck.label}
        </span>
      ) : null}
    </span>
  );
}
