import { tagKey } from "@gt/core";
import type { ViewGame } from "../../lib/types.ts";

/** Distinct tags across some games with how many games use each (first spelling wins), most used first. */
export function tagOptions(games: readonly Pick<ViewGame, "tags">[]): { name: string; count: number }[] {
  const m = new Map<string, { name: string; count: number }>();
  for (const g of games)
    for (const t of g.tags ?? []) {
      const k = tagKey(t);
      const e = m.get(k);
      if (e) e.count++;
      else m.set(k, { name: t, count: 1 });
    }
  return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "en-GB"));
}

/** The same tags in the same order, counted over the games the other filters leave (0 where none are left). */
export function recount(options: readonly { name: string }[], matching: readonly Pick<ViewGame, "tags">[]): { name: string; count: number }[] {
  const m = new Map(tagOptions(matching).map((o) => [tagKey(o.name), o.count]));
  return options.map((o) => ({ name: o.name, count: m.get(tagKey(o.name)) ?? 0 }));
}

/** True when the game has any of the selected tags (or nothing is selected). */
export function hasAnyTag(game: Pick<ViewGame, "tags">, selected: readonly string[]): boolean {
  if (selected.length === 0) return true;
  const want = new Set(selected.map(tagKey));
  return (game.tags ?? []).some((t) => want.has(tagKey(t)));
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Curly-quoted tag name for messages. */
export const q = (t: string) => `“${t}”`;

