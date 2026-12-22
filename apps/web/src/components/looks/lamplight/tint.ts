import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { hueFrom, roomVars } from "../../../lib/room.ts";
import { useTheme } from "../../../lib/theme.ts";
import type { ArtGame } from "../../GameArt.tsx";
import { sampleMood } from "../../wrapped/mood.ts";

/** The room's colours turned to one game's cover: a sleeve lit by its own art. */
export function useSleeveTint(game: ArtGame | undefined): CSSProperties {
  const theme = useTheme();
  const [base, setBase] = useState<string | null>(null);
  useEffect(() => {
    if (!game) return;
    let live = true;
    void sampleMood(game).then((m) => live && setBase(m?.base ?? null));
    return () => {
      live = false;
    };
  }, [game?.id, game?.artVersion, game?.artKinds?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => roomVars(hueFrom(base), theme) as CSSProperties, [base, theme]);
}
