/**
 * The sync the "Mark complete" window starts as it opens. It is silent: no message, no sound, and the rest of the screen
 * is only refreshed once the window closes, so the row it was opened from stays where it is until then.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { invalidateData } from "../../lib/optimistic.ts";
import { requestGameSync, useSteamReady, type GameSteamSync } from "../../lib/steam-sync.ts";

export function useFinishSync(game: { id: number; steamAppId?: number | null } | null) {
  const qc = useQueryClient();
  const { ready, loading } = useSteamReady();
  const id = game?.id;
  const linked = game?.steamAppId != null;
  const [state, setState] = useState<{ busy: boolean; result: GameSteamSync | null; error: string | null }>({ busy: false, result: null, error: null });
  const asked = useRef(false);
  const open = useRef(true);
  const stale = useRef(false);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      if (stale.current) void invalidateData(qc);
    };
  }, [qc]);

  const sync = useCallback(() => {
    if (id === undefined) return;
    setState((s) => ({ ...s, busy: true, error: null }));
    requestGameSync(id).then(
      (result) => {
        // Closed already (or finished without waiting): refresh now, there is no later.
        if (!open.current) return void invalidateData(qc);
        stale.current = true;
        setState({ busy: false, result, error: null });
      },
      (e: Error) => {
        if (open.current) setState({ busy: false, result: null, error: e.message });
      },
    );
  }, [id, qc]);

  useEffect(() => {
    if (!linked || !ready || asked.current) return;
    asked.current = true;
    sync();
  }, [linked, ready, sync]);

  /** False: not a Steam game, or no Steam here, and the window is as it always was. */
  const on = linked && (ready || loading);
  const busy = on && (state.busy || (!state.result && !state.error));
  return { on, busy, result: state.result, error: state.error, retry: sync };
}
