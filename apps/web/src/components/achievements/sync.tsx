import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { keys, queryOptions, useGames } from "../../lib/queries.ts";
import { playCue, rememberSync } from "../../lib/sound/cue.ts";
import { describeAchievementRun, type AllAchievements } from "../../lib/steam-sync.ts";
import type { SyncStatus } from "../../lib/types.ts";
import { toast } from "../../lib/undo.ts";
import { Button, Icon } from "../ui.tsx";
import { neverRead } from "./achSections.ts";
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

/** Sync every tracked game now, and others played since their last read (skipping ones synced in the last 6 hours, unless you are playing them). */
export function useSyncAll() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  // Counts the runs that left games to be read in the background.
  const [left, setLeft] = useState(0);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api<AllAchievements>("/api/achievements/sync", { method: "POST" });
      // This run is the user's own: the automatic watcher mustn't make its sound a second time.
      if (r.games || !r.stoppedBecause) rememberSync(r.at);
      await invalidateData(qc);
      await qc.invalidateQueries({ queryKey: keys.syncStatus });
      if (r.queued) setLeft((n) => n + 1);
      const { message, tone } = describeAchievementRun(r);
      toast(message, { tone });
      playCue({ synced: r });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, left };
}

const LOOK_EVERY_MS = 30_000;
const LOOK_FOR_MS = 10 * 60_000;

/**
 * While Steam lists are still on their way, fetch the achievements and games again every half minute, so they appear
 * without a reload: for ten minutes at most (a new `round` starts them over), and once more when nothing is left.
 */
function useLookAgain(waiting: boolean, round: number) {
  const qc = useQueryClient();
  const waited = useRef(false);
  useEffect(() => {
    const look = () => {
      void qc.invalidateQueries({ queryKey: ["data", "achievements"] });
      void qc.invalidateQueries({ queryKey: ["data", "games"] });
    };
    if (!waiting) {
      // A list may have landed between the two answers of the last look.
      if (waited.current) look();
      waited.current = false;
      return;
    }
    waited.current = true;
    const until = Date.now() + LOOK_FOR_MS;
    const timer = setInterval(() => {
      look();
      if (Date.now() >= until) clearInterval(timer);
    }, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [qc, waiting, round]);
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
  const games = useGames();
  const s = q.data;
  useLookAgain(!!s?.configured && s.enabled && (s.running || (games.data ?? []).some(neverRead)), all.left);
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
