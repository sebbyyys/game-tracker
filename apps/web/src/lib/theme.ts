import { useSyncExternalStore } from "react";
import { ALL_VAR_NAMES, buildStored, normalizePrefs, parseHex, type AccentPrefs, type AccentStored } from "./accent.ts";

export type Theme = "dark" | "light";
export type Style = "classic" | "midnight";
/** The style a fresh browser gets. Keep in step with DEFAULT_STYLE in public/boot.js. */
export const DEFAULT_STYLE: Style = "classic";
const listeners = new Set<() => void>();
const read = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
const readStyle = (): Style => (document.documentElement.dataset.style === "classic" ? "classic" : document.documentElement.dataset.style === "midnight" ? "midnight" : DEFAULT_STYLE);

/** Browser-chrome colour per style and theme (matches --side / --page). */
const THEME_COLOR: Record<Style, Record<Theme, string>> = {
  classic: { dark: "#0B0B0B", light: "#F7F7F7" },
  midnight: { dark: "#0B0B0E", light: "#F6F6FA" },
};
function paintMeta() {
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[readStyle()][read()]);
}

export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  paintMeta();
  paintAccent();
  try {
    localStorage.setItem("gt-theme", t);
  } catch {}
  listeners.forEach((l) => l());
}

export function setStyle(s: Style) {
  document.documentElement.dataset.style = s;
  paintMeta();
  paintAccent();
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
 * Custom accent colours (Midnight only), stored per browser as JSON in `gt-accent`: the picks plus the finished CSS
 * variables for both themes, so public/boot.js can paint them before the app loads. Classic never gets them.
 */
const ACCENT_KEY = "gt-accent";
const accentListeners = new Set<() => void>();
const readAccentRaw = (): string | null => {
  try {
    return localStorage.getItem(ACCENT_KEY);
  } catch {
    return null;
  }
};
function parseStored(raw: string | null): AccentStored | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as AccentStored;
    return o && typeof o === "object" ? o : null;
  } catch {
    return null;
  }
}
/** The picks as stored (stable object between changes, for useSyncExternalStore). */
let prefsSnap: AccentPrefs = {};
let prefsSnapRaw: string | null = null;
const readAccentPrefs = (): AccentPrefs => {
  const raw = readAccentRaw();
  if (raw !== prefsSnapRaw) {
    prefsSnapRaw = raw;
    const { v: _v, ...p } = parseStored(raw) ?? {};
    prefsSnap = normalizePrefs(p);
  }
  return prefsSnap;
};

/** Puts the stored variables on <html> for the current style and theme (Classic gets none). */
export function paintAccent() {
  const root = document.documentElement;
  for (const n of ALL_VAR_NAMES) root.style.removeProperty(n);
  if (readStyle() !== "midnight") return;
  const stored = buildStored(readAccentPrefs());
  const vars = stored?.v?.[read()] ?? {};
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
}

export function setAccentPrefs(p: AccentPrefs) {
  const stored = buildStored(p);
  try {
    if (stored) localStorage.setItem(ACCENT_KEY, JSON.stringify(stored));
    else localStorage.removeItem(ACCENT_KEY);
  } catch {}
  paintAccent();
  accentListeners.forEach((l) => l());
}

export function useAccentPrefs(): AccentPrefs {
  return useSyncExternalStore((l) => {
    accentListeners.add(l);
    return () => accentListeners.delete(l);
  }, readAccentPrefs);
}

/** On load: `?accent=hex` sets the accent (like ?style), and variables missing from storage are rebuilt. */
function initAccent() {
  try {
    const q = new URLSearchParams(location.search).get("accent");
    const hex = q ? parseHex(q) : null;
    if (hex) setAccentPrefs({ ...readAccentPrefs(), accent: hex });
    else paintAccent();
  } catch {}
}
initAccent();
