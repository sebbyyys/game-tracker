/**
 * Lamplight's room: the hero game's cover hue lights every surface. Lightness is fixed per theme and only the hue and
 * strength follow the game, so text contrast is the same whichever game it is. Pure apart from the small cache that
 * public/boot.js paints from before the app loads; lib/theme.ts puts the variables on <html>.
 */
import { hexToOklch, oklchToHex, type ThemeName } from "./accent.ts";
import { highBoth } from "./highContrast.ts";

export interface RoomHue {
  h: number;
  c: number;
}
/** Used when the game has no art or a grey cover: a soft amber lamp. */
export const CALM_HUE: RoomHue = { h: 65, c: 0.09 };

/** The hue and strength of a colour (a cover's average, or the user's own lamp). Grey or nothing gives the calm default. */
export function hueFrom(hex: string | null | undefined): RoomHue {
  if (!hex) return CALM_HUE;
  const o = hexToOklch(hex);
  if (o.c < 0.03) return CALM_HUE;
  return { h: Math.round(o.h), c: Math.min(0.15, Math.max(0.09, Math.round(o.c * 1000) / 1000)) };
}

/** The room variables for one theme, as hex (chroma that does not fit in sRGB is reduced, lightness is kept). */
export function roomVars({ h, c }: RoomHue, theme: ThemeName): Record<string, string> {
  const at = (l: number, chroma: number) => oklchToHex({ l, c: chroma, h });
  const dark = theme === "dark";
  return {
    "--room": dark ? at(0.158, c * 0.3) : at(0.955, c * 0.13),
    "--sleeve": dark ? at(0.213, c * 0.34) : at(0.987, c * 0.05),
    "--raise": dark ? at(0.272, c * 0.4) : at(0.915, c * 0.22),
    "--room-line": dark ? at(0.345, c * 0.4) : at(0.855, c * 0.22),
    "--room-ink": dark ? at(0.968, 0.011) : at(0.215, 0.032),
    "--room-ink2": dark ? at(0.845, 0.03) : at(0.375, 0.042),
    "--room-ink3": dark ? at(0.765, 0.036) : at(0.455, 0.042),
    "--lamp": dark ? at(0.825, c) : at(0.455, c),
    "--solid": dark ? at(0.855, c) : at(0.455, c),
    "--onsolid": dark ? at(0.19, 0.045) : at(0.985, 0.012),
    "--room-track": dark ? at(0.36, c * 0.35) : at(0.865, c * 0.25),
  };
}
export const ROOM_VAR_NAMES = Object.keys(roomVars(CALM_HUE, "dark"));

/** Last room painted from a game, in localStorage `gt-room`. */
export const ROOM_KEY = "gt-room";
export interface RoomCache extends RoomHue {
  v: Record<ThemeName, Record<string, string>>;
  /** The same for high contrast, for public/boot.js. */
  vh?: Record<ThemeName, Record<string, string>>;
}
export const buildRoom = (hue: RoomHue): RoomCache => ({ ...hue, v: { dark: roomVars(hue, "dark"), light: roomVars(hue, "light") } });
export function readRoom(): RoomCache | null {
  try {
    const o = JSON.parse(localStorage.getItem(ROOM_KEY) ?? "null") as RoomCache | null;
    return o && typeof o === "object" && o.v ? o : null;
  } catch {
    return null;
  }
}
export function writeRoom(hue: RoomHue) {
  try {
    const room = buildRoom(hue);
    localStorage.setItem(ROOM_KEY, JSON.stringify({ ...room, vh: highBoth("lamplight", room.v) }));
  } catch {
    /* storage full or blocked: the next load starts on the default room */
  }
}
