/** The motion rules (docs/development.md, "Motion"): stylesheets time things with the --dur-* tokens. */
import { describe, expect, it } from "vitest";

// Read from disk: the test runner empties most CSS imports.
const fs = (await import("node:fs" as string)) as {
  readFileSync(path: URL, encoding: "utf8"): string;
  readdirSync(path: URL, options: { recursive: true }): string[];
};
const here: string = import.meta.url;
const src = new URL("../", here);

/** Long scenes that keep their own timing. Keep this list short. */
const ALLOWED = ["styles/wrapped-story.css"];

/** Fixed times below 600ms, one readable line each. Token definitions and tokens with a fallback don't count; nor does 1ms or less (off). */
function fixedTimes(css: string): string[] {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(/url\("[^"]*"\)/g, "url()")
    .replace(/--(dur-[a-z-]+|stagger)\s*:[^;}]*/g, "")
    .replace(/var\(--dur-(fast|base|slow|expressive|exit|exit-fast)\s*,[^()]*\)/g, "var()")
    .split("\n")
    .flatMap((line, i) =>
      [...line.matchAll(/(?<![\w.#-])(\d*\.?\d+)(ms|s)\b/g)]
        .filter(([, n, unit]) => {
          const ms = Number(n) * (unit === "s" ? 1000 : 1);
          return ms > 1 && ms < 600;
        })
        .map(([time]) => `line ${i + 1}: ${time}`),
    );
}

describe("motion", () => {
  it("finds a fixed time, and lets tokens and long times through", () => {
    expect(fixedTimes(".a { transition: width .4s ease; }")).toEqual(["line 1: .4s"]);
    expect(fixedTimes(".a { animation: x 1s; animation-delay: calc(80ms + 1ms); }")).toEqual(["line 1: 80ms"]);
    expect(fixedTimes(".a { transition: opacity var(--dur-1, .12s); }")).toEqual(["line 1: .12s"]);
    expect(fixedTimes(":root { --dur-fast: 120ms; }\n.a { transition: opacity var(--dur-fast, 120ms), visibility 0s; }")).toEqual([]);
  });

  it("no stylesheet times a move by itself", () => {
    const sheets = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith(".css") && !ALLOWED.includes(f));
    expect(sheets.length).toBeGreaterThan(50);
    expect(sheets.flatMap((f) => fixedTimes(fs.readFileSync(new URL(f, src), "utf8")).map((hit) => `${f} ${hit}`))).toEqual([]);
  });
});
