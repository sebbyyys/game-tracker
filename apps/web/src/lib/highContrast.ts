/**
 * High contrast for your own colours. The stylesheet (styles/contrast-high.css) covers the looks' defaults; variables
 * your picks put on <html> would win over it, so they are pushed to the same numbers here: inks to 7:1 on the lightest
 * or darkest surface they can meet, lines to 3:1, tinted washes off. Pure.
 */
import { clampContrast, hexToOklch, type ThemeName } from "./accent.ts";
import type { Style } from "./looks.ts";

/** Each look's own hardest surface for text: the darkest light one and the lightest dark one. */
const WORST: Record<Style, Record<ThemeName, string>> = {
  classic: { light: "#E6E2DD", dark: "#363636" },
  midnight: { light: "#E6E6EE", dark: "#1B1B22" },
  lamplight: { light: "#EDE1D6", dark: "#332313" },
  handheld: { light: "#C5CFC7", dark: "#2A555C" },
};
/** Surfaces your picks can move. */
const SURFACES = ["--page", "--side", "--nav-bg", "--panel", "--pop", "--hover", "--inset", "--inset2", "--room", "--sleeve", "--raise", "--shell", "--shell-2", "--plate", "--key", "--key-hi", "--well"];
const INKS = [
  "--room-ink", "--room-ink2", "--room-ink3", "--ink", "--ink-2", "--ink-3", "--np-muted", "--acc", "--acc2", "--acc3", "--focus", "--lamp", "--coral-text",
  "--h-backlog", "--h-play", "--h-done", "--h-goal", "--h-warn", "--goal-ink", "--warn", "--err", "--star", "--mo", "--mo-cur", "--np-fill", "--cl-acc", "--cal-hue",
];
const LINES = ["--line", "--line2", "--line3", "--np-line", "--np-border", "--np-chip", "--room-line", "--groove", "--ledge"];
/** A fill, the text on it, and the fill's hover. */
const FILLS = [["--acc-fill", "--on-acc", ""], ["--solid", "--onsolid", ""], ["--coral", "--coral-ink", "--coral-hi"], ["--cl-fill", "--cl-on", ""]] as const;
// A fill at 7:1 needs no edge of its own.
const REPLACED: Record<string, string> = { "--np": "var(--panel)", "--sel": "var(--inset)", "--np-chip-hover": "transparent", "--cl-edge": "transparent" };

/** `#RRGGBB` from a hex or `rgb(r g b / a)` value, dropping the alpha. */
function solid(value: string): string | null {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  const m = /^rgb\((\d+) (\d+) (\d+)/.exec(value);
  return m ? `#${m.slice(1).map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase()}` : null;
}

export function highVars(look: Style, vars: Record<string, string>, theme: ThemeName): Record<string, string> {
  const dir = theme === "light" ? -1 : 1;
  const surfaces = [WORST[look][theme], ...SURFACES.flatMap((n) => solid(vars[n] ?? "") ?? [])];
  const out = { ...vars };
  const push = (name: string, against: string[], min: number) => {
    const from = solid(vars[name] ?? "");
    if (from) out[name] = clampContrast(hexToOklch(from), against, min, dir);
  };
  for (const n of INKS) push(n, surfaces, 7);
  for (const n of LINES) push(n, surfaces, 3);
  // A filled button: dark with white text on a light theme, light with black text on a dark one.
  const on = theme === "light" ? "#FFFFFF" : "#000000";
  for (const [fill, text, hover] of FILLS) {
    if (!vars[fill]) continue;
    push(fill, [on], 7);
    out[text] = on;
    if (hover) out[hover] = clampContrast(hexToOklch(out[fill]!), [on], 8.5, dir);
  }
  // Classic's button moves away from its label under the pointer, so it stays at 7:1 there.
  if (vars["--cl-shade"]) out["--cl-shade"] = theme === "light" ? "#000000" : "#FFFFFF";
  for (const n of Object.keys(vars)) {
    if (n.startsWith("--t-")) out[n] = "transparent";
    else if (REPLACED[n]) out[n] = REPLACED[n]!;
  }
  return out;
}

export const highBoth = (look: Style, v: Record<ThemeName, Record<string, string>>): Record<ThemeName, Record<string, string>> => ({
  dark: highVars(look, v.dark, "dark"),
  light: highVars(look, v.light, "light"),
});
