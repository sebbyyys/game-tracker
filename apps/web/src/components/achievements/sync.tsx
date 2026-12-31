import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { api } from "../../lib/api.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { keys, queryOptions } from "../../lib/queries.ts";
import { playCue, rememberSync } from "../../lib/sound/cue.ts";
import type { SyncStatus } from "../../lib/types.ts";
import { toast } from "../../lib/undo.ts";
import { Button, Icon } from "../ui.tsx";
import "../../styles/achievement-sync.css";

export interface SyncResult {
  gameId: number;
  title: string;
  added: number;
  unlocked: number;
  unlockedRare?: number;
  updated: number;
  total: number;
  unlockedTotal: number;
  skipped: string | null;
}

export const useSyncStatus = () => useQuery(queryOptions.syncStatus());

const rtf = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
/** "3 hours ago", "yesterday", "just now". */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  if (Math.abs(s) < 60) return "just now";
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [u, n] of units) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), u);
  return "just now";
}

/** "in 5 hours" for a future time; null when unknown. */
export function inFuture(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const s = (new Date(iso).getTime() - now) / 1000;
  if (s < 60) return "soon";
  return s >= 3600 ? rtf.format(Math.round(s / 3600), "hour") : rtf.format(Math.round(s / 60), "minute");
}

export function describeSync(r: SyncResult): string {
  if (r.skipped) return r.skipped;
  const parts = [r.added && `${r.added} added`, r.unlocked && `${r.unlocked} unlocked`].filter(Boolean);
  return parts.length ? `Synced ${r.title}: ${parts.join(", ")}.` : `${r.title} is already up to date.`;
}

/** Sync one game from Steam now. Refreshes the data and shows a toast (with Undo when something changed). */
export function useSyncGame() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const sync = async (gameId: number) => {
    setBusy(true);
    try {
      const r = await api<{ result: SyncResult; activityId: number | null }>(`/api/games/${gameId}/achievements/sync`, { method: "POST" });
      await invalidateData(qc);
      toast(describeSync(r.result), { activityId: r.activityId ?? undefined });
      playCue({ synced: r.result });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return { sync, busy };
}

interface RunResult { at: string; games: number; added: number; unlocked: number; unlockedRare?: number; skipped: number; stoppedBecause: string | null }

/** Sync every tracked game now, and others played since their last read (skipping ones synced in the last 6 hours, unless you are playing them). */
export function useSyncAll() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api<RunResult>("/api/achievements/sync", { method: "POST" });
      // This run is the user's own: the automatic watcher mustn't make its sound a second time.
      if (r.games || !r.stoppedBecause) rememberSync(r.at);
      await invalidateData(qc);
      await qc.invalidateQueries({ queryKey: keys.syncStatus });
      const parts = [r.added && `${r.added} added`, r.unlocked && `${r.unlocked} unlocked`].filter(Boolean).join(", ");
      const head = r.games ? `Synced ${r.games} ${r.games === 1 ? "game" : "games"}${parts ? `: ${parts}` : ""}.` : "Everything is up to date.";
      toast(r.stoppedBecause ? `${head} ${r.stoppedBecause}` : head, { tone: r.stoppedBecause && !r.games ? "error" : undefined });
      playCue({ synced: r });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return { run, busy };
}

/** Why syncing can't happen right now, or null when it can. */
export function syncBlocker(s: SyncStatus | undefined): string | null {
  if (!s) return "Checking Steam sync.";
  if (!s.configured) return "Steam isn't set up. Add STEAM_API_KEY and STEAM_ID in Settings.";
  if (!s.enabled) return "Steam sync is off because ENRICH is off.";
  return null;
}

/** One game's "Sync achievements" button with a "Synced 2 minutes ago" note. Disabled with a reason when it can't run. */
export function SyncGameButton({ gameId, steamAppId, syncedAt, size }: { gameId: number; steamAppId: number | null | undefined; syncedAt: string | null | undefined; size?: "sm" }) {
  const status = useSyncStatus();
  const { sync, busy } = useSyncGame();
  const why = syncBlocker(status.data) ?? (steamAppId == null ? "This game isn't linked to a Steam app." : null);
  return (
    <>
      <Button size={size} icon={RefreshCw} className={busy ? "is-busy" : undefined} disabled={busy || why != null} title={why ?? "Read this game's achievements from Steam now"} onClick={() => void sync(gameId)}>
        {busy ? "Syncing" : "Sync achievements"}
      </Button>
      {steamAppId != null && syncedAt ? <span className="muted ao-synced">Synced {ago(syncedAt)}</span> : null}
    </>
  );
}

/** One line under the page title: whether and when achievements sync from Steam. */
export function SyncLine() {
  const q = useSyncStatus();
  const all = useSyncAll();
  const s = q.data;
  if (!s) return null;
  // The demo has no Steam to connect, so it says nothing.
  if (!s.configured && document.documentElement.hasAttribute("data-demo")) return null;
  const why = syncBlocker(s) ?? (s.running ? "A sync is already running." : null);
  const btn = (
    <Button size="sm" icon={RefreshCw} disabled={all.busy || why != null} title={why ?? "Sync every tracked game now, and others you have played since their last sync"} onClick={() => void all.run()}>
      {all.busy ? "Syncing" : "Sync all"}
    </Button>
  );
  let text: string;
  if (!s.configured) {
    return (
      <div className="ach-sync-row">
        <p className="ach-sync-line" role="status">
          <Link to="/settings" hash="steam" className="ach-sync-chip">
            <Icon icon={RefreshCw} />
            Steam sync is off
          </Link>
        </p>
        {btn}
      </div>
    );
  }
  if (!s.enabled) text = "Steam sync is paused because ENRICH is off.";
  else {
    const next = inFuture(s.nextRunAt);
    text = `Syncing ${s.tracked} ${s.tracked === 1 ? "game" : "games"} from Steam, and others after you play them. Last run ${ago(s.lastRunAt)}${next ? `, next ${next}` : ""}.`;
    if (s.lastRun?.stoppedBecause) text += ` The last run stopped early: ${s.lastRun.stoppedBecause}`;
  }
  return (
    <div className="ach-sync-row">
      <p className="ach-sync-line" role="status">
        <Icon icon={RefreshCw} />
        <span>{text}</span>
      </p>
      {btn}
    </div>
  );
}
