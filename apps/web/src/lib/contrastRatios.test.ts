/** WCAG ratios of the colour tokens in the real stylesheets, in every look and theme. */
import { describe, expect, it } from "vitest";
import { over, parseSheets, ratio, tokens } from "./cssTokens.ts";
import { LOOKS, type Style } from "./looks.ts";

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
