import type { CSSProperties } from "react";
import type { ArtPrefs, ArtSpot } from "@gt/core";
import { initials, pickArt, titleHue, type ArtKind } from "../lib/art.ts";
import { hueVars } from "../lib/nav.ts";
import { useArtImages } from "./artImages.tsx";
import "../styles/gameart.css";

/** The few Game fields the art needs, so lists can pass a slim row. Without `artKinds` it shows the initials tile. */
export interface ArtGame {
  id: number;
  title: string;
  artVersion?: number;
  artKinds?: readonly ArtKind[];
  artPrefs?: ArtPrefs | null;
  steamAppId?: number | null;
}

export type GameArtVariant = "thumb" | "card" | "hero";

/**
 * One game picture for the whole app. Always reserves its box (aspect 460:215, the Steam header), so nothing shifts when it loads.
 *  - thumb: rows and lists (default 64px wide; pass w={46} for dense rows)
 *  - card: 230px wide tile
 *  - hero: fills its positioned parent and fades to the panel colour at the bottom (`fadeTo` overrides the colour)
 * Missing or failed art shows the initials on a low-alpha tint picked from the title's hash. The image fades in on load.
 * The picture is decorative by default (the title is always beside it); pass `alt` when it is the only label.
 * A box that is taller than wide passes spot="tall", so your cover comes before your banner there (`portraits`: lookups are
 * on, so Steam's tall cover may stand in when you have only a banner).
 */
export function GameArt({ game, variant = "thumb", spot = "wide", portraits, w, alt = "", fadeTo, className = "", style }: { game: ArtGame; variant?: GameArtVariant; spot?: ArtSpot; portraits?: boolean; w?: number; alt?: string; fadeTo?: string; className?: string; style?: CSSProperties }) {
  const kinds = game.artKinds ?? [];
  const kind: ArtKind | null = variant === "hero" ? (kinds.includes("hero") ? "hero" : kinds.includes("header") ? "header" : null) : kinds.includes("header") ? "header" : kinds.includes("hero") ? "hero" : null;
  const art = useArtImages(game, pickArt(game, spot, { kind, portraits }), { alt, backdrop: "art-bg", width: 460, height: 215 });
  const vars: CSSProperties = { ...hueVars(titleHue(game.title)), ...(fadeTo ? ({ "--fade-to": fadeTo } as CSSProperties) : null), ...(w && variant !== "hero" ? { width: w } : null), ...style };
  return (
    <span className={`gart ${variant} ${className}`} style={vars} data-art={art.images ? (kind ?? (variant === "hero" ? "hero" : "header")) : "none"}>
      {art.images ?? <span className="gi" aria-hidden="true">{initials(game.title)}</span>}
    </span>
  );
}
