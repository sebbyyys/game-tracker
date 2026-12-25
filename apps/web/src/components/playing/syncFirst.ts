/**
 * Before several games are completed: sync the Steam ones, one at a time, as "Mark complete" syncs one. A sync that fails
 * is counted and nothing more; it never stops the games being completed.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { invalidateData } from "../../lib/optimistic.ts";
import { requestGameSync, useSteamReady } from "../../lib/steam-sync.ts";

type Stop = "skip" | "cancel";

export function useSyncFirst(gameIds: number[]) {
  const qc = useQueryClient();
  const { ready } = useSteamReady();
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  const stop = useRef<((why: Stop) => void) | null>(null);
  // Leaving the page is a cancel: nothing is completed behind your back.
  useEffect(() => () => stop.current?.("cancel"), []);

  /** Null when cancelled; else how many could not be synced. */
  const run = async (): Promise<{ failed: number } | null> => {
    if (!ready || !gameIds.length) return { failed: 0 };
    let why: Stop | null = null;
    const stopped = new Promise<Stop>((done) => {
      stop.current = (w) => done((why = w));
    });
    let failed = 0;
    for (const [i, id] of gameIds.entries()) {
      if (why) break;
      setProgress({ at: i + 1, of: gameIds.length });
      const one = requestGameSync(id).then(
        (r) => r.playtime.state === "failed",
        () => true,
      );
      if ((await Promise.race([one, stopped])) === true) failed++;
    }
    stop.current = null;
    setProgress(null);
    void invalidateData(qc);
    return why === "cancel" ? null : { failed };
  };

  return { progress, run, skip: () => stop.current?.("skip"), cancel: () => stop.current?.("cancel") };
}
