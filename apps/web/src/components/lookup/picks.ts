import { useCallback, useState } from "react";
import type { Candidate, PickMeta } from "../gamepicker/index.ts";

const KEY = "gt-lookup-picks";

/** Which game was picked for each lookup item (art and details only; the lengths live on the item). Kept in this browser. */
export type Picks = Record<string, PickMeta>;

export const toMeta = (c: Candidate): PickMeta => ({
  igdbId: c.igdbId,
  title: c.title,
  year: c.year,
  platforms: c.platforms,
  genres: c.genres,
  summary: c.summary,
  rating: c.rating,
  coverImageId: c.coverImageId,
  steamAppId: c.steamAppId,
});

export function loadPicks(storage: Pick<Storage, "getItem"> = localStorage): Picks {
  try {
    const raw = JSON.parse(storage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Picks) : {};
  } catch {
    return {};
  }
}

export function usePicks() {
  const [picks, setPicks] = useState<Picks>(() => loadPicks());
  const remember = useCallback((itemId: number, meta: PickMeta) => {
    setPicks((p) => {
      const next = { ...p, [String(itemId)]: meta };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // storage full or blocked: the card just shows initials
      }
      return next;
    });
  }, []);
  return { picks, remember };
}
