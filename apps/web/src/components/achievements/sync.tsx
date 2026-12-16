import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { api } from "../../lib/api.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { toast } from "../../lib/undo.ts";
import { Icon } from "../ui.tsx";
import "../../styles/achievement-sync.css";

export interface SyncStatus {
  configured: boolean;
  enabled: boolean;
  running: boolean;
  lastRunAt: string | null;
  lastRun: { at: string; games: number; added: number; unlocked: number; skipped: number; stoppedBecause: string | null } | null;
  nextRunAt: string | null;
  tracked: number;
}

export interface SyncResult {
  gameId: number;
  title: string;
  added: number;
  unlocked: number;
  updated: number;
  total: number;
  unlockedTotal: number;
  skipped: string | null;
}

export const useSyncStatus = () =>
  useQuery({ queryKey: ["data", "achievements", "sync-status"] as const, queryFn: () => api<SyncStatus>("/api/achievements/sync/status"), staleTime: 60_000 });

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
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return { sync, busy };
}

/** One line under the page title: whether and when achievements sync from Steam. */
export function SyncLine() {
  const q = useSyncStatus();
  const s = q.data;
  if (!s) return null;
  let text: string;
  if (!s.configured) {
    // The demo has no Steam to connect, so it says nothing.
    if (document.documentElement.hasAttribute("data-demo")) return null;
    return (
      <p className="ach-sync-line" role="status">
        <Link to="/settings" hash="steam" className="ach-sync-chip">
          <Icon icon={RefreshCw} />
          Steam sync is off
        </Link>
      </p>
    );
  }
  if (!s.enabled) text = "Steam sync is paused because ENRICH is off.";
  else {
    const next = inFuture(s.nextRunAt);
    text = `Syncing ${s.tracked} ${s.tracked === 1 ? "game" : "games"} from Steam. Last run ${ago(s.lastRunAt)}${next ? `, next ${next}` : ""}.`;
    if (s.lastRun?.stoppedBecause) text += ` The last run stopped early: ${s.lastRun.stoppedBecause}`;
  }
  return (
    <p className="ach-sync-line" role="status">
      <Icon icon={RefreshCw} />
      <span>{text}</span>
    </p>
  );
}
