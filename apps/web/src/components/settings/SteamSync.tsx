import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useSettings } from "../../lib/queries.ts";
import { relativeTime, runSteamSync, suggestionKeys, useSteamSyncStatus } from "../../lib/suggestions.ts";
import { ApiError } from "../../lib/api.ts";
import { toast } from "../../lib/undo.ts";
import type { SteamSettings } from "@gt/core";
import "../../styles/suggestions.css";
import { SRow, useSettingsSlice } from "./common.tsx";

type Mode = SteamSettings["playtimeSync"];
type WMode = SteamSettings["wishlistSync"];
const WISHLIST_MODES: [WMode, string][] = [["ask", "Ask before adding"], ["auto", "Add automatically"], ["off", "Off"]];
const MODES: [Mode, string][] = [["ask", "Ask before starting"], ["auto", "Start automatically"], ["off", "Off"]];

/** Automatic play time and wishlist sync: two settings (saved with the page's unsaved-changes bar) and a "Sync now" button. */
export function SteamSync() {
  const qc = useQueryClient();
  const settings = useSettings();
  const saved: SteamSettings = { playtimeSync: "ask", wishlistSync: "ask", ...settings.data?.steam };
  const [mode, setMode] = useState<Mode>(saved.playtimeSync);
  const [wishlist, setWishlist] = useState(saved.wishlistSync);
  useEffect(() => { setMode(saved.playtimeSync); setWishlist(saved.wishlistSync); }, [saved.playtimeSync, saved.wishlistSync]);
  useSettingsSlice("steam-sync", {
    label: "Steam sync",
    dirty: mode !== saved.playtimeSync || wishlist !== saved.wishlistSync,
    reset: () => { setMode(saved.playtimeSync); setWishlist(saved.wishlistSync); },
    patch: () => ({ steam: { playtimeSync: mode, wishlistSync: wishlist } }),
  });

  const status = useSteamSyncStatus(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const syncNow = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await runSteamSync();
      qc.setQueryData(suggestionKeys.sync, s);
      await qc.invalidateQueries({ queryKey: ["data"] });
      toast("Steam sync finished.");
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 503 ? e.message : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const s = status.data;
  return (
    <>
      <SRow title="Play time from Steam" help="Every few hours, new Steam play time is added to games you're playing. When a backlog game gets played, this decides what happens.">
        <div className="seg-ctl lg ss-seg" role="group" aria-label="Play time from Steam" style={{ marginLeft: 0 }}>
          {MODES.map(([v, label]) => (
            <button type="button" key={v} aria-pressed={mode === v} onClick={() => setMode(v)}>{label}</button>
          ))}
        </div>
      </SRow>
      <SRow
        title="New games on my Steam wishlist"
        help="Every few hours the server looks at your Steam wishlist. Ask: new games wait in a list on the Wishlist page until you add or ignore them. Add automatically: they go straight onto your Wishlist, marked From Steam. Nothing is ever removed."
      >
        <div className="seg-ctl lg ss-seg" role="group" aria-label="New games on my Steam wishlist" style={{ marginLeft: 0 }}>
          {WISHLIST_MODES.map(([v, label]) => (
            <button type="button" key={v} aria-pressed={wishlist === v} onClick={() => setWishlist(v)}>{label}</button>
          ))}
        </div>
      </SRow>
      <SRow
        title="Sync status"
        help={
          <span aria-live="polite">
            Play time: {s ? (s.playtime.lastRunAt ? `last synced ${relativeTime(s.playtime.lastRunAt)}` : "not synced yet") : "checking…"}.
            {s?.playtime.lastError ? <> {s.playtime.lastError}</> : null}
            <br />
            Wishlist: {s ? (s.wishlist.lastRunAt ? `last synced ${relativeTime(s.wishlist.lastRunAt)}, ${s.wishlist.added} ${s.wishlist.added === 1 ? "game" : "games"} added` : "not synced yet") : "checking…"}.
            {s?.wishlist.lastError ? <> {s.wishlist.lastError}</> : null}
          </span>
        }
      >
        <button type="button" className="btn" disabled={busy} onClick={() => void syncNow()}>{busy ? "Syncing…" : "Sync now"}</button>
      </SRow>
      {err ? <p className="st-err" role="alert">{err}</p> : null}
    </>
  );
}
