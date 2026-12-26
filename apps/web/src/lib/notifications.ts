import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "./api.ts";

export interface AppNotification {
  id: number;
  kind: "price_drop" | "release" | "test" | "backup" | "stale" | "digest";
  gameId: number | null;
  title: string;
  body: string;
  url: string | null;
  createdAt: string;
  readAt: string | null;
  channels: string[];
}

export interface NotificationList {
  items: AppNotification[];
  unread: number;
}

export interface Channels {
  ntfy: boolean;
  discord: boolean;
  webhook: boolean;
}

export interface UpcomingRelease {
  gameId: number;
  title: string;
  releaseDate: string | null;
  releaseYear: number | null;
  owned: boolean;
  status: string;
}

export interface Releases {
  /** The server's date the lists were made for. */
  today: string;
  items: UpcomingRelease[];
  recent?: UpcomingRelease[];
}

/** How far back "Out recently" looks. */
export const RECENT_DAYS = 30;

/** Not under "data": the badge polls on its own timer, and ordinary edits shouldn't refetch it. */
export const notificationKeys = {
  unread: ["notifications", "unread"] as const,
  all: ["notifications", "all"] as const,
  channels: ["notifications", "channels"] as const,
};
export const upcomingKey = ["data", "releases", "upcoming"] as const;

/** An older server answers 404: treat that as "no such feature" (null) rather than an error. */
async function orNull<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

const FIVE_MIN = 5 * 60_000;

/** Unread count and items, refreshed every 5 minutes and when the window gets focus. */
export const useUnreadNotifications = () =>
  useQuery({
    queryKey: notificationKeys.unread,
    queryFn: () => orNull(() => api<NotificationList>("/api/notifications", { query: { unread: 1 } })),
    refetchInterval: FIVE_MIN,
    refetchOnWindowFocus: true,
    staleTime: 60_000,
    retry: false,
  });

/** Recent notifications (read and unread). Fetched with the bell so the panel opens at its final size (the menu measures itself once). */
export const useAllNotifications = () =>
  useQuery({
    queryKey: notificationKeys.all,
    queryFn: () => orNull(() => api<NotificationList>("/api/notifications")),
    staleTime: 30_000,
    retry: false,
  });

export const useChannels = () =>
  useQuery({
    queryKey: notificationKeys.channels,
    queryFn: () => orNull(() => api<Channels>("/api/notifications/channels")),
    staleTime: 60_000,
    retry: false,
  });

export const useUpcoming = () =>
  useQuery({
    queryKey: upcomingKey,
    queryFn: async () => (await orNull(() => api<{ items: UpcomingRelease[] }>("/api/releases/upcoming")))?.items ?? [],
    retry: false,
  });

/** For the Calendar's Releases view: the upcoming list plus what came out recently. */
export const useReleases = () =>
  useQuery({
    queryKey: [...upcomingKey, "recent"] as const,
    queryFn: () => api<Releases>("/api/releases/upcoming", { query: { recentDays: RECENT_DAYS } }),
  });

/** Whole days from `today` to `date` (both yyyy-mm-dd). */
function daysUntil(date: string, today: string): number {
  const t = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y!, m! - 1, d!);
  };
  return Math.round((t(date) - t(today)) / 86_400_000);
}

/** "in 23 days", "tomorrow", "today"; empty for a date in the past. */
export function countdown(date: string | null | undefined, today: string): string {
  if (!date) return "date not announced";
  const n = daysUntil(date, today);
  if (Number.isNaN(n) || n < 0) return "";
  return n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
}
