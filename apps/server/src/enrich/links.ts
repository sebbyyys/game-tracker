/**
 * Pasted game links. Parsing is purely local: the user's URL is never fetched and no third-party page is scraped.
 * A link gives either an id (Steam app, IGDB slug, Wikipedia title) that the route looks up through the usual
 * sources, or a store slug that is turned into words and searched like a typed title.
 */

export type ParsedLink =
  | { kind: "steam"; appId: number }
  | { kind: "igdb"; slug: string }
  | { kind: "wikipedia"; title: string }
  | { kind: "slug"; slug: string; words: string };

export class LinkError extends Error {}

const MAX_LENGTH = 2000;
const NOT_A_LINK = "That doesn't look like a web link. Paste the full address, starting with https://.";
const NOT_SUPPORTED = "I can't read that link. Links from Steam, IGDB, GOG, Epic, Loaded, GG.deals, IsThereAnyDeal, Backloggd, Xbox and Wikipedia work; for anything else, search by name.";
const ID_ONLY = "That site's links only contain a number, not the game's name. Search by name instead.";

/** Trailing words that describe the edition, platform or region of a key listing, not the game. */
const TRAILING = new Set([
  "pc", "steam", "key", "keys", "global", "eu", "uk", "us", "row", "europe", "worldwide", "cd", "digital", "download", "code", "gift", "card",
  "epic", "gog", "mac", "linux", "ps4", "ps5", "xbox", "switch", "windows", "edition", "standard", "deluxe", "gold", "ultimate", "premium", "complete",
  "definitive", "goty", "launcher", "account", "dlc",
]);

/** "elden-ring-pc-steam-key-global" → "elden ring". Never returns an empty string for a non-empty slug. */
export function slugToWords(slug: string): string {
  let text = "";
  try {
    text = decodeURIComponent(slug);
  } catch {
    text = slug;
  }
  const all = text.toLowerCase().split(/[-_+\s]+/).filter(Boolean);
  const words = [...all];
  while (words.length > 1 && TRAILING.has(words[words.length - 1]!)) words.pop();
  // "game of the year" is an edition too.
  const tail = words.slice(-4).join(" ");
  if (tail === "game of the year" && words.length > 4) words.splice(-4);
  const out = (words.length ? words : all).join(" ").trim();
  return out;
}

const hostOk = (h: string) => h.includes(".") && !/^[\d.]+$/.test(h) && !h.includes(":") && !h.startsWith("[") && !/\.(local|localhost|internal|lan|home|test|invalid)$/.test(h);

const SLUG = /^[a-z0-9][a-z0-9_.'%+-]{0,150}$/i;

/** Segments after `marker`, e.g. ["en", "game", "hades"] with "game" gives "hades". */
function after(segs: string[], marker: string): string | null {
  const i = segs.indexOf(marker);
  const s = i >= 0 ? segs[i + 1] : undefined;
  return s && SLUG.test(s) ? s : null;
}

/** Throws a LinkError (with a plain message) for anything that isn't a readable game link. */
export function parseLink(raw: string): ParsedLink {
  const text = raw.trim();
  if (!text || text.length > MAX_LENGTH) throw new LinkError(NOT_A_LINK);
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new LinkError(NOT_A_LINK);
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) throw new LinkError(NOT_A_LINK);
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (!hostOk(host)) throw new LinkError(NOT_SUPPORTED);
  const segs = u.pathname.split("/").filter(Boolean);
  const slug = (s: string | null): ParsedLink => {
    if (!s) throw new LinkError(NOT_SUPPORTED);
    const words = slugToWords(s);
    if (!words) throw new LinkError(NOT_SUPPORTED);
    return { kind: "slug", slug: s, words };
  };
  const steamId = (s: string | undefined): ParsedLink => {
    if (!s || !/^\d{1,10}$/.test(s) || Number(s) <= 0) throw new LinkError(NOT_SUPPORTED);
    return { kind: "steam", appId: Number(s) };
  };

  switch (host) {
    case "store.steampowered.com":
    case "steamcommunity.com":
      return steamId(segs[0] === "app" ? segs[1] : segs[0] === "agecheck" && segs[1] === "app" ? segs[2] : undefined);
    case "s.team":
      return steamId(segs[0] === "a" ? segs[1] : undefined);
    case "igdb.com": {
      const s = after(segs, "games");
      if (!s || !/^[a-z0-9-]+$/i.test(s)) throw new LinkError(NOT_SUPPORTED);
      return { kind: "igdb", slug: s.toLowerCase() };
    }
    case "en.wikipedia.org": {
      if (segs[0] !== "wiki" || !segs[1]) throw new LinkError(NOT_SUPPORTED);
      let title = segs[1];
      try {
        title = decodeURIComponent(title);
      } catch {
        throw new LinkError(NOT_SUPPORTED);
      }
      title = title.replace(/_/g, " ").trim();
      if (!title || title.length > 200 || /^(special|talk|file|category|template|help|wikipedia|user):/i.test(title)) throw new LinkError(NOT_SUPPORTED);
      return { kind: "wikipedia", title };
    }
    case "gog.com":
      return slug(after(segs, "game"));
    case "store.epicgames.com":
      return slug(after(segs, "p"));
    case "loaded.com":
    case "cdkeys.com":
      return slug(segs.length === 1 && segs[0] !== "games" ? (SLUG.test(segs[0]!) ? segs[0]!.replace(/\.html?$/i, "") : null) : null);
    case "gg.deals":
    case "isthereanydeal.com":
      return slug(after(segs, "game"));
    case "backloggd.com":
      return slug(after(segs, "games"));
    case "xbox.com":
      return slug(after(segs, "store"));
    case "howlongtobeat.com":
    case "store.playstation.com":
      throw new LinkError(ID_ONLY);
    default:
      throw new LinkError(NOT_SUPPORTED);
  }
}

/** The first http(s) address inside shared text ("Look at this https://… !"), or null. */
export function firstUrl(text: string): string | null {
  const m = /https?:\/\/[^\s<>"']+/i.exec(text);
  return m ? m[0].replace(/[).,;!?]+$/, "") : null;
}
