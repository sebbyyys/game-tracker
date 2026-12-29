/**
 * "Change with the time of day": two times, each with a look and a theme, on the device's own clock. Pure.
 * lib/theme.ts stores it and switches; public/boot.js repeats `scheduled` before the app loads (autoLook.test.ts checks).
 */
import { isStyle, lookOf, type Style } from "./looks.ts";

export type Slot = "day" | "evening";
export interface Showing {
  style: Style;
  theme: "dark" | "light";
}
export interface AutoSlot extends Showing {
  /** "HH:MM", 24 hours. */
  at: string;
}
export interface AutoLook {
  on: boolean;
  day: AutoSlot;
  evening: AutoSlot;
  /** A look or theme picked by hand holds until this moment (ms). */
  until?: number;
}

export const AUTO_KEY = "gt-auto-look";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (s: unknown): s is string => typeof s === "string" && TIME.test(s);

/** The first time it is switched on: the look you have, light by day and dark in the evening. */
export const firstAuto = (style: Style): AutoLook => ({ on: true, day: { at: "08:00", style, theme: "light" }, evening: { at: "18:00", style, theme: "dark" } });

const isSlot = (s: unknown): s is AutoSlot => {
  const o = s as AutoSlot | undefined;
  return !!o && isTime(o.at) && isStyle(o.style) && (o.theme === "dark" || o.theme === "light");
};

/** What is stored, or null for nothing or junk. */
export function parseAuto(raw: string | null): AutoLook | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as AutoLook;
    return isSlot(o?.day) && isSlot(o.evening) ? o : null;
  } catch {
    return null;
  }
}

const hours = (at: string) => Number(at.slice(0, 2));
const mins = (at: string) => Number(at.slice(3));

/** Which of the two is on at `now`. The day may run over midnight; two equal times keep the first. */
export function slotAt(cfg: AutoLook, now: Date): Slot {
  const d = hours(cfg.day.at) * 60 + mins(cfg.day.at);
  const e = hours(cfg.evening.at) * 60 + mins(cfg.evening.at);
  const t = now.getHours() * 60 + now.getMinutes();
  return d === e || (d < e ? t >= d && t < e : t >= d || t < e) ? "day" : "evening";
}

/** The next time either of the two starts, after `now`. */
export function nextChange(cfg: AutoLook, now: Date): Date {
  return [cfg.day.at, cfg.evening.at]
    .flatMap((at) => [0, 1].map((add) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + add, hours(at), mins(at))))
    .filter((d) => d > now)
    .sort((a, b) => a.getTime() - b.getTime())[0]!;
}

/** Whether a pick by hand still holds. One more than a day off means the clock has been moved. */
export const held = (cfg: AutoLook, now: Date): boolean => !!cfg.until && now.getTime() < cfg.until && cfg.until - now.getTime() <= 25 * 3_600_000;

/** What should be showing now, or null when it is off or a pick by hand holds. */
export const scheduled = (cfg: AutoLook, now: Date): AutoSlot | null => (cfg.on && !held(cfg, now) ? cfg[slotAt(cfg, now)] : null);

/** After a pick by hand: it holds until the next change, unless it is what was due anyway. */
export function pickByHand(cfg: AutoLook, picked: Showing, now: Date): AutoLook {
  const { until: _, ...rest } = cfg;
  const due = cfg[slotAt(cfg, now)];
  return picked.style === due.style && picked.theme === due.theme ? rest : { ...rest, until: nextChange(cfg, now).getTime() };
}

const words = (s: Showing) => `${lookOf(s.style).label}, ${s.theme}`;

/** The line under the two times: what is happening now and what comes next. */
export function autoSentence(cfg: AutoLook, showing: Showing, now: Date): string {
  const picked = held(cfg, now);
  if (!picked && cfg.day.at === cfg.evening.at) return `Both times are the same, so it stays on the first: ${words(cfg.day)}.`;
  const at = picked ? new Date(cfg.until!) : nextChange(cfg, now);
  const next = cfg[slotAt(cfg, at)];
  const changes = `Changes to ${words(next)} at ${next.at}.`;
  if (!picked) return `Now: ${words(showing)}. ${changes}`;
  const sameStyle = showing.style === next.style;
  if (sameStyle && showing.theme === next.theme) return `You picked ${words(showing)}. It is due at ${next.at} anyway.`;
  // Before the same style again, name the whole pick, or the two read as the same.
  const what = sameStyle ? words(showing) : showing.style !== cfg[slotAt(cfg, now)].style ? lookOf(showing.style).label : `the ${showing.theme} theme`;
  return `You picked ${what}. ${changes}`;
}
