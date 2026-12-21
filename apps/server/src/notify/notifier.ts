/**
 * Notifications. Every one is stored in the `notifications` table (the in-app inbox) and also sent to each channel the
 * server is configured for: ntfy (NTFY_URL, optional NTFY_TOKEN) and a Discord webhook (DISCORD_WEBHOOK_URL).
 * The channel URLs and token come only from the environment; they are never logged, stored or returned. A failed send is
 * logged without them and never throws into the caller (the notification is still stored).
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { notifications } from "../db/schema.ts";

export type NotificationKind = "price_drop" | "release" | "test" | "backup" | "stale" | "digest";
/**
 * The inbox table's CHECK constraint (migration 0008) only lists the first four kinds, and new kinds need a migration, so
 * 'stale' and 'digest' are stored under the closest old kind until one widens it. The bell doesn't read the kind.
 */
const STORED_KIND: Record<NotificationKind, "price_drop" | "release" | "test" | "backup"> = {
  price_drop: "price_drop",
  release: "release",
  test: "test",
  backup: "backup",
  stale: "release",
  digest: "test",
};
export type Channel = "ntfy" | "discord";

export interface NotifyInput {
  kind: NotificationKind;
  gameId?: number | null;
  title: string;
  body: string;
  /** An in-app path like /wishlist, or an external https link. */
  url?: string | null;
  /** Text for the push channels' "open" button (ntfy action); the link itself is `url`. */
  actionLabel?: string;
  /** The body is Markdown (a list), so ntfy renders it. */
  markdown?: boolean;
}

export interface NotifyResult {
  id: number;
  sent: Channel[];
  failed: Channel[];
}

export interface StoredNotification {
  id: number;
  kind: NotificationKind;
  gameId: number | null;
  title: string;
  body: string;
  url: string | null;
  createdAt: string;
  readAt: string | null;
  channels: string[];
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface NotifierOptions {
  db: Db;
  ntfyUrl?: string | null;
  ntfyToken?: string | null;
  discordUrl?: string | null;
  /** Public address of the app (https://games.example.com), to make in-app links absolute. */
  appUrl?: string | null;
  /** The app's BASE_PATH, appended to in-app paths. */
  basePath?: string;
  fetch?: FetchLike;
  log?: (msg: string) => void;
  /** Pause before the one retry (ms). */
  retryDelayMs?: number;
}

export const KEEP_NOTIFICATIONS = 200;
const TAGS: Partial<Record<NotificationKind, string>> = { price_drop: "label", release: "video_game", stale: "hourglass_flowing_sand", digest: "bar_chart" };
const USER_AGENT = "GameTracker/1.0 (self-hosted game tracker)";
const TIMEOUT_MS = 10_000;

function parseUrl(v: string | null | undefined): URL | null {
  if (!v) return null;
  try {
    return new URL(v);
  } catch {
    return null;
  }
}

/**
 * Channel settings from the parsed env. An invalid value switches that channel off with a warning that never repeats the value
 * (NTFY_URL: https, or http for a LAN server; DISCORD_WEBHOOK_URL: https only; APP_URL: http or https).
 */
export function notifierConfigFromEnv(
  env: { NTFY_URL?: string; NTFY_TOKEN?: string; DISCORD_WEBHOOK_URL?: string; APP_URL?: string; BASE_PATH?: string },
  warn: (msg: string) => void = () => {},
): Pick<NotifierOptions, "ntfyUrl" | "ntfyToken" | "discordUrl" | "appUrl" | "basePath"> {
  const out: ReturnType<typeof notifierConfigFromEnv> = { basePath: env.BASE_PATH ?? "" };
  if (env.NTFY_URL) {
    const u = parseUrl(env.NTFY_URL);
    if (u && (u.protocol === "https:" || u.protocol === "http:")) {
      out.ntfyUrl = u.toString();
      if (env.NTFY_TOKEN) out.ntfyToken = env.NTFY_TOKEN;
    } else warn("NTFY_URL isn't a valid http(s) address, so ntfy notifications are off.");
  }
  if (env.DISCORD_WEBHOOK_URL) {
    const u = parseUrl(env.DISCORD_WEBHOOK_URL);
    if (u && u.protocol === "https:") out.discordUrl = u.toString();
    else warn("DISCORD_WEBHOOK_URL isn't a valid https address, so Discord notifications are off.");
  }
  if (env.APP_URL) {
    const u = parseUrl(env.APP_URL);
    if (u && (u.protocol === "https:" || u.protocol === "http:")) out.appUrl = u.toString().replace(/\/+$/, "");
    else warn("APP_URL isn't a valid address, so links in notifications stay relative to the app.");
  }
  return out;
}

/** HTTP header values must be Latin-1; ntfy reads RFC 2047 encoded words for anything else. */
const headerText = (s: string) => {
  const one = s.replace(/[\r\n]+/g, " ").trim();
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(one) ? one : `=?UTF-8?B?${Buffer.from(one, "utf8").toString("base64")}?=`;
};

export class Notifier {
  private o: NotifierOptions;
  private fetchImpl: FetchLike;

  constructor(o: NotifierOptions) {
    this.o = o;
    this.fetchImpl = o.fetch ?? fetch;
  }

  /** Which channels are set up. Booleans only; the addresses never leave the server. */
  channels(): { ntfy: boolean; discord: boolean } {
    return { ntfy: !!this.o.ntfyUrl, discord: !!this.o.discordUrl };
  }

  private log(msg: string) {
    this.o.log?.(msg);
  }

  /** An absolute link for the push channels: external links as they are, in-app paths when APP_URL is set. */
  private absoluteUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    if (/^https?:\/\//i.test(url)) return url;
    if (!this.o.appUrl) return null;
    return `${this.o.appUrl.replace(/\/+$/, "")}${this.o.basePath ?? ""}${url.startsWith("/") ? url : `/${url}`}`;
  }

  /** POST once, retrying one time after a timeout, network error or 5xx. 429 and other answers are final. */
  private async post(url: string, init: RequestInit, label: string): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      let status = 0;
      try {
        const headers = new Headers(init.headers);
        headers.set("user-agent", USER_AGENT);
        const res = await this.fetchImpl(url, { ...init, headers, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
        status = res.status;
        await res.body?.cancel().catch(() => {});
        if (res.ok) return true;
      } catch {
        // timeout or network failure: retry once
      }
      if (status !== 0 && status < 500) {
        this.log(`${label} notification not sent (answered ${status}).`);
        return false;
      }
      if (attempt === 0) await new Promise((r) => setTimeout(r, this.o.retryDelayMs ?? 2_000));
      else this.log(`${label} notification not sent (${status ? `answered ${status}` : "couldn't be reached"}).`);
    }
    return false;
  }

  private sendNtfy(n: NotifyInput): Promise<boolean> {
    const headers: Record<string, string> = { Title: headerText(n.title), Tags: TAGS[n.kind] ?? "bell" };
    const click = this.absoluteUrl(n.url);
    if (click) {
      headers.Click = click;
      if (n.actionLabel) headers.Actions = `view, ${n.actionLabel.replace(/[,;]/g, " ")}, ${click}`;
    }
    if (n.markdown) headers.Markdown = "yes";
    if (this.o.ntfyToken) headers.Authorization = `Bearer ${this.o.ntfyToken}`;
    return this.post(this.o.ntfyUrl!, { method: "POST", headers, body: n.body }, "ntfy");
  }

  private sendDiscord(n: NotifyInput): Promise<boolean> {
    const link = this.absoluteUrl(n.url);
    const embed: Record<string, unknown> = { title: n.title.slice(0, 256), description: n.body.slice(0, 2000) };
    if (link) embed.url = link;
    return this.post(
      this.o.discordUrl!,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }) },
      "Discord",
    );
  }

  /** Send to the configured channels, then store it. Never throws. */
  async notify(n: NotifyInput): Promise<NotifyResult> {
    const sent: Channel[] = [];
    const failed: Channel[] = [];
    const jobs: [Channel, Promise<boolean>][] = [];
    if (this.o.ntfyUrl) jobs.push(["ntfy", this.sendNtfy(n)]);
    if (this.o.discordUrl) jobs.push(["discord", this.sendDiscord(n)]);
    for (const [ch, p] of jobs) {
      let ok = false;
      try {
        ok = await p;
      } catch {
        this.log(`${ch} notification failed.`);
      }
      (ok ? sent : failed).push(ch);
    }
    let id = 0;
    try {
      const [row] = await this.o.db
        .insert(notifications)
        .values({ kind: STORED_KIND[n.kind], gameId: n.gameId ?? null, title: n.title, body: n.body, url: n.url ?? null, channels: sent })
        .returning({ id: notifications.id });
      id = row!.id;
      await this.prune();
    } catch (e) {
      this.log(`Couldn't store a notification: ${(e as Error).message}`);
    }
    return { id, sent, failed };
  }

  /** Keep the newest 200: when there are more, the oldest read ones go first (unread ones stay). */
  async prune(): Promise<void> {
    const db = this.o.db;
    const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(notifications);
    const extra = n - KEEP_NOTIFICATIONS;
    if (extra <= 0) return;
    const old = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(isNotNull(notifications.readAt))
      .orderBy(asc(notifications.createdAt), asc(notifications.id))
      .limit(extra);
    if (old.length) await db.delete(notifications).where(inArray(notifications.id, old.map((r) => r.id)));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Inbox reads and writes (used by the routes)

const toStored = (r: typeof notifications.$inferSelect): StoredNotification => ({
  id: r.id,
  kind: r.kind as NotificationKind,
  gameId: r.gameId,
  title: r.title,
  body: r.body,
  url: r.url,
  createdAt: r.createdAt.toISOString(),
  readAt: r.readAt ? r.readAt.toISOString() : null,
  channels: r.channels,
});

/** Newest first (at most 200). `unread` is the number of unread ones overall. */
export async function listNotifications(db: Db, onlyUnread: boolean): Promise<{ items: StoredNotification[]; unread: number }> {
  const rows = await db
    .select()
    .from(notifications)
    .where(onlyUnread ? isNull(notifications.readAt) : undefined)
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(KEEP_NOTIFICATIONS);
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(notifications).where(isNull(notifications.readAt));
  return { items: rows.map(toStored), unread: n };
}

/** Mark one as read (already read stays as it was). Null when it doesn't exist. */
export async function markRead(db: Db, id: number): Promise<StoredNotification | null> {
  await db.update(notifications).set({ readAt: sql`coalesce(${notifications.readAt}, now())` }).where(eq(notifications.id, id));
  const [row] = await db.select().from(notifications).where(eq(notifications.id, id));
  return row ? toStored(row) : null;
}

export async function markAllRead(db: Db): Promise<number> {
  const rows = await db.update(notifications).set({ readAt: new Date() }).where(and(isNull(notifications.readAt))).returning({ id: notifications.id });
  return rows.length;
}
