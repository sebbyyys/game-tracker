/** What the search says in the demo, which only knows the bundled games (see lookup.ts). */
import { setPickerHint } from "../../web/src/components/gamepicker/hint.ts";
import { COVER_ENTRIES } from "./covers-manifest.ts";

/** Listed games that aren't in the seeded tracker, so picking one shows a new game arriving. */
export const TRY_TITLES = ["A Short Hike", "Unpacking", "Vampire Survivors"];

setPickerHint({
  // Every game the demo knows has a bundled picture, so the pictures count them.
  how: `Search by name or paste a Steam link. This demo knows ${COVER_ENTRIES.length} well-known games; the real app looks up any game.`,
  tries: TRY_TITLES,
  lengths: "These are rough, typical lengths that come with the demo. Change any of them if you know better.",
});
