/**
 * Platform names are free text on a game. These helpers give each one a stable key (so "PS5" and "PlayStation 5" are the
 * same platform), name the built-in icon family it belongs to, and make a short monogram for anything unknown.
 */

/** Lower-case, trimmed, with runs of spaces collapsed. */
export function normalizePlatformName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Canonical key to the names (already normalised) that mean the same platform. */
const ALIASES: Record<string, string[]> = {
  pc: ["pc", "windows", "win", "pc windows", "windows pc", "microsoft windows", "pc (microsoft windows)", "pc (windows)", "win32"],
  steam: ["steam"],
  "steam deck": ["steam deck", "steamdeck"],
  epic: ["epic", "epic games", "epic games store", "egs"],
  gog: ["gog", "gog galaxy", "gog.com"],
  "playstation 5": ["ps5", "playstation 5", "playstation5"],
  "playstation 4": ["ps4", "playstation 4", "playstation4"],
  "playstation 3": ["ps3", "playstation 3", "playstation3"],
  "playstation 2": ["ps2", "playstation 2", "playstation2"],
  playstation: ["ps1", "psx", "ps one", "playstation", "playstation 1"],
  psp: ["psp", "playstation portable"],
  "ps vita": ["vita", "ps vita", "playstation vita"],
  "xbox series": ["xbox series", "xbox series x", "xbox series s", "xbox series x/s", "xbox series x|s", "xbox series s/x", "xsx"],
  "xbox one": ["xbox one", "xbone", "xb1"],
  "xbox 360": ["xbox 360", "x360"],
  xbox: ["xbox", "original xbox"],
  "switch 2": ["switch 2", "nintendo switch 2", "ns2"],
  switch: ["switch", "nintendo switch", "ns"],
  ios: ["ios", "iphone", "ipad", "iphone/ipad", "apple ios"],
  android: ["android"],
  macos: ["macos", "mac", "mac os", "mac os x", "os x", "osx"],
  linux: ["linux", "steamos", "ubuntu"],
  "battle.net": ["battle.net", "battlenet", "battle net", "blizzard"],
  "ea app": ["ea app", "ea", "origin", "ea desktop"],
  "ubisoft connect": ["ubisoft connect", "uplay", "ubisoft", "ubisoft+"],
  "itch.io": ["itch.io", "itch", "itchio"],
  "game pass": ["game pass", "xbox game pass", "pc game pass", "gamepass"],
};

const LOOKUP = new Map<string, string>();
for (const [key, names] of Object.entries(ALIASES)) for (const n of names) LOOKUP.set(n, key);

/** The key a platform's icon is stored and looked up under. Unknown names keep their normalised text. */
export function platformIconKey(name: string): string {
  const n = normalizePlatformName(name);
  return LOOKUP.get(n) ?? n;
}

/** The built-in icon families. */
export type AutoIcon =
  | "windows" | "steam" | "steamdeck" | "epic" | "gog" | "playstation" | "xbox" | "switch" | "ios" | "android"
  | "macos" | "linux" | "battlenet" | "ea" | "ubisoft" | "itch" | "gamepass";

const FAMILY: Record<string, AutoIcon> = {
  pc: "windows",
  steam: "steam",
  "steam deck": "steamdeck",
  epic: "epic",
  gog: "gog",
  "playstation 5": "playstation",
  "playstation 4": "playstation",
  "playstation 3": "playstation",
  "playstation 2": "playstation",
  playstation: "playstation",
  psp: "playstation",
  "ps vita": "playstation",
  "xbox series": "xbox",
  "xbox one": "xbox",
  "xbox 360": "xbox",
  xbox: "xbox",
  "switch 2": "switch",
  switch: "switch",
  ios: "ios",
  android: "android",
  macos: "macos",
  linux: "linux",
  "battle.net": "battlenet",
  "ea app": "ea",
  "ubisoft connect": "ubisoft",
  "itch.io": "itch",
  "game pass": "gamepass",
};

/** Which built-in icon a platform gets, or null when it has none (it then gets a monogram). */
export function autoIconFor(name: string): AutoIcon | null {
  return FAMILY[platformIconKey(name)] ?? null;
}

/** One or two letters for a platform with no icon: initials of the first two words, or the first two letters of one word. */
export function platformMonogram(name: string): string {
  const words = name.trim().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? Array.from(words[0]!).slice(0, 2) : [Array.from(words[0]!)[0]!, Array.from(words[1]!)[0]!];
  return letters.join("").toUpperCase();
}
