/**
 * Every selectable look, in the order Appearance shows them. A look is `html[data-style="<id>"]`; dark / light is separate.
 * public/boot.js can't import this, so it repeats the ids and theme colours; lib/looks.test.ts fails if the two disagree.
 */
export type Style = "classic" | "midnight" | "lamplight" | "handheld";
/** How the app's own icons are drawn (components/icons). */
export type IconStyle = "line" | "duo" | "solid" | "tiles";

export interface Look {
  id: Style;
  label: string;
  description: string;
  /** Browser-chrome colour per theme. Lamplight and Handheld override it with the painted surface when it differs. */
  themeColor: { dark: string; light: string };
  /** Which colour controls Appearance shows under the picker. */
  colours: "none" | "accent" | "lamp" | "shell";
  icons: IconStyle;
  /** Offers one-tap "+30m" style time buttons. Looks without them log time by typing it. */
  quickAdd: boolean;
  /** Has the game switcher on the dashboard (keys 1 to 5). */
  switcher: boolean;
  /** Where a game's details open until you choose otherwise (lib/openGames.ts). */
  opensIn: OpenIn;
}

export type OpenIn = "middle" | "side";

export const LOOKS: readonly Look[] = [
  { id: "classic", label: "Classic", description: "The original: compact, neutral and dense.", themeColor: { dark: "#0B0B0B", light: "#F4F2EE" }, colours: "accent", icons: "line", quickAdd: true, switcher: false, opensIn: "side" },
  { id: "midnight", label: "Midnight", description: "Calm and rounded, with your game's art up front and an accent you pick.", themeColor: { dark: "#0B0B0E", light: "#F2F2F8" }, colours: "accent", icons: "duo", quickAdd: true, switcher: true, opensIn: "side" },
  { id: "lamplight", label: "Lamplight", description: "A dim room lit by the colour of your game.", themeColor: { dark: "#150A02", light: "#F6EFE8" }, colours: "lamp", icons: "solid", quickAdd: false, switcher: true, opensIn: "middle" },
  { id: "handheld", label: "Handheld", description: "Plastic shell, raised keys and dark screens.", themeColor: { dark: "#11292D", light: "#D7DED7" }, colours: "shell", icons: "tiles", quickAdd: false, switcher: true, opensIn: "middle" },
];

/** The look a fresh browser gets. Keep in step with DEFAULT_STYLE in public/boot.js. */
export const DEFAULT_STYLE: Style = "classic";
export const isStyle = (s: unknown): s is Style => LOOKS.some((l) => l.id === s);
export const lookOf = (s: Style): Look => LOOKS.find((l) => l.id === s)!;
