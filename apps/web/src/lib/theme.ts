import { useSyncExternalStore } from "react";
import { parseHex } from "./accent.ts";
import { AUTO_KEY, parseAuto, pickByHand, scheduled, type AutoLook } from "./autoLook.ts";
import { highBoth, highVars } from "./highContrast.ts";
import { LOOK_VAR_NAMES, buildLook, colourKey, normalizeLook, type LookPrefs, type LookStored } from "./lookColours.ts";
import { DEFAULT_STYLE, LOOKS, isStyle, lookOf, type Style } from "./looks.ts";
import { ROOM_KEY, readRoom, writeRoom, type RoomHue } from "./room.ts";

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
  handPicked();
  listeners.forEach((l) => l());
}

export function setStyle(s: Style) {
  document.documentElement.dataset.style = s;
  paint();
  try {
    localStorage.setItem("gt-style", s);
  } catch {}
  handPicked();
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

/**
 * High contrast: your choice, else (Automatic) the device's own setting, as `data-contrast="more"` on <html>.
 * public/boot.js does the same before the app loads.
 */
export type Contrast = "auto" | "standard" | "high";
const CONTRAST_KEY = "gt-contrast";
const deviceMore = typeof matchMedia === "function" ? matchMedia("(prefers-contrast: more)") : null;
function storedContrast(): Contrast {
  try {
    const c = localStorage.getItem(CONTRAST_KEY);
    return c === "standard" || c === "high" ? c : "auto";
  } catch {
    return "auto";
  }
}
let contrast = storedContrast();
function applyContrast() {
  const root = document.documentElement;
  if (contrast === "high" || (contrast === "auto" && deviceMore?.matches)) root.dataset.contrast = "more";
  else delete root.dataset.contrast;
  paint();
}

export function setContrast(c: Contrast) {
  contrast = c;
  try {
    if (c === "auto") localStorage.removeItem(CONTRAST_KEY);
    else localStorage.setItem(CONTRAST_KEY, c);
  } catch {}
  applyContrast();
  listeners.forEach((l) => l());
}

export function useContrast(): Contrast {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => contrast,
  );
}
deviceMore?.addEventListener("change", () => {
  applyContrast();
  listeners.forEach((l) => l());
});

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
 * variables for both themes, so public/boot.js can paint them before the app loads.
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
  const { v: _v, vh: _vh, ...p } = parseStored(raw) ?? {};
  const prefs = normalizeLook(look, p);
  snaps.set(look, { raw, prefs });
  return prefs;
}

/** Puts the current look's variables on <html> (with Lamplight's `data-glow` and Classic's `data-accent`), then matches the browser chrome. */
export function paint() {
  const root = document.documentElement;
  const look = readStyle();
  for (const n of LOOK_VAR_NAMES) root.style.removeProperty(n);
  delete root.dataset.glow;
  delete root.dataset.accent;
  const prefs = readLookPrefs(look);
  if (look === "lamplight") root.dataset.glow = prefs.glow ?? "full";
  // Classic's stylesheet stays exactly as it is until an accent is picked.
  if (look === "classic" && prefs.accent) root.dataset.accent = "on";
  const follows = look === "lamplight" && prefs.mode !== "own";
  const own = (follows ? readRoom()?.v[read()] : buildLook(look, prefs)?.v?.[read()]) ?? {};
  const vars = root.dataset.contrast === "more" ? highVars(look, own, read()) : own;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  paintMeta();
}

/** What is kept for a look: its variables, and the same pushed to high contrast. */
const withHigh = (look: Style, s: LookStored): LookStored => (s.v ? { ...s, vh: highBoth(look, s.v) } : s);

export function setLookPrefs(look: Style, p: LookPrefs) {
  const built = buildLook(look, p);
  const stored = built && withHigh(look, built);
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

/** Colours stored before there was high contrast get their high variables, so boot.js has them next time. */
function backfillHigh() {
  for (const { id } of LOOKS) {
    const s = parseStored(readRaw(id));
    if (s?.v && !s.vh) localStorage.setItem(colourKey(id), JSON.stringify(withHigh(id, s)));
  }
  const room = readRoom();
  if (room && !room.vh) localStorage.setItem(ROOM_KEY, JSON.stringify({ ...room, vh: highBoth("lamplight", room.v) }));
}

/** On load: `?accent=hex` sets Midnight's accent (like ?style), and variables missing from storage are rebuilt. */
function initColours() {
  try {
    backfillHigh();
    const q = new URLSearchParams(location.search).get("accent");
    const hex = q ? parseHex(q) : null;
    applyContrast();
    if (hex) setLookPrefs("midnight", { ...readLookPrefs("midnight"), accent: hex });
  } catch {}
}
initColours();

/** "Change with the time of day" (lib/autoLook.ts), kept in this browser. public/boot.js does the first switch. */
let autoSnap: { raw: string | null; cfg: AutoLook | null } = { raw: null, cfg: null };
function readAuto(): AutoLook | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(AUTO_KEY);
  } catch {}
  if (raw !== autoSnap.raw) autoSnap = { raw, cfg: parseAuto(raw) };
  return autoSnap.cfg;
}
function writeAuto(cfg: AutoLook) {
  try {
    localStorage.setItem(AUTO_KEY, JSON.stringify(cfg));
  } catch {}
}

export function useAutoLook(): AutoLook | null {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, readAuto);
}

/** A changed schedule starts afresh, without an earlier pick by hand. */
export function setAutoLook(cfg: AutoLook) {
  const { until: _, ...next } = cfg;
  writeAuto(next);
  // Switched off, what is showing stays.
  if (!next.on) keep(readStyle(), read());
  listeners.forEach((l) => l());
  checkAuto();
}

function handPicked() {
  const cfg = readAuto();
  if (!cfg?.on) return;
  // The half you did not pick may have come from the clock through boot.js: keep it too, for the next load.
  keep(asked.style ? null : readStyle(), asked.theme ? null : read());
  writeAuto(pickByHand(cfg, { style: readStyle(), theme: read() }, new Date()));
}

function keep(style: Style | null, theme: Theme | null) {
  try {
    if (style) localStorage.setItem("gt-style", style);
    if (theme) localStorage.setItem("gt-theme", theme);
  } catch {}
}

/** `?style=` and `?theme=` win for the load that had them. */
const asked = (() => {
  const q = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
  return { style: isStyle(q.get("style")), theme: q.get("theme") === "dark" || q.get("theme") === "light" };
})();

/** Never switch under an open dialog, drawer or menu, or while a field is being typed in. */
function busy(): boolean {
  if (document.activeElement?.matches('textarea, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="button"], [type="submit"])')) return true;
  return !!document.querySelector('dialog[open], [role="dialog"], [popover]:not(.toasts):popover-open');
}

let waiting: ReturnType<typeof setTimeout> | undefined;
/** Switches to what the clock says, now or once whatever is open has been closed. */
function checkAuto() {
  clearTimeout(waiting);
  const cfg = readAuto();
  const due = cfg && scheduled(cfg, new Date());
  if (!due) return;
  const style = !asked.style && due.style !== readStyle() ? due.style : null;
  const theme = !asked.theme && due.theme !== read() ? due.theme : null;
  if (!style && !theme) return;
  if (busy()) {
    waiting = setTimeout(checkAuto, 1000);
    return;
  }
  const root = document.documentElement;
  if (style) root.dataset.style = style;
  if (theme) root.dataset.theme = theme;
  paint();
  keep(style, theme);
  listeners.forEach((l) => l());
}

/** On load, as each minute starts, and when the page comes back into view. */
function watchClock() {
  checkAuto();
  setTimeout(watchClock, 60_000 - (Date.now() % 60_000) + 50);
}
if (typeof document !== "undefined") {
  watchClock();
  document.addEventListener("visibilitychange", () => document.hidden || checkAuto());
}
