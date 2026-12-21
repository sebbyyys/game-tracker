import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type Mutation } from "./api.ts";
import { toast } from "./undo.ts";

export interface TimeSource { id: number; kind: string; name: string; enabled: boolean; lastReportAt: string | null; linkCount: number }
export interface TimeLink {
  id: number;
  sourceId: number;
  sourceName: string;
  sourceKind: string;
  key: string;
  displayName: string;
  gameId: number | null;
  gameTitle: string | null;
  ignored: boolean;
  pendingMin: number;
  lastSeenAt: string | null;
}
export interface Timer { gameId: number; title: string; startedAt: string }
export interface TimeOverview { sources: TimeSource[]; links: TimeLink[]; timer: Timer | null; minecraftConfigured: boolean; appUrl: string | null }

/** Sources, their keys and the running timer. Every key starts with "data", so any change refreshes it. */
export const useTimeOverview = () => useQuery({ queryKey: ["data", "time"], queryFn: () => api<TimeOverview>("/api/time/sources"), staleTime: 10_000 });
export const useTimer = () => useTimeOverview().data?.timer ?? null;

/** Seconds since `startedAt`, ticking once a second. */
export function useElapsedSec(startedAt: string | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [startedAt]);
  return startedAt ? Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000)) : 0;
}

/** 12:34, or 1:02:03 from an hour on. */
export function clock(sec: number): string {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

/** Start and stop the session timer with a toast (stop offers Undo). */
export function useTimerActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["data"] });
  const start = async (gameId: number, title: string) => {
    try {
      await api("/api/time/timer/start", { method: "POST", json: { gameId } });
      await refresh();
      toast(`Timer started for ${title}.`);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const stop = async () => {
    try {
      const m = await api<Mutation<{ minutes: number; title: string | null; outcome: string }>>("/api/time/timer/stop", { method: "POST" });
      await refresh();
      const r = m.result;
      toast(
        r.minutes === 0 ? "Timer stopped. Under a minute, so nothing was logged." : r.outcome === "none" ? `Timer stopped. ${r.minutes}m wasn't added: ${r.title ?? "that game"} has no run in progress.` : `Logged ${r.minutes}m for ${r.title ?? "the game"}.`,
        m.activityId ? { activityId: m.activityId } : {},
      );
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  return { start, stop };
}
