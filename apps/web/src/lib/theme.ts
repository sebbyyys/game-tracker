import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light";
const listeners = new Set<() => void>();
const read = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "light" ? "#F7F7F7" : "#0B0B0B");
  try {
    localStorage.setItem("gt-theme", t);
  } catch {}
  listeners.forEach((l) => l());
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
