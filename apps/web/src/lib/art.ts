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
