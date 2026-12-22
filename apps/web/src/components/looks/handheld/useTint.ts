import { useEffect, useState, type CSSProperties } from "react";
import type { ArtGame } from "../../GameArt.tsx";
import { coverSrc, sampleMood } from "../../wrapped/mood.ts";
import { tintFrom, titleTint } from "./lib.ts";

/** While a cover is being read: the neutral plastic, so a colour never flashes on and off again. */
const NEUTRAL = "#6a7b7d";

/** A game's plastic colour: from its cover, else a steady one from its title. */
export function useTint(game: ArtGame | null | undefined): string {
  const src = game ? coverSrc(game) : null;
  const [read, setRead] = useState<{ src: string; tint: string } | null>(null);
  useEffect(() => {
    if (!game || !src) return;
    let live = true;
    void sampleMood(game).then((m) => live && setRead({ src, tint: m ? tintFrom(m.base) : titleTint(game.title) }));
    return () => {
      live = false;
    };
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!game) return NEUTRAL;
  if (!src) return titleTint(game.title);
  return read?.src === src ? read.tint : NEUTRAL;
}

export const tintVar = (tint: string) => ({ "--tint": tint }) as CSSProperties;

/** A spine or cartridge only shows the small header picture, so its colour is read from that rather than the big hero art. */
export const headerOnly = <T extends ArtGame>(g: T): ArtGame => (g.artKinds?.includes("header") ? { ...g, artKinds: ["header"] } : g);
