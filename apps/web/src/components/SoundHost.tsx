import { useEffect } from "react";
import { listenForGestures, loadSounds } from "../lib/sound/cue.ts";
import { useSoundPrefs } from "../lib/sound/prefs.ts";

/** Keeps the app's sounds ready while they are on: audio allowed by clicks and key presses, and the automatic Steam sync watched. */
export function SoundHost() {
  const { on, moments } = useSoundPrefs();
  const watch = on && (moments.ach || moments.rare);
  useEffect(() => listenForGestures(), []);
  // Fetched as soon as sounds are on, so the first one isn't late.
  useEffect(() => {
    if (!on) return;
    let gone = false;
    let stop: (() => void) | undefined;
    void loadSounds()
      .then((s) => {
        if (!gone && watch) stop = s.watchSyncStatus();
      })
      .catch(() => {});
    return () => {
      gone = true;
      stop?.();
    };
  }, [on, watch]);
  return null;
}
