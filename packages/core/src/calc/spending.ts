/** What your games cost, per currency. Currencies are never converted or added together. Pure. */
import { yearOf } from "../dates.ts";
import type { Completion, Game, Playthrough } from "../types.ts";
import { lifetimeMin } from "./runs.ts";

/** An hour has to have been played before a cost per hour says anything. */
const MIN_MINUTES = 60;

/** Hundredths of the currency per hour played; null without a price above 0, its currency and an hour of play. */
export function costPerHourMinor(paidMinor: number | null | undefined, currency: string | null | undefined, minutes: number | null | undefined): number | null {
  if (!paidMinor || paidMinor < 0 || !currency || minutes == null || minutes < MIN_MINUTES) return null;
  return Math.round((paidMinor * 60) / minutes);
}

export interface CheapGame {
  gameId: number;
  title: string;
  paidMinor: number;
  minutes: number;
  perHourMinor: number;
}

export interface CurrencySpending {
  currency: string;
  totalMinor: number;
  /** Games with a price in this currency, free ones included. */
  games: number;
  averageMinor: number;
  /** By the year you got the game, oldest first. */
  years: { year: number; totalMinor: number; games: number }[];
  /** Priced games with no "Got it on" date, which are in no year. */
  undated: number;
  /** Up to five games with the lowest cost per hour. */
  cheapest: CheapGame[];
}

export interface Spending {
  /** The currency with the most priced games first. */
  currencies: CurrencySpending[];
  /** Owned games with no price. */
  unpriced: number;
}

const CHEAPEST = 5;

/** `games` are the ones not deleted; only owned ones count. */
export function spending(games: readonly Game[], playthroughs: readonly Playthrough[], completions: readonly Completion[]): Spending {
  const by = <T extends { gameId: number }>(rows: readonly T[]) => {
    const out = new Map<number, T[]>();
    for (const r of rows) (out.get(r.gameId) ?? out.set(r.gameId, []).get(r.gameId)!).push(r);
    return out;
  };
  const pts = by(playthroughs);
  const comps = by(completions);
  const owned = games.filter((g) => g.owned);
  const currencies = new Map<string, Game[]>();
  for (const g of owned) {
    if (g.paidMinor === null || !g.paidCurrency) continue;
    (currencies.get(g.paidCurrency) ?? currencies.set(g.paidCurrency, []).get(g.paidCurrency)!).push(g);
  }
  return {
    currencies: [...currencies]
      .sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))
      .map(([currency, list]) => {
        const totalMinor = list.reduce((s, g) => s + g.paidMinor!, 0);
        const years = new Map<number, { year: number; totalMinor: number; games: number }>();
        for (const g of list) {
          if (!g.addedOn) continue;
          const year = yearOf(g.addedOn);
          const y = years.get(year) ?? { year, totalMinor: 0, games: 0 };
          y.totalMinor += g.paidMinor!;
          y.games += 1;
          years.set(year, y);
        }
        const cheapest = list.flatMap((g) => {
          const minutes = lifetimeMin(g, pts.get(g.id) ?? [], comps.get(g.id) ?? []);
          const perHourMinor = costPerHourMinor(g.paidMinor, currency, minutes);
          return perHourMinor === null ? [] : [{ gameId: g.id, title: g.title, paidMinor: g.paidMinor!, minutes, perHourMinor }];
        });
        return {
          currency,
          totalMinor,
          games: list.length,
          averageMinor: Math.round(totalMinor / list.length),
          years: [...years.values()].sort((a, b) => a.year - b.year),
          undated: list.filter((g) => !g.addedOn).length,
          cheapest: cheapest.sort((a, b) => a.perHourMinor - b.perHourMinor || a.title.localeCompare(b.title)).slice(0, CHEAPEST),
        };
      }),
    unpriced: owned.filter((g) => g.paidMinor === null).length,
  };
}
