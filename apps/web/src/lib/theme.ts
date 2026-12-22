import { useSyncExternalStore } from "react";
import { parseHex } from "./accent.ts";
import { LOOK_VAR_NAMES, buildLook, colourKey, normalizeLook, type LookPrefs, type LookStored } from "./lookColours.ts";
import { DEFAULT_STYLE, isStyle, lookOf, type Style } from "./looks.ts";
import { readRoom, writeRoom, type RoomHue } from "./room.ts";

export type Theme = "dark" | "light";
export { DEFAULT_STYLE, type Style };
const listeners = new Set<() => void>();
const read = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
const readStyle = (): Style => {
  const s = document.documentElement.dataset.style;
  return isStyle(s) ? s : DEFAULT_STYLE;
};

/** Browser-chrome colour: the look's own, or the painted room or shell when the picks change it. */
function paintMeta() {
  const painted = document.documentElement.style.getPropertyValue("--room") || document.documentElement.style.getPropertyValue("--shell");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", painted || lookOf(readStyle()).themeColor[read()]);
}

export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  paint();
  try {
    localStorage.setItem("gt-theme", t);
  } catch {}
  listeners.forEach((l) => l());
}

export function setStyle(s: Style) {
  document.documentElement.dataset.style = s;
  paint();
  try {
    localStorage.setItem("gt-style", s);
  } catch {}
  listeners.forEach((l) => l());
}

export function useStyle(): Style {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, readStyle);
}

export const toggleTheme = () => setTheme(read() === "dark" ? "light" : "dark");

export function useTheme(): Theme {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, read);
}

/** Sidebar collapsed to the icon rail (persisted). */
const railListeners = new Set<() => void>();
const readRail = () => document.documentElement.classList.contains("rail");
export function setRail(on: boolean) {
  document.documentElement.classList.toggle("rail", on);
  try {
    localStorage.setItem("gt-rail", on ? "1" : "0");
  } catch {}
  railListeners.forEach((l) => l());
}
export function useRail(): boolean {
  return useSyncExternalStore((l) => {
    railListeners.add(l);
    return () => railListeners.delete(l);
  }, readRail);
}

/**
 * Each look's own colours (see lib/lookColours.ts), stored per browser as JSON: the picks plus the finished CSS
 * variables for both themes, so public/boot.js can paint them before the app loads. Classic never gets any.
 */
const colourListeners = new Set<() => void>();
const subscribeColours = (l: () => void) => {
  colourListeners.add(l);
  return () => colourListeners.delete(l);
};
const readRaw = (look: Style): string | null => {
  try {
    return localStorage.getItem(colourKey(look));
  } catch {
    return null;
  }
};
function parseStored(raw: string | null): LookStored | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as LookStored;
    return o && typeof o === "object" ? o : null;
  } catch {
    return null;
  }
}
/** The picks as stored (stable object between changes, for useSyncExternalStore). */
const snaps = new Map<Style, { raw: string | null; prefs: LookPrefs }>();
export function readLookPrefs(look: Style): LookPrefs {
  const raw = readRaw(look);
  const hit = snaps.get(look);
  if (hit && hit.raw === raw) return hit.prefs;
  const { v: _v, ...p } = parseStored(raw) ?? {};
  const prefs = normalizeLook(look, p);
  snaps.set(look, { raw, prefs });
  return prefs;
}

/** Puts the current look's variables on <html> (and Lamplight's `data-glow`), then matches the browser chrome. */
export function paint() {
  const root = document.documentElement;
  const look = readStyle();
  for (const n of LOOK_VAR_NAMES) root.style.removeProperty(n);
  delete root.dataset.glow;
  if (look !== "classic") {
    const prefs = readLookPrefs(look);
    if (look === "lamplight") root.dataset.glow = prefs.glow ?? "full";
    const follows = look === "lamplight" && prefs.mode !== "own";
    const vars = (follows ? readRoom()?.v[read()] : buildLook(look, prefs)?.v?.[read()]) ?? {};
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  }
  paintMeta();
}

export function setLookPrefs(look: Style, p: LookPrefs) {
  const stored = buildLook(look, p);
  try {
    if (stored) localStorage.setItem(colourKey(look), JSON.stringify(stored));
    else localStorage.removeItem(colourKey(look));
  } catch {}
  paint();
  colourListeners.forEach((l) => l());
}

export function useLookPrefs(look: Style): LookPrefs {
  return useSyncExternalStore(subscribeColours, () => readLookPrefs(look));
}

/** Lamplight follows the game: remember its hue and repaint (called by components/RoomLight.tsx). */
export function setRoom(hue: RoomHue) {
  writeRoom(hue);
  paint();
}

/** On load: `?accent=hex` sets Midnight's accent (like ?style), and variables missing from storage are rebuilt. */
function initColours() {
  try {
    const q = new URLSearchParams(location.search).get("accent");
    const hex = q ? parseHex(q) : null;
    if (hex) setLookPrefs("midnight", { ...readLookPrefs("midnight"), accent: hex });
    else paint();
  } catch {}
}
initColours();
