import { lazy, Suspense, useEffect } from "react";
import { usePinned } from "../lib/pin.ts";
import { usePlaying, useSettings } from "../lib/queries.ts";
import { CALM_HUE, hueFrom, type RoomHue } from "../lib/room.ts";
import { setRoom } from "../lib/theme.ts";
import { pickHero } from "./playing/order.ts";
import type { PlayingItem } from "./playing/parts.tsx";
import { sampleMood } from "./wrapped/mood.ts";

const Bar = lazy(() => import("./looks/lamplight/Bar.tsx"));

let fadeEnds: ReturnType<typeof setTimeout> | undefined;
/** A new game's colour cross-fades (lamplight.css); nothing else that repaints the room does. */
function fadeRoom(hue: RoomHue) {
  const root = document.documentElement;
  root.classList.add("lamp-fade");
  setRoom(hue);
  clearTimeout(fadeEnds);
  fadeEnds = setTimeout(() => root.classList.remove("lamp-fade"), 900);
}

/** Lamplight: lights the app from the hero game's cover and draws the bottom bar, on every page. Mounted only in that look. */
export function RoomLight() {
  const playing = usePlaying().data;
  const ready = !!useSettings().data; // the pin lives in the settings: wait for it, so the room doesn't change twice
  const pinned = usePinned();
  const game = playing && ready ? pickHero(playing.rows as PlayingItem[], pinned, playing.today)?.game : undefined;
  const loaded = !!playing && ready;
  useEffect(() => {
    if (!loaded) return;
    if (!game) return fadeRoom(CALM_HUE);
    let live = true;
    void sampleMood(game).then((m) => live && fadeRoom(hueFrom(m?.base)));
    return () => {
      live = false;
    };
  }, [loaded, game?.id, game?.artVersion, game?.artKinds?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Suspense fallback={null}>
      <Bar />
    </Suspense>
  );
}
