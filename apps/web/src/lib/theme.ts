import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light";
export type Style = "classic" | "midnight";
/** The style a fresh browser gets. Keep in step with DEFAULT_STYLE in public/boot.js. */
export const DEFAULT_STYLE: Style = "midnight";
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
  try {
    localStorage.setItem("gt-theme", t);
  } catch {}
  listeners.forEach((l) => l());
}

export function setStyle(s: Style) {
  document.documentElement.dataset.style = s;
  paintMeta();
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
