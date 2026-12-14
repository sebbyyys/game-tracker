/** A short key for a platform name, so "PC (Microsoft Windows)" and "Windows" compare equal. */
export function platformKey(name: string): string {
  const n = name.trim().toLowerCase();
  if (/windows|^pc$|^pc\b/.test(n)) return "windows";
  if (/linux|steamos|steam deck/.test(n)) return "linux";
  if (/^mac|macos|os x/.test(n)) return "mac";
  if (/playstation 5|^ps5$/.test(n)) return "ps5";
  if (/playstation 4|^ps4$/.test(n)) return "ps4";
  if (/playstation 3|^ps3$/.test(n)) return "ps3";
  if (/playstation 2|^ps2$/.test(n)) return "ps2";
  if (/playstation portable|^psp$/.test(n)) return "psp";
  if (/vita/.test(n)) return "vita";
  if (/^playstation$|^ps1$|^psx$|^ps one$/.test(n)) return "ps1";
  if (/xbox series/.test(n)) return "xbox series";
  if (/xbox one/.test(n)) return "xbox one";
  if (/xbox 360/.test(n)) return "xbox 360";
  if (/^xbox$|^original xbox$/.test(n)) return "xbox";
  if (/switch 2/.test(n)) return "switch 2";
  if (/switch/.test(n)) return "switch";
  if (/^(android|ios|mobile)$|iphone|ipad/.test(n)) return "mobile";
  return n.replace(/[^a-z0-9]+/g, " ").trim();
}

/** The first of the user's own platforms (Settings order) that the game is on, or "" when none match. */
export function matchPlatform(gamePlatforms: string[], mine: string[]): string {
  const keys = new Set(gamePlatforms.map(platformKey));
  return mine.find((p) => keys.has(platformKey(p))) ?? "";
}
