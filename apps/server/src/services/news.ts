/**
 * A game's latest Steam announcements (no key needed). The text is someone else's: it is cut down to plain text and
 * capped, and a link is kept only when it goes to Steam's own hosts. Held in memory for a while; nothing is stored.
 */
import { todayIn } from "@gt/core";
import { HttpClient } from "../enrich/sources.ts";

export interface NewsItem {
  id: string;
  title: string;
  url: string;
  /** yyyy-mm-dd in the server's time zone. */
  date: string;
  excerpt: string;
}

const MAX_ITEMS = 5;
const TITLE_MAX = 160;
const EXCERPT_MAX = 240;
const TIMEOUT_MS = 6_000;
const OK_MS = 60 * 60_000;
const FAIL_MS = 5 * 60_000;
const CACHE_MAX = 200;

export const steamNewsPage = (appId: number) => `https://store.steampowered.com/news/app/${appId}`;

/** The post's own link when it is https and on a Steam host; otherwise the game's news page. */
export function safeNewsUrl(raw: unknown, appId: number): string {
  if (typeof raw === "string") {
    try {
      const u = new URL(raw);
      const host = u.hostname;
      if (u.protocol === "https:" && !u.username && !u.password && !u.port && (host === "steamstore-a.akamaihd.net" || host === "steamcommunity.com" || host.endsWith(".steampowered.com"))) return u.href;
    } catch {
      // not a link
    }
  }
  return steamNewsPage(appId);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntity(whole: string, name: string): string {
  if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
  const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
}

const BB_TAGS = "b|i|u|s|h[1-6]|p|url|img|list|olist|quote|code|spoiler|strike|noparse|hr|table|tr|th|td|previewyoutube|video|expand|carousel|dynamiclink|color|size|center|c|emoticon";

/** HTML and BBCode to one line of plain text, at most `max` characters (with an ellipsis when cut). */
export function plainText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  const text = raw
    .slice(0, 10_000)
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, decodeEntity)
    // Pictures and videos are only an address between their tags.
    .replace(/\[(img|previewyoutube|video)\b[^\]]*\][^[]*\[\/\1\]/gi, " ")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(<\/\1\s*>|$)/gi, " ")
    .replace(/<\/?[a-z!][^>]*(>|$)/gi, " ")
    .replace(new RegExp(`\\[\\/?(?:\\*|(?:${BB_TAGS})(?![a-z0-9])[^\\]]*)\\]`, "gi"), " ")
    // A tag cut off by the source's length limit.
    .replace(new RegExp(`\\[\\/?(?:${BB_TAGS})(?![a-z0-9])[^\\]]*$`, "i"), " ")
    .replace(/(\{STEAM_CLAN(_LOC)?_IMAGE\}|https?:\/\/)\S*/g, " ")
    .replace(/\s+/g, " ")
    // Control and direction-changing characters.
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Steam's answer as news items. Throws when it isn't the shape Steam sends. */
export function parseNews(body: unknown, appId: number, timeZone: string): NewsItem[] {
  const list = (body as { appnews?: { newsitems?: unknown } } | null)?.appnews?.newsitems;
  if (!Array.isArray(list)) throw new Error("Steam's news answer wasn't understood.");
  const out: NewsItem[] = [];
  for (const raw of list as Record<string, unknown>[]) {
    const title = plainText(raw?.title, TITLE_MAX);
    const at = typeof raw?.date === "number" ? new Date(raw.date * 1000) : null;
    if (!title || !at || Number.isNaN(at.getTime())) continue;
    const id = String(raw.gid ?? `${raw.date}`).slice(0, 40);
    out.push({ id, title, url: safeNewsUrl(raw.url, appId), date: todayIn(timeZone, at), excerpt: plainText(raw.contents, EXCERPT_MAX) });
    if (out.length === MAX_ITEMS) break;
  }
  return out;
}

const client = { http: new HttpClient(undefined, undefined, undefined, TIMEOUT_MS) };
/** Tests swap the client for one with a mocked fetch. */
export const setNewsHttp = (http: HttpClient) => {
  client.http = http;
  cache.clear();
};

/** By Steam app. A failed lookup (null) is remembered too, for less time. */
const cache = new Map<number, { until: number; items: Promise<NewsItem[] | null> }>();

async function load(appId: number, timeZone: string): Promise<NewsItem[]> {
  const url = `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${appId}&count=${MAX_ITEMS}&maxlength=300&feeds=steam_community_announcements`;
  return parseNews(await client.http.json<unknown>(url), appId, timeZone);
}

/** The newest posts for a Steam app, or null when Steam couldn't be reached. */
export function latestNews(appId: number, timeZone: string, now: number): Promise<NewsItem[] | null> {
  const hit = cache.get(appId);
  if (hit && hit.until > now) return hit.items;
  const entry: { until: number; items: Promise<NewsItem[] | null> } = { until: now + OK_MS, items: Promise.resolve(null) };
  entry.items = load(appId, timeZone).catch(() => {
    entry.until = now + FAIL_MS;
    return null;
  });
  cache.delete(appId);
  cache.set(appId, entry);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return entry.items;
}
