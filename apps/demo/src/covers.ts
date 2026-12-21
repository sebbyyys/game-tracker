import { setAchIconUrlResolver, setArtUrlResolver } from "../../web/src/lib/art.ts";
import { BASE } from "../../web/src/lib/api.ts";
import { demoIcons } from "../seed/demo-seed.json";
import { COVER_ENTRIES } from "./covers-manifest.ts";

// Demo games carry their position in the bundled manifest as `artVersion` (set by seed.ts), so a game's pictures are
// found without knowing its numeric id. Anything else (version 0, games added in the demo) has no art and shows initials.
setArtUrlResolver((g, kind) => {
  const entry = COVER_ENTRIES[g.artVersion - 1];
  return `${BASE}/covers/${entry ? entry.slug : "none"}/${kind === "hero" ? "hero" : "header"}.jpg`;
});

// Achievement icons are the demo's own drawings (public/art/ach), picked by name from the seed's `demoIcons`.
const ICONS: Record<string, string> = demoIcons;
setAchIconUrlResolver((a) => `${BASE}/art/ach/${ICONS[a.name] ?? "star"}${a.status === "Unlocked" ? "" : "-locked"}.svg`);
