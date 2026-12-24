import type { CSSProperties } from "react";
import { artOrder, type ArtFocus, type ArtPrefs, type ArtSlot, type ArtSpot } from "@gt/core";
import { BASE } from "./api.ts";
import type { Achievement, Game } from "./types.ts";

export type ArtKind = Game["artKinds"][number];

/** Same-origin URL of a cached image; `v` busts the cache when the art changes. */
export const artUrl = (g: Pick<Game, "id" | "artVersion">, kind: ArtKind) => artUrlResolver(g, kind);

type ArtUrlResolver = (g: Pick<Game, "id" | "artVersion">, kind: ArtKind) => string;
let artUrlResolver: ArtUrlResolver = (g, kind) => `${BASE}/api/games/${g.id}/art/${kind}?v=${g.artVersion}`;

/** Lets the browser demo (apps/demo) point art at its bundled files. The app itself never calls this. */
export const setArtUrlResolver = (fn: ArtUrlResolver) => void (artUrlResolver = fn);

/** Same-origin URL of an achievement's icon: colour when unlocked, grey when locked. */
export const achIconUrl = (a: AchIconRef) => achIconUrlResolver(a);

type AchIconRef = Pick<Achievement, "id" | "name" | "status">;
let achIconUrlResolver: (a: AchIconRef) => string = (a) => `${BASE}/api/achievements/${a.id}/icon${a.status === "Unlocked" ? "" : "?gray=1"}`;

/** The same for achievement icons: the demo draws its own. */
export const setAchIconUrlResolver = (fn: (a: AchIconRef) => string) => void (achIconUrlResolver = fn);

/** A Steam game's picture in search results, fetched by the server. Null: there is none of that kind. */
export const steamPicUrl = (appId: number, kind: SteamPic) => steamPicUrlResolver(appId, kind);

type SteamPic = "cover" | "header";
let steamPicUrlResolver: (appId: number, kind: SteamPic) => string | null = (appId, kind) => `${BASE}/api/gameinfo/steam-${kind}/${appId}`;

/** And for those: the demo has a bundled header per game it knows (an <img> skips its in-browser server). */
export const setSteamPicUrlResolver = (fn: typeof steamPicUrlResolver) => void (steamPicUrlResolver = fn);

/** The Game fields that decide which picture a spot shows. */
export interface PickableArt {
  id: number;
  artVersion?: number;
  artKinds?: readonly ArtKind[];
  artPrefs?: ArtPrefs | null;
  steamAppId?: number | null;
}

/** What it takes to draw a game's art, out of a fuller row. */
export const artFields = (g: Omit<PickableArt, "id"> | undefined): Omit<PickableArt, "id"> => ({ artVersion: g?.artVersion, artKinds: g?.artKinds, artPrefs: g?.artPrefs, steamAppId: g?.steamAppId });

export interface ArtCandidate {
  src: string;
  /** Whose framing applies; null: the loaded picture's shape decides. */
  slot: ArtSlot | null;
  /** May not exist (Steam's tall cover): the next one shows until it has arrived. */
  soft?: boolean;
}

/** Your own cover (tall) or banner (wide). */
export const ownArtUrl = (g: Pick<PickableArt, "id" | "artVersion">, slot: ArtSlot) => `${BASE}/api/games/${g.id}/art/custom?slot=${slot}&v=${g.artVersion ?? 0}`;
/** Steam's 600x900 cover, when it has one. Only ask when lookups are on. */
export const steamTallUrl = (appId: number) => `${BASE}/api/gameinfo/steam-cover/${appId}`;

/**
 * The pictures for one spot, best first: the one place that chooses between your cover, your banner and fetched art.
 * A game without pictures of its own has just the cached `kind`, as ever. `portraits`: lookups are on, so Steam's tall
 * cover may be asked for. A picture that fails to load gives way to the next.
 */
export function pickArt(g: PickableArt, spot: ArtSpot, { kind, portraits = false }: { kind?: ArtKind | null; portraits?: boolean } = {}): ArtCandidate[] {
  const at = { id: g.id, artVersion: g.artVersion ?? 0 };
  const fallback = kind !== undefined ? kind : g.artKinds?.includes("header") ? "header" : g.artKinds?.includes("hero") ? "hero" : null;
  const prefs = g.artPrefs;
  if (!prefs?.cover && !prefs?.banner) return fallback ? [{ src: artUrl(at, fallback), slot: null }] : [];
  const fetched = (shape: ArtSpot): ArtCandidate[] => {
    if (!prefs.fetched.includes(shape)) return [];
    const url = artUrl(at, fallback ?? "header");
    // The demo's addresses are plain files; only the server's can be asked for a shape.
    return [{ src: url.includes("?v=") ? `${url}&fetched=${shape}` : url, slot: shape === "wide" ? "banner" : "cover" }];
  };
  const steam: ArtCandidate[] = portraits && g.steamAppId != null ? [{ src: steamTallUrl(g.steamAppId), slot: "cover", soft: true }] : [];
  const tall = [...fetched("tall"), ...steam];
  const sources = {
    cover: [{ src: ownArtUrl(at, "cover"), slot: "cover" as const }],
    banner: [{ src: ownArtUrl(at, "banner"), slot: "banner" as const }],
    "fetched-tall": tall,
    "fetched-wide": fetched("wide"),
  };
  const order = artOrder(spot, { cover: prefs.cover, banner: prefs.banner, fetchedTall: tall.length > 0, fetchedWide: prefs.fetched.includes("wide") });
  // Last: whatever the server has, should a file have gone missing.
  return [...order.flatMap((s) => sources[s]), ...(fallback ? [{ src: artUrl(at, fallback), slot: null }] : [])];
}

export const focusOf = (g: PickableArt, slot: ArtSlot): ArtFocus | null => (slot === "cover" ? g.artPrefs?.coverFocus : g.artPrefs?.bannerFocus) ?? null;

/** Your framing as image styles. Nothing without one, so each spot keeps the framing it was designed with. */
export function focusStyle(f: ArtFocus | null | undefined): CSSProperties | undefined {
  if (!f) return undefined;
  if (f.fit === "whole") return { objectFit: "contain", objectPosition: "50% 50%" };
  const at = `${f.x}% ${f.y}%`;
  return { objectPosition: at, ...(f.zoom > 1 ? { scale: String(f.zoom), transformOrigin: at } : null) };
}

export const hasArt = (g: Pick<Game, "artKinds">, kind: ArtKind) => g.artKinds.includes(kind);

/** The server has not finished looking this game up. */
export const artLookingUp = (g: Pick<Game, "artStatus">) => g.artStatus == null || g.artStatus === "pending";

const ART_HUES = ["backlog", "play", "done", "goal", "lookup"] as const;

/** A stable hue from the title, so a game without art always gets the same colour. */
export function titleHue(title: string): (typeof ART_HUES)[number] {
  let h = 2166136261;
  for (let i = 0; i < title.length; i++) h = Math.imul(h ^ title.charCodeAt(i), 16777619);
  return ART_HUES[(h >>> 0) % ART_HUES.length]!;
}

/** Up to two initials: "Hollow Knight" gives HK, "Hades II" gives HI. */
export function initials(title: string): string {
  const words = title.split(/[\s:–—-]+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const first = (w: string) => w.match(/[\p{L}\p{N}]/u)?.[0] ?? "";
  if (words.length === 0) return "?";
  if (words.length === 1) return [...words[0]!.replace(/[^\p{L}\p{N}]/gu, "")].slice(0, 2).join("").toUpperCase() || "?";
  return (first(words[0]!) + first(words[1]!)).toUpperCase();
}

/** Accepts "367520" or a store link like https://store.steampowered.com/app/367520/Hollow_Knight/. Null when it is neither. */
export function parseSteamApp(input: string): number | null {
  const s = input.trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  const m = /^(?:https?:\/\/)?(?:store\.steampowered\.com|steamcommunity\.com)\/app\/(\d+)(?:[/?#]|$)/i.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 && Number.isSafeInteger(n) ? n : null;
}
