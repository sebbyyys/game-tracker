/**
 * Each look's own colour picks: where they are stored, the defaults and presets, and the CSS variables they become.
 * Midnight is lib/accent.ts unchanged (same `gt-accent` key and data); Classic has an accent only. Pure functions only:
 * lib/theme.ts stores the picks and applies the variables, public/boot.js paints the stored ones before the app loads.
 */
import { ALL_VAR_NAMES, DEFAULT_ACCENT, PRESETS, accentFill, allVars, buildStored, clampContrast, contrast, hexToOklch, normalizePrefs, oklchToHex, parseHex, rgba, type AccentPrefs, type ThemeName } from "./accent.ts";
import type { Style } from "./looks.ts";
import { CALM_HUE, ROOM_VAR_NAMES, hueFrom, roomVars } from "./room.ts";

export interface LookPrefs extends AccentPrefs {
  /** Lamplight: "own" lights the room with `accent` instead of the game's colour. */
  mode?: "own";
  /** Lamplight's room light; unset = full. */
  glow?: "soft" | "off";
  /** Handheld's shell colour; unset = the default shell. `accent` is its button colour. */
  shell?: string;
}
/** What is stored: the picks plus the finished variables per theme, so boot.js can paint them. */
export interface LookStored extends LookPrefs {
  v?: Record<ThemeName, Record<string, string>>;
  /** The same for high contrast (lib/highContrast.ts), for public/boot.js. */
  vh?: Record<ThemeName, Record<string, string>>;
}

export const colourKey = (look: Style) => (look === "midnight" ? "gt-accent" : `gt-accent.${look}`);

export interface Preset {
  id: string;
  label: string;
  hex: string;
}
export interface Palette {
  /** The accent (Midnight), lamp (Lamplight) or button (Handheld) colour when nothing is picked. */
  accent: string;
  presets: readonly Preset[];
  /** The surfaces coloured text is clamped against: the lightest dark one and the darkest light one. */
  worstBg: Record<ThemeName, string>;
}

const CALM_LAMP = roomVars(CALM_HUE, "dark")["--lamp"]!;
export const PALETTES: Record<Exclude<Style, "classic">, Palette> = {
  midnight: { accent: DEFAULT_ACCENT, presets: PRESETS, worstBg: { dark: "#1B1B22", light: "#E6E6EE" } },
  lamplight: {
    accent: CALM_LAMP,
    presets: [
      { id: "amber", label: "Amber", hex: CALM_LAMP },
      { id: "ember", label: "Ember", hex: "#E8743B" },
      { id: "rose", label: "Rose", hex: "#F4577A" },
      { id: "violet", label: "Violet", hex: "#8B7CF6" },
      { id: "blue", label: "Blue", hex: "#4C8DF6" },
      { id: "teal", label: "Teal", hex: "#14B8A6" },
      { id: "green", label: "Green", hex: "#34B874" },
    ],
    // The lamp's lightness is fixed by roomVars, so this is only what the presets are judged against.
    worstBg: { dark: roomVars(CALM_HUE, "dark")["--raise"]!, light: roomVars(CALM_HUE, "light")["--raise"]! },
  },
  handheld: {
    accent: "#FF7D5C",
    presets: [
      { id: "coral", label: "Coral", hex: "#FF7D5C" },
      { id: "sky", label: "Sky", hex: "#4FB4E8" },
      { id: "leaf", label: "Leaf", hex: "#5CCB85" },
      { id: "marigold", label: "Marigold", hex: "#FFC650" },
      { id: "violet", label: "Violet", hex: "#7C5CD6" },
      { id: "raspberry", label: "Raspberry", hex: "#C2305F" },
    ],
    worstBg: { dark: "#21464C", light: "#C5CFC7" },
  },
};

/** Classic's accent presets. "Original" is no pick at all: the stylesheet's own black, white and blue. */
export const CLASSIC_PRESETS: readonly Preset[] = ["blue", "teal", "green", "amber", "orange", "rose", "violet"].map((id) => PRESETS.find((p) => p.id === id)!);
/** Classic's hardest surfaces for coloured text (--inset2). */
const CLASSIC_BG: Record<ThemeName, string> = { dark: "#363636", light: "#E6E2DD" };
/** The hardest surface a filled button sits on (--inset; in light it is also the phone bar). */
const CLASSIC_UNDER: Record<ThemeName, string> = { dark: "#242424", light: "#EFECE7" };

/**
 * Classic's accent: a highlight on the main button, focus, the current page, selected rows, Now playing and the
 * calendar; status colours are left alone. styles/classic-accent.css hands `--cl-fill` to the filled buttons only,
 * so tooltips and ticks stay neutral.
 */
export function classicVars(hex: string, theme: ThemeName): Record<string, string> {
  const base = hexToOklch(hex);
  const { h } = base;
  const c = Math.min(base.c, 0.2);
  const dark = theme === "dark";
  const { fill, on } = accentFill(base);
  const ink = dark ? clampContrast({ l: 0.75, c, h }, [CLASSIC_BG.dark], 4.5, 1) : clampContrast({ l: 0.52, c, h }, [CLASSIC_BG.light], 4.5, -1);
  // A pale fill is lost on a light page, so it gets an edge in a deeper shade of the same hue.
  const under = CLASSIC_UNDER[theme];
  const edge = contrast(fill, under) < 3 ? clampContrast(hexToOklch(fill), [under], 3, dark ? 1 : -1) : "transparent";
  // The tints keep the lightness and strength of the ones they replace, so the accent never washes the page.
  const tint = (l: number, max: number) => oklchToHex({ l, c: Math.min(c, max), h });
  return {
    "--cl-acc": ink,
    "--cl-fill": fill,
    "--cl-on": on,
    // Mixed into the fill under the pointer: the label's own colour, except that white on a paler fill would fade, so black.
    "--cl-shade": on === "#FFFFFF" ? "#000000" : on,
    "--cl-edge": edge,
    "--focus": ink,
    "--cal-hue": ink,
    "--sel": dark ? tint(0.27, 0.045) : tint(0.955, 0.022),
    "--np": dark ? tint(0.23, 0.045) : tint(0.965, 0.016),
    "--np-border": rgba(ink, dark ? 0.3 : 0.28),
    "--np-line": rgba(ink, 0.16),
    "--np-muted": dark ? tint(0.78, 0.035) : tint(0.42, 0.045),
    "--np-track": dark ? tint(0.32, 0.035) : tint(0.91, 0.04),
    "--np-fill": ink,
    "--np-chip": rgba(ink, dark ? 0.38 : 0.42),
    "--np-chip-hover": rgba(ink, dark ? 0.16 : 0.1),
  };
}

/** Handheld's ready-made shells. The first is the stylesheet's own (light sage putty, dark petrol). */
export const SHELLS: readonly Preset[] = [
  { id: "sage", label: "Sage", hex: "#D7DED7" },
  { id: "harbour", label: "Harbour", hex: "#8FB2DC" },
  { id: "plum", label: "Plum", hex: "#B08CC8" },
  { id: "terracotta", label: "Terracotta", hex: "#D98E70" },
  { id: "oat", label: "Oat", hex: "#D9C48C" },
  { id: "slate", label: "Slate", hex: "#A4A7AD" },
];

/** Every shell surface and ink, from one colour. Only its hue and strength are used; lightness is fixed per theme. */
export function shellVars(hex: string, theme: ThemeName): Record<string, string> {
  const o = hexToOklch(hex);
  const k = Math.min(1, o.c / 0.08);
  const at = (l: number, c: number) => oklchToHex({ l, c, h: o.h });
  if (theme === "light") {
    const c = 0.04 * k;
    return {
      "--shell": at(0.893, c),
      "--shell-2": at(0.867, c * 1.1),
      "--plate": at(0.931, c * 0.75),
      "--key": at(0.972, c * 0.45),
      "--key-hi": "#FFFFFF",
      "--key-side": at(0.716, c * 1.6),
      "--well": at(0.845, c * 1.1),
      "--groove": at(0.812, c * 1.2),
      "--lip": at(0.962, c * 0.5),
      "--ledge": at(0.769, c * 1.4),
      "--ledge-side": at(0.689, c * 1.6),
      "--ink": at(0.259, 0.031 * k),
      "--ink-2": at(0.364, 0.034 * k),
      "--ink-3": at(0.433, 0.032 * k),
      "--bezel": at(0.355, 0.029 * k),
    };
  }
  const c = 0.045 * k;
  return {
    "--shell": at(0.264, c * 0.7),
    "--shell-2": at(0.233, c * 0.6),
    "--plate": at(0.301, c * 0.8),
    "--key": at(0.37, c * 0.95),
    "--key-hi": at(0.422, c * 1.1),
    "--key-side": at(0.184, c * 0.5),
    "--well": at(0.216, c * 0.55),
    "--groove": at(0.204, c * 0.55),
    "--lip": at(0.342, c * 0.85),
    "--ledge": at(0.422, c * 1.05),
    "--ledge-side": at(0.196, c * 0.55),
    "--ink": at(0.963, 0.015 * k),
    "--ink-2": at(0.877, 0.019 * k),
    "--ink-3": at(0.766, 0.032 * k),
    "--bezel": at(0.159, 0.017 * k),
  };
}

/** Handheld's primary key from one colour: the cap, its text, hover, edge, and the same colour as text on the shell. */
export function buttonVars(hex: string, theme: ThemeName): Record<string, string> {
  const o = hexToOklch(hex);
  const { fill, on } = accentFill(o);
  const f = hexToOklch(fill);
  const bg = [PALETTES.handheld.worstBg[theme]];
  const text = theme === "dark" ? clampContrast({ l: 0.79, c: Math.min(o.c, 0.14), h: o.h }, bg, 4.5, 1) : clampContrast({ l: 0.45, c: Math.min(o.c, 0.15), h: o.h }, bg, 4.5, -1);
  return {
    "--coral": fill,
    "--coral-ink": on,
    // Hover moves away from the text colour, so it only reads better.
    "--coral-hi": oklchToHex({ ...f, l: f.l + (on === "#FFFFFF" ? -0.04 : 0.04) }),
    "--coral-side": oklchToHex({ ...f, l: f.l - 0.17 }),
    "--coral-text": text,
  };
}

/** Clean picks for a look: valid hex only, and a default counts as "not set". */
export function normalizeLook(look: Style, p: LookPrefs): LookPrefs {
  if (look === "midnight") return normalizePrefs(p);
  const accent = p.accent ? parseHex(p.accent) : null;
  // Any accent is a pick in Classic, violet too: its own look has none.
  if (look === "classic") return accent ? { accent } : {};
  const out: LookPrefs = {};
  if (accent && accent !== PALETTES[look].accent) out.accent = accent;
  if (look === "lamplight") {
    if (p.mode === "own") out.mode = "own";
    if (p.glow === "soft" || p.glow === "off") out.glow = p.glow;
  } else {
    const shell = p.shell ? parseHex(p.shell) : null;
    if (shell && shell !== SHELLS[0]!.hex) out.shell = shell;
  }
  return out;
}

/** The variables the picks set for one theme. Lamplight following the game sets none here (see lib/room.ts). */
export function lookVars(look: Style, p: LookPrefs, theme: ThemeName): Record<string, string> {
  if (look === "midnight") return allVars(p, theme);
  if (look === "lamplight") return p.mode === "own" ? roomVars(hueFrom(p.accent), theme) : {};
  if (look === "handheld") return { ...(p.shell ? shellVars(p.shell, theme) : {}), ...(p.accent ? buttonVars(p.accent, theme) : {}) };
  return p.accent ? classicVars(p.accent, theme) : {};
}

export function buildLook(look: Style, p: LookPrefs): LookStored | null {
  if (look === "midnight") return buildStored(p);
  const n = normalizeLook(look, p);
  if (!Object.keys(n).length) return null;
  return { ...n, v: { dark: lookVars(look, n, "dark"), light: lookVars(look, n, "light") } };
}

/** Every variable name any look can set, so switching look or theme clears them first. */
export const LOOK_VAR_NAMES: string[] = [...new Set([...ALL_VAR_NAMES, ...ROOM_VAR_NAMES, ...Object.keys(shellVars("#8FB2DC", "dark")), ...Object.keys(buttonVars("#FF7D5C", "dark")), ...Object.keys(classicVars("#4C8DF6", "dark"))])];
