import { useCallback, useState, type CSSProperties } from "react";
import { artUrl, hasArt, initials, titleHue, type ArtKind } from "../lib/art.ts";
import { hueVars } from "../lib/nav.ts";
import "../styles/gameart.css";

/** The few Game fields the art needs, so lists can pass a slim row. Without `artKinds` it shows the initials tile. */
export interface ArtGame {
  id: number;
  title: string;
  artVersion?: number;
  artKinds?: readonly ArtKind[];
}

export type GameArtVariant = "thumb" | "card" | "hero";

/**
 * One game picture for the whole app. Always reserves its box (aspect 460:215, the Steam header), so nothing shifts when it loads.
 *  - thumb: rows and lists (default 64px wide; pass w={46} for dense rows)
 *  - card: 230px wide tile
 *  - hero: fills its positioned parent and fades to the panel colour at the bottom (`fadeTo` overrides the colour)
 * Missing or failed art shows the initials on a low-alpha tint picked from the title's hash. The image fades in on load.
 * The picture is decorative by default (the title is always beside it); pass `alt` when it is the only label.
 */
export function GameArt({ game, variant = "thumb", w, alt = "", fadeTo, className = "", style }: { game: ArtGame; variant?: GameArtVariant; w?: number; alt?: string; fadeTo?: string; className?: string; style?: CSSProperties }) {
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const kinds = game.artKinds ?? [];
  const kind: ArtKind | null = variant === "hero" ? (hasArt({ artKinds: kinds as ArtKind[] }, "hero") ? "hero" : kinds.includes("header") ? "header" : null) : kinds.includes("header") ? "header" : kinds.includes("hero") ? "hero" : null;
  const src = kind ? artUrl({ id: game.id, artVersion: game.artVersion ?? 0 }, kind) : null;
  const show = src != null && failed !== src;
  // An image that finished before React attached onLoad never fires it.
  const ref = useCallback(
    (el: HTMLImageElement | null) => {
      if (el?.complete && el.naturalWidth > 0) setLoaded(src);
    },
    [src],
  );
  const vars: CSSProperties = { ...hueVars(titleHue(game.title)), ...(fadeTo ? ({ "--fade-to": fadeTo } as CSSProperties) : null), ...(w && variant !== "hero" ? { width: w } : null), ...style };
  return (
    <span className={`gart ${variant} ${className}`} style={vars} data-art={show ? kind : "none"}>
      {show ? <img ref={ref} key={src} className={loaded === src ? "on" : undefined} src={src} alt={alt} width={460} height={215} loading="lazy" decoding="async" onLoad={() => setLoaded(src)} onError={() => setFailed(src)} /> : <span className="gi" aria-hidden="true">{initials(game.title)}</span>}
    </span>
  );
}
