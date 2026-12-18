import { useEffect } from "react";
import type { Settings } from "./types.ts";
import { api, type Mutation } from "./api.ts";
import { keys, queryClient, useSettings } from "./queries.ts";

const OLD_KEY = "gt.playing.pinned";
let migrated = false;

type Cached = Settings & { effectiveStatsYear?: number };

export function getPinned(): number | null {
  return queryClient.getQueryData<Cached>(keys.settings)?.playing.pinnedGameId ?? null;
}

/** Pin a Now playing game to the top section (null clears). Saved in the server settings. */
export function setPinned(id: number | null): void {
  queryClient.setQueryData<Cached>(keys.settings, (s) => (s ? { ...s, playing: { ...s.playing, pinnedGameId: id } } : s));
  api<Mutation<Settings>>("/api/settings", { method: "PUT", json: { playing: { pinnedGameId: id } } }).catch(() => void queryClient.invalidateQueries({ queryKey: keys.settings }));
}

/** One-time move of the old per-browser pin into the server settings. */
function migrateLocal(s: Settings): void {
  if (migrated) return;
  migrated = true;
  try {
    const n = Number(localStorage.getItem(OLD_KEY));
    localStorage.removeItem(OLD_KEY);
    if (s.playing.pinnedGameId == null && Number.isInteger(n) && n > 0) setPinned(n);
  } catch {
    /* storage unavailable */
  }
}

export function usePinned(): number | null {
  const data = useSettings().data;
  useEffect(() => {
    if (data) migrateLocal(data);
  }, [data]);
  return data?.playing.pinnedGameId ?? null;
}

/** Clears the pin once its game is no longer among the Now playing games. Pass undefined while they are still loading. */
export function usePinCleanup(playingGameIds: readonly number[] | undefined): void {
  const pinned = usePinned();
  const gone = pinned != null && playingGameIds != null && !playingGameIds.includes(pinned);
  useEffect(() => {
    if (gone) setPinned(null);
  }, [gone]);
}
