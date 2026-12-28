/**
 * Custom accent colours for the Midnight style. One chosen colour becomes every accent token (hover, soft backgrounds,
 * focus ring, calendar steps, selected nav, progress dots) through OKLCH, and text colours are clamped so they stay
 * at least 4.5:1 on the surfaces in both themes. Pure functions only: lib/theme.ts applies the result to <html>.
 */

export interface Oklch {
  l: number;
  c: number;
  h: number;
}
export type ThemeName = "dark" | "light";

/** What the user picked. Every field is optional; an empty object means "Midnight defaults". */
export interface AccentPrefs {
  accent?: string;
  bg?: string;
  surface?: string;
  playing?: string;
  done?: string;
  goal?: string;
  warn?: string;
  danger?: string;
}
export const PREF_KEYS = ["accent", "bg", "surface", "playing", "done", "goal", "warn", "danger"] as const satisfies readonly (keyof AccentPrefs)[];

/** What is stored in localStorage `gt-accent`: the picks plus the finished CSS variables per theme, so boot.js can paint before the app loads. */
export interface AccentStored extends AccentPrefs {
  v?: Record<ThemeName, Record<string, string>>;
}

/** The Midnight default accent (dark theme's --acc). Choosing it clears the override, so the stylesheet's exact values apply. */
export const DEFAULT_ACCENT = "#8B7CF6";
export const PRESETS: { id: string; label: string; hex: string }[] = [
  { id: "violet", label: "Violet", hex: DEFAULT_ACCENT },
  { id: "blue", label: "Blue", hex: "#4C8DF6" },
  { id: "teal", label: "Teal", hex: "#14B8A6" },
  { id: "green", label: "Green", hex: "#34B874" },
  { id: "amber", label: "Amber", hex: "#F2B84B" },
  { id: "orange", label: "Orange", hex: "#F58A42" },
  { id: "rose", label: "Rose", hex: "#F4577A" },
  { id: "pink", label: "Pink", hex: "#E566C0" },
];

/** Surfaces the text is checked against: the lightest dark surface and the darkest light surface text can sit on. */
const WORST_BG: Record<ThemeName, string> = { dark: "#1B1B22", light: "#E6E6EE" };
const WHITE = "#FFFFFF";
const INK = "#0B0B0E";

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

export function parseHex(s: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = [...h].map((x) => x + x).join("");
  return `#${h.toUpperCase()}`;
}

function toRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export function hexToOklch(hex: string): Oklch {
  const [r, g, b] = toRgb(hex).map((v) => lin(v / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(A, B);
  return { l: L, c, h: c < 1e-4 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

function oklchToLinear({ l, c, h }: Oklch): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}
const inGamut = (v: number[]) => v.every((x) => x >= -0.0005 && x <= 1.0005);

/** OKLCH to hex. A colour outside sRGB keeps its lightness and hue and loses chroma until it fits. */
export function oklchToHex(o: Oklch): string {
  let c = Math.max(0, o.c);
  const l = clamp(o.l, 0, 1);
  let lin3 = oklchToLinear({ l, c, h: o.h });
  for (let i = 0; i < 24 && !inGamut(lin3); i++) {
    c *= 0.9;
    lin3 = oklchToLinear({ l, c, h: o.h });
  }
  const out = lin3.map((v) => Math.round(clamp(gam(clamp(v, 0, 1)), 0, 1) * 255));
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

export function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((v) => lin(v / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Moves lightness in `dir` (+1 lighter, -1 darker) until the colour reaches `min` contrast on every surface. */
export function clampContrast(o: Oklch, surfaces: string[], min: number, dir: 1 | -1): string {
  let cur = { ...o };
  for (let i = 0; i < 90; i++) {
    const hex = oklchToHex(cur);
    if (surfaces.every((s) => contrast(hex, s) >= min)) return hex;
    cur = { ...cur, l: clamp(cur.l + dir * 0.01, 0, 1) };
  }
  return oklchToHex(cur);
}

/** Text colour to put on a filled accent surface: white or near-black, whichever reads better. */
export function onAccent(fill: string): string {
  return contrast(fill, WHITE) >= contrast(fill, INK) ? WHITE : INK;
}

/** A fill that carries text: lightness is nudged until white (or ink) text on it reaches 4.5:1. */
export function accentFill(base: Oklch): { fill: string; on: string } {
  const start = { l: 0.58, c: Math.min(base.c, 0.2), h: base.h };
  const withWhite = () => {
    for (let l = start.l; l >= 0.5; l -= 0.01) {
      const f = oklchToHex({ ...start, l });
      if (contrast(f, WHITE) >= 4.5) return { fill: f, on: WHITE };
    }
    return null;
  };
  const withInk = () => {
    for (let l = clamp(base.l, 0.62, 0.85); l <= 0.9; l += 0.01) {
      const f = oklchToHex({ ...start, l });
      if (contrast(f, INK) >= 4.5) return { fill: f, on: INK };
    }
    return null;
  };
  // A light colour (yellow, amber, mint) keeps its brightness and takes dark text; everything else takes white text.
  const found = base.l > 0.7 ? (withInk() ?? withWhite()) : (withWhite() ?? withInk());
  if (found) return found;
  const f = oklchToHex(start);
  return { fill: f, on: onAccent(f) };
}

export const rgba = (hex: string, a: number) => {
  const [r, g, b] = toRgb(hex);
  return `rgb(${r} ${g} ${b} / ${a})`;
};
const ok = (l: number, c: number, h: number) => oklchToHex({ l, c, h });

/** Every accent token for one theme, from one colour. */
export function accentVars(hex: string, theme: ThemeName): Record<string, string> {
  const base = hexToOklch(hex);
  const c = Math.min(base.c, 0.2);
  const h = base.h;
  const { fill, on } = accentFill(base);
  const dark = theme === "dark";
  const bgs = [WORST_BG[theme]];
  const acc = dark ? clampContrast({ l: 0.72, c, h }, bgs, 4.5, 1) : clampContrast({ l: 0.55, c, h }, bgs, 4.5, -1);
  const acc2 = dark ? clampContrast({ l: 0.78, c, h }, bgs, 5.5, 1) : acc;
  const acc3 = dark ? ok(0.87, c * 0.55, h) : clampContrast({ l: 0.48, c, h }, bgs, 4.5, -1);
  const strong = dark ? acc2 : acc;
  return {
    "--acc": acc,
    "--acc2": acc2,
    "--acc3": acc3,
    "--acc-fill": fill,
    "--on-acc": on,
    "--focus": dark ? acc3 : acc,
    "--h-backlog": strong,
    "--t-backlog": rgba(acc, dark ? 0.14 : 0.1),
    "--np": dark ? ok(0.17, Math.min(c, 0.05), h) : ok(0.96, Math.min(c, 0.025), h),
    "--np-border": rgba(acc, dark ? 0.32 : 0.28),
    "--np-line": rgba(acc, dark ? 0.18 : 0.16),
    "--np-muted": dark ? ok(0.78, Math.min(c, 0.05), h) : ok(0.42, Math.min(c, 0.06), h),
    "--np-track": dark ? ok(0.3, Math.min(c, 0.03), h) : ok(0.9, Math.min(c, 0.04), h),
    "--np-fill": strong,
    "--np-chip": rgba(strong, dark ? 0.38 : 0.42),
    "--np-chip-hover": rgba(acc, dark ? 0.16 : 0.1),
    "--sel": dark ? ok(0.21, Math.min(c, 0.04), h) : ok(0.955, Math.min(c, 0.025), h),
    "--acc-sel": rgba(acc, 0.38),
  };
}

/** Background tint: the page and the sidebar. The colour is kept dark (dark theme) or light (light theme) so text stays readable. */
export function bgVars(hex: string, theme: ThemeName): Record<string, string> {
  const o = hexToOklch(hex);
  const l = theme === "dark" ? clamp(o.l, 0.08, 0.2) : clamp(o.l, 0.93, 0.99);
  const page = oklchToHex({ ...o, l });
  const side = oklchToHex({ ...o, l: theme === "dark" ? l + 0.01 : Math.min(1, l + 0.02) });
  return { "--page": page, "--side": side, "--nav-bg": side };
}

/** Surface tint: panels and the raised steps above them (inputs, hover, popovers), kept inside a readable lightness range. */
export function surfaceVars(hex: string, theme: ThemeName): Record<string, string> {
  const o = hexToOklch(hex);
  const dark = theme === "dark";
  const l = dark ? clamp(o.l, 0.14, 0.26) : clamp(o.l, 0.94, 1);
  const step = (d: number) => oklchToHex({ ...o, l: clamp(l + (dark ? d : -d), 0, 1) });
  return {
    "--panel": oklchToHex({ ...o, l }),
    "--pop": step(dark ? 0.01 : 0),
    "--hover": step(0.01),
    "--inset": step(0.03),
    "--inset2": step(0.055),
    "--line": step(0.06),
    "--line2": step(0.075),
    "--line3": step(0.11),
  };
}

type Secondary = "playing" | "done" | "goal" | "warn" | "danger";
/** A status colour: text-safe ink plus a soft tint, clamped for contrast like the accent. */
export function secondaryVars(kind: Secondary, hex: string, theme: ThemeName): Record<string, string> {
  const o = hexToOklch(hex);
  const dark = theme === "dark";
  const ink = dark ? clampContrast({ ...o, l: Math.max(o.l, 0.7) }, [WORST_BG.dark], 4.5, 1) : clampContrast({ ...o, l: Math.min(o.l, 0.55) }, [WORST_BG.light], 4.5, -1);
  const tint = rgba(ink, dark ? 0.12 : 0.1);
  switch (kind) {
    case "playing":
      return { "--h-play": ink, "--t-play": tint };
    case "done":
      return { "--h-done": ink, "--t-done": tint, "--mo": dark ? oklchToHex({ ...hexToOklch(ink), l: 0.68 }) : ink, "--mo-cur": dark ? oklchToHex({ ...hexToOklch(ink), l: 0.82 }) : ink };
    case "goal":
      return { "--h-goal": ink, "--t-goal": tint, "--goal-ink": ink, "--star": ink };
    case "warn":
      return { "--h-warn": ink, "--t-warn": tint, "--warn": ink };
    case "danger":
      return { "--err": ink };
  }
}

/** All variables for the given picks in one theme. Empty when nothing is picked. */
export function allVars(p: AccentPrefs, theme: ThemeName): Record<string, string> {
  const out: Record<string, string> = {};
  const get = (k: keyof AccentPrefs) => (p[k] ? parseHex(p[k]!) : null);
  const acc = get("accent");
  if (acc) Object.assign(out, accentVars(acc, theme));
  const bg = get("bg");
  if (bg) Object.assign(out, bgVars(bg, theme));
  const sf = get("surface");
  if (sf) Object.assign(out, surfaceVars(sf, theme));
  for (const k of ["playing", "done", "goal", "warn", "danger"] as const) {
    const v = get(k);
    if (v) Object.assign(out, secondaryVars(k, v, theme));
  }
  return out;
}

/** Clean picks: valid hex only, and the default accent counts as "not set". */
export function normalizePrefs(p: AccentPrefs): AccentPrefs {
  const out: AccentPrefs = {};
  for (const k of PREF_KEYS) {
    const v = p[k] ? parseHex(p[k]!) : null;
    if (!v) continue;
    if (k === "accent" && v === DEFAULT_ACCENT) continue;
    out[k] = v;
  }
  return out;
}

export function buildStored(p: AccentPrefs): AccentStored | null {
  const n = normalizePrefs(p);
  if (!Object.keys(n).length) return null;
  return { ...n, v: { dark: allVars(n, "dark"), light: allVars(n, "light") } };
}

/** Every variable name the picks can set, so a change can clear the old ones first. */
export const ALL_VAR_NAMES: string[] = [
  ...new Set(
    PREF_KEYS.flatMap((k) => {
      const probe = "#336699";
      const t = "dark" as const;
      if (k === "accent") return Object.keys(accentVars(probe, t));
      if (k === "bg") return Object.keys(bgVars(probe, t));
      if (k === "surface") return Object.keys(surfaceVars(probe, t));
      return Object.keys(secondaryVars(k, probe, t));
    }),
  ),
];
