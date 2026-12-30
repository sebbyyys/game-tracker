import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useArtRetry } from "../../lib/artRetry.ts";
import { artTint, tintVars } from "../../lib/artTint.ts";
import { useStyle, useTheme } from "../../lib/theme.ts";
import type { ArtGame } from "../GameArt.tsx";
import { coverSrc, headerOnly, sampleMood } from "../wrapped/mood.ts";
import "../../styles/art-tint.css";

const KEY = "gt-art-tint";
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const readOn = (): boolean => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

/** Settings' switch, remembered in this browser. On unless turned off. */
export function setArtTintOn(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {}
  listeners.forEach((l) => l());
}
export const useArtTintOn = () => useSyncExternalStore(subscribe, readOn);

/** Colours already read this visit, so a card that comes back has its colour at once. */
const seen = new Map<string, string | null>();

/** The average colour of a game's art; null while it is being read, or without art. */
function useArtColour(game: ArtGame | null): string | null {
  const art = game ? headerOnly(game) : null;
  const src = art ? coverSrc(art) : null;
  const [read, setRead] = useState<{ src: string; base: string | null } | null>(null);
  const retry = useArtRetry(src ? [src] : []);
  const failed = src != null && retry.failed(src);
  useEffect(() => {
    if (!art || !src || seen.has(src) || failed) return;
    let live = true;
    void sampleMood(art).then((m) => {
      // A picture that didn't load is read again once it is back.
      if (m) seen.set(src, m.base);
      if (live) setRead({ src, base: m?.base ?? null });
    });
    return () => {
      live = false;
    };
  }, [src, failed]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!src) return null;
  return seen.get(src) ?? (read?.src === src ? read.base : null);
}

/**
 * Props to spread on a game's card in Classic and Midnight: its art's colour in the background, edge and glow
 * (styles/art-tint.css). Nothing in the other looks, with the switch off, or while there is no colour to show.
 */
export function useArtTint(game: ArtGame | null | undefined): { "data-tint"?: ""; style?: CSSProperties } {
  const style = useStyle();
  const theme = useTheme();
  const on = useArtTintOn();
  const look = style === "classic" || style === "midnight" ? style : null;
  const base = useArtColour(on && look && game ? game : null);
  const tint = look ? artTint(base, theme, look) : null;
  return tint ? { "data-tint": "", style: tintVars(tint) as CSSProperties } : {};
}
