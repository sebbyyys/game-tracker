/** The logic of Completed's cover wall (see CoverWall.tsx). No DOM, so it can be tested on its own. */
import type { SortState } from "../views/types.ts";

/**
 * The year sections of the wall. Rows keep the order they came in, so the sort still applies, a year's section takes the
 * place of its first row, and games with no finish date (year null) go last. Null when the sort is not by finish date:
 * the wall is then one run of covers in that order.
 */
export function yearSections<T>(rows: readonly T[], yearOf: (row: T) => number | null | undefined, sort: SortState | undefined): { year: number | null; rows: T[] }[] | null {
  if (sort && sort.id !== "date") return null;
  const byYear = new Map<number | null, T[]>();
  for (const r of rows) {
    const year = yearOf(r) ?? null;
    const list = byYear.get(year);
    if (list) list.push(r);
    else byYear.set(year, [r]);
  }
  const undated = byYear.get(null);
  byYear.delete(null);
  const out: { year: number | null; rows: T[] }[] = [...byYear].map(([year, list]) => ({ year, rows: list }));
  if (undated) out.push({ year: null, rows: undated });
  return out;
}

/** Narrowest a cover gets on desktop, in px: fewer games, larger covers. Phones always show three across. */
export const coverWidth = (count: number): number => (count <= 3 ? 200 : count <= 12 ? 170 : 140);

/** A picture shaped like Steam's 460×215 header, so Steam's tall cover is worth asking for. */
export const isSteamHeader = (width: number, height: number): boolean => height > 0 && Math.abs(width / height - 460 / 215) < 0.02;

/** What a screen reader hears for a cover: title, score, year, and whether it was finished at 100%. */
export function coverName(title: string, score: number | null | undefined, year: number | null | undefined, hundred: boolean | null | undefined): string {
  const parts = [title, score == null ? "not scored" : `score ${score} out of 10`, year == null ? "no finish date" : `finished in ${year}`];
  if (hundred) parts.push("100%");
  return parts.join(", ");
}
