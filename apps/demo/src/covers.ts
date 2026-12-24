import { setAchIconUrlResolver, setArtUrlResolver, setSteamPicUrlResolver } from "../../web/src/lib/art.ts";
import { BASE } from "../../web/src/lib/api.ts";
import { demoIcons } from "../seed/demo-seed.json";
import { COVER_ENTRIES } from "./covers-manifest.ts";

// Demo games carry their position in the bundled manifest as `artVersion` (set by seed.ts), so a game's pictures are
// found without knowing its numeric id. Anything else (version 0: a game added by hand) has no art and shows initials.
setArtUrlResolver((g, kind) => {
  const entry = COVER_ENTRIES[g.artVersion - 1];
  return `${BASE}/covers/${entry ? entry.slug : "none"}/${kind === "hero" ? "hero" : "header"}.jpg`;
});

// Search results: the bundled header of a listed game (there is no tall cover).
setSteamPicUrlResolver((appId, kind) => {
  const entry = kind === "header" ? COVER_ENTRIES.find((e) => e.appId === appId) : undefined;
  return entry ? `${BASE}/covers/${entry.slug}/header.jpg` : null;
});

// Achievement icons are the demo's own drawings (public/art/ach), picked by name from the seed's `demoIcons`.
const ICONS: Record<string, string> = demoIcons;
setAchIconUrlResolver((a) => `${BASE}/art/ach/${ICONS[a.name] ?? "star"}${a.status === "Unlocked" ? "" : "-locked"}.svg`);
