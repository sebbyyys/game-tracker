/** The sizing and block-to-path rules for the app's own icons (see OwnIcon.tsx). */

/**
 * A tiles icon is 9 blocks wide and only crisp when each block is a whole number of pixels, so it takes the nearest multiple of 9
 * with a margin that keeps the box it was given. Under 16px the blocks are mush: the solid drawing stands in.
 * `px` is the size asked for (none means the ordinary 16px); `small` says a stylesheet shows it under 16px.
 */
export function tileFit(px?: number, small?: boolean): "solid" | { size: number; margin: number } {
  if (small || (px != null && px < 16)) return "solid";
  const want = px ?? 16;
  const size = Math.round(want / 9) * 9;
  return { size, margin: (want - size) / 2 };
}

const PART = { "#": "a", o: "b", e: "e" } as const;

/** One path per part, a rectangle for each run of same cells in a row. */
export function tilePaths(rows: readonly string[]) {
  const d = { a: "", b: "", e: "" };
  rows.forEach((row, y) => {
    for (const m of row.matchAll(/#+|o+|e+/g)) d[PART[m[0][0] as keyof typeof PART]] += `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`;
  });
  return d;
}
