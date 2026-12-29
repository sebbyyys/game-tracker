/** WCAG ratios of the colour tokens in the real stylesheets, in every look and theme. */
import { describe, expect, it } from "vitest";
import { tintFrom, titleTint } from "../components/looks/handheld/lib.ts";
import { oklchToHex, PRESETS } from "./accent.ts";
import { over, parseSheets, ratio, tokens } from "./cssTokens.ts";
import { highVars } from "./highContrast.ts";
import { CLASSIC_PRESETS, PALETTES, SHELLS, lookVars, type LookPrefs } from "./lookColours.ts";
import { LOOKS, type Style } from "./looks.ts";
import { roomVars } from "./room.ts";

// The stylesheets as index.css loads them. Read from disk: the test runner empties most CSS imports.
const fs = (await import("node:fs" as string)) as { readFileSync(path: URL, encoding: "utf8"): string };
const here: string = import.meta.url;
const read = (name: string) => fs.readFileSync(new URL(`../styles/${name}`, here), "utf8");
const rules = parseSheets([...read("index.css").matchAll(/@import "\.\/([\w-]+\.css)";/g)].map((m) => read(m[1]!)));

type Theme = "dark" | "light";
interface Check {
  ink: string;
  on: string;
  /** A wash between the surface and the text. */
  tint?: string;
  min: number;
}

/** Every pair that falls short, as readable lines. */
function failures(attrs: Record<string, string>, checks: Check[], inline: Record<string, string> = {}): string[] {
  const t = tokens(rules, attrs, inline);
  const page = t.colour("--page");
  return checks.flatMap(({ ink, on, tint, min }) => {
    let bg = over(t.colour(on), page);
    if (tint) bg = over(t.colour(tint), bg);
    const got = ratio(over(t.colour(ink), bg), bg);
    return got >= min ? [] : [`${ink} on ${tint ? `${tint} over ` : ""}${on} is ${got.toFixed(2)}, under ${min}`];
  });
}

const attrsOf = (style: Style, theme: Theme, contrast?: "more"): Record<string, string> => ({ style, theme, ...(contrast ? { contrast } : {}) });

const across = (inks: [string, number][], surfaces: string[]): Check[] => inks.flatMap(([ink, min]) => surfaces.map((on) => ({ ink, on, min })));

/** Small text in a section hue sits on a wash of the same hue (chips, counts, badges). */
const HUES: [string, string][] = [
  ["--h-neutral", "--t-neutral"],
  ["--h-backlog", "--t-backlog"],
  ["--h-play", "--t-play"],
  ["--h-done", "--t-done"],
  ["--goal-ink", "--t-goal"],
  ["--h-lookup", "--t-lookup"],
  ["--h-warn", "--t-warn"],
  ["--h-wish", "--t-wish"],
];

describe.each(LOOKS.map((l) => l.id))("%s, light theme", (style) => {
  const attrs = attrsOf(style, "light");
  const surfaces = ["--page", "--panel", "--inset", "--hover", "--side"];

  it("has body text at 7:1 and quiet text at 4.5:1 on every surface", () => {
    expect(failures(attrs, across([["--text", 7], ["--text2", 7], ["--text3", 4.5]], surfaces))).toEqual([]);
  });

  it("has hue text at 4.5:1 on its own tint", () => {
    const checks = HUES.flatMap(([ink, tint]) => ["--panel", "--page", "--side", "--hover"].map((on) => ({ ink, on, tint, min: 4.5 })));
    expect(failures(attrs, checks)).toEqual([]);
  });

  it("has warnings, errors and button labels readable", () => {
    expect(failures(attrs, [...across([["--warn", 4.5], ["--err", 4.5]], ["--page", "--panel"]), { ink: "--on-btn", on: "--btn", min: 7 }])).toEqual([]);
  });
});

/** Everything that has to hold with high contrast on. */
function highChecks(style: Style): Check[] {
  const surfaces = ["--page", "--panel", "--inset", "--inset2", "--hover", "--side", "--pop", "--nav-bg", "--np", "--sel"];
  const flat = ["--page", "--panel", "--inset", "--hover", "--side"];
  const inks = [...HUES.map(([ink]) => ink), "--warn", "--err", "--np-muted", ...(style === "classic" ? [] : ["--acc", "--acc2", "--acc3"])];
  return [
    ...across([["--text", 7], ["--text2", 7], ["--text3", 7]], surfaces),
    ...across(inks.map((ink): [string, number] => [ink, 7]), flat),
    // Borders and the focus ring.
    ...across([["--line", 3], ["--line2", 3], ["--line3", 3], ["--focus", 3]], flat),
    // Filled buttons and segments.
    { ink: "--on-btn", on: "--btn", min: 7 },
    ...(style === "classic" ? [] : [{ ink: "--on-acc", on: "--acc-fill", min: 7 }]),
    { ink: "--on-seg", on: "--seg", min: 4.5 },
    { ink: "--on-seg-cur", on: "--seg-cur", min: 4.5 },
    // Marks: progress, months, stars, priorities.
    { ink: "--np-fill", on: "--np-track", min: 3 },
    ...across([["--np-fill", 3], ["--mo", 3], ["--star", 3], ["--pri-high", 3], ["--pri-med", 3], ["--pri-low", 3]], ["--panel"]),
    ...(style === "handheld" ? across([["--screen-ink", 7], ["--screen-ink-2", 7]], ["--screen"]) : []),
  ];
}

const washes = (attrs: Record<string, string>, inline: Record<string, string> = {}) => HUES.map(([, t]) => t).filter((t) => tokens(rules, attrs, inline).colour(t).a !== 0);

describe.each(LOOKS.map((l) => l.id))("%s, high contrast", (style) => {
  it.each(["dark", "light"] as const)("meets every number in the %s theme, with no washes behind text", (theme) => {
    const attrs = attrsOf(style, theme, "more");
    expect(failures(attrs, highChecks(style))).toEqual([]);
    expect(washes(attrs)).toEqual([]);
  });
});

/** Colours people can pick, including awkward ones. */
const HARD = ["#FFFFFF", "#000000", "#FFFF00", "#0000FF", "#808080", "#FF0000", "#00FF88"];
const hexes = (presets: readonly { hex: string }[]) => [...presets.map((p) => p.hex), ...HARD];
const PICKS: [Style, LookPrefs[]][] = [
  [
    "midnight",
    [
      ...hexes(PRESETS).map((accent) => ({ accent })),
      ...HARD.map((bg) => ({ bg })),
      ...HARD.map((surface) => ({ surface })),
      ...HARD.map((c) => ({ accent: c, bg: c, surface: c, playing: c, done: c, goal: c, warn: c, danger: c })),
    ],
  ],
  ["lamplight", hexes(PALETTES.lamplight.presets).map((accent) => ({ mode: "own" as const, accent }))],
  ["handheld", [...hexes(SHELLS).map((shell) => ({ shell })), ...hexes(PALETTES.handheld.presets).map((accent) => ({ accent }))]],
];

describe.each(PICKS)("%s with your own colours, high contrast", (style, picks) => {
  it.each(["dark", "light"] as const)("meets the same numbers in the %s theme", (theme) => {
    const attrs = attrsOf(style, theme, "more");
    for (const p of picks) {
      const inline = highVars(style, lookVars(style, p, theme), theme);
      expect([p, failures(attrs, highChecks(style), inline), washes(attrs, inline)]).toEqual([p, [], []]);
    }
  });
});

describe("classic with an accent", () => {
  const picks = hexes(CLASSIC_PRESETS);
  const surfaces = ["--page", "--panel", "--inset", "--inset2", "--hover", "--side"];
  /** The main button under the pointer, as classic-accent.css mixes it. */
  const hovered = { "--hovered": "color-mix(in srgb, var(--cl-fill) 88%, var(--cl-shade))" };
  /** The accent as text and marks, the label on the button, the calendar's steps and what sits on the tinted panels. */
  const checks = (min: number): Check[] => [
    ...across([["--cl-acc", min], ["--focus", 3]], surfaces),
    ...across([["--cl-on", min]], ["--cl-fill", "--hovered"]),
    // The calendar: today and its strongest step take the button's label colour, the paler steps normal text.
    { ink: "--on-btn", on: "--cal-hue", min },
    ...across([["--text", min], ["--text2", min], ["--text3", min]], ["--sel", "--np"]),
    { ink: "--np-muted", on: "--np", min },
    { ink: "--np-fill", on: "--np-track", min: 3 },
  ];

  it.each(["dark", "light"] as const)("reads at 4.5:1 for every accent in the %s theme", (theme) => {
    for (const accent of picks) {
      const inline = lookVars("classic", { accent }, theme);
      const step = theme === "dark" ? "56%" : "52%";
      const all = { ...inline, ...hovered, "--step3": `color-mix(in srgb, var(--cal-hue) ${step}, var(--panel))` };
      // A colour nobody would pick can't keep white text readable on the middle step; the presets must.
      const mid: Check[] = CLASSIC_PRESETS.some((p) => p.hex === accent) ? [{ ink: "--text", on: "--step3", min: 4.5 }] : [];
      expect([accent, failures(attrsOf("classic", theme), [...checks(4.5), ...mid], all)]).toEqual([accent, []]);
    }
  });

  it.each(["dark", "light"] as const)("sets the filled button apart at 3:1 by its fill or its edge in the %s theme", (theme) => {
    for (const accent of picks) {
      const vars = lookVars("classic", { accent }, theme);
      const by = vars["--cl-edge"] === "transparent" ? "--cl-fill" : "--cl-edge";
      expect([accent, failures(attrsOf("classic", theme), across([[by, 3]], ["--page", "--panel", "--inset", "--pop", "--nav-bg"]), vars)]).toEqual([accent, []]);
    }
  });

  it.each(["dark", "light"] as const)("reads at 7:1 with high contrast in the %s theme", (theme) => {
    for (const accent of picks) {
      const inline = { ...highVars("classic", lookVars("classic", { accent }, theme), theme), ...hovered };
      const attrs = attrsOf("classic", theme, "more");
      expect([accent, failures(attrs, [...highChecks("classic"), ...checks(7)], inline), washes(attrs, inline)]).toEqual([accent, [], []]);
    }
  });
});

describe("lamplight's room from a game, high contrast", () => {
  it.each(["dark", "light"] as const)("meets the same numbers for any hue in the %s theme", (theme) => {
    for (let h = 0; h < 360; h += 30) {
      for (const c of [0.09, 0.15]) {
        const inline = highVars("lamplight", roomVars({ h, c }, theme), theme);
        expect([h, c, failures(attrsOf("lamplight", theme, "more"), highChecks("lamplight"), inline)]).toEqual([h, c, []]);
      }
    }
  });
});

describe("handheld's cartridges in a game's own colour, high contrast", () => {
  // The share of the game's colour in the two backgrounds, as the stylesheet has it.
  const shares = [...read("contrast-high.css").matchAll(/\.hh-(?:cart|slot\[aria-pressed="true"\]) \{ background: color-mix\(in srgb, var\(--tint\) (\d+%)/g)].map((m) => m[1]!);
  const tints = [...Array(72).keys()].flatMap((i) => [tintFrom(oklchToHex({ l: 0.6, c: 0.13, h: i * 5 })), titleTint(`Game ${i}`)]);

  it.each(["dark", "light"] as const)("reads at 7:1 for any colour in the %s theme", (theme) => {
    expect(shares).toHaveLength(2);
    const shells: LookPrefs[] = [{}, ...hexes(SHELLS).map((shell) => ({ shell }))];
    for (const p of shells) {
      const inline = highVars("handheld", lookVars("handheld", p, theme), theme);
      for (const tint of tints) {
        for (const share of shares) {
          const cart = { ...inline, "--cart": `color-mix(in srgb, ${tint} ${share}, var(--key))` };
          expect([p, tint, share, failures(attrsOf("handheld", theme, "more"), across([["--ink", 7], ["--ink-2", 7]], ["--cart"]), cart)]).toEqual([p, tint, share, []]);
        }
      }
    }
  });
});
