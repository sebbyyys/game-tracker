import { useEffect, useState, type CSSProperties } from "react";
import { useArtRetry } from "../../../lib/artRetry.ts";
import type { ArtGame } from "../../GameArt.tsx";
import { coverSrc, headerOnly, sampleMood } from "../../wrapped/mood.ts";
import { tintFrom, titleTint } from "./lib.ts";

/** While a cover is being read: the neutral plastic, so a colour never flashes on and off again. */
const NEUTRAL = "#6a7b7d";

/** A game's plastic colour: from its cover, else a steady one from its title. */
export function useTint(game: ArtGame | null | undefined): string {
  const src = game ? coverSrc(game) : null;
  const [read, setRead] = useState<{ src: string; tint: string } | null>(null);
  const retry = useArtRetry(src ? [src] : []);
  const failed = src != null && retry.failed(src);
  useEffect(() => {
    // Not asked for while it is failing; the store says when it is back.
    if (!game || !src || failed) return;
    let live = true;
    void sampleMood(game).then((m) => live && setRead({ src, tint: m ? tintFrom(m.base) : titleTint(game.title) }));
    return () => {
      live = false;
    };
  }, [src, failed]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!game) return NEUTRAL;
  if (!src) return titleTint(game.title);
  if (read?.src === src) return read.tint;
  return failed ? titleTint(game.title) : NEUTRAL;
}

export const tintVar = (tint: string) => ({ "--tint": tint }) as CSSProperties;

/** A spine or cartridge reads its colour from the header picture it shows. */
export { headerOnly };
