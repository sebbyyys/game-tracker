import { levelFor, maxOf } from "@gt/core";
import { isoOf, scaleCaption, shortDur } from "../../lib/calendar.ts";

const NAMES = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }));
const LONG = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));

/** Twelve chips for the year, brighter the more you played that month (scale: the busiest month of the year). Click one to jump there. */
export function MonthStrip({ date, totals, today, onPick }: { date: string; totals: Map<string, number>; today: string; onPick: (d: string) => void }) {
  const year = Number(date.slice(0, 4));
  const max = maxOf(totals.values());
  const cur = Number(date.slice(5, 7)) - 1;
  return (
    <section className="cal-strip" aria-label={`Months of ${year}`}>
      <div className="cal-strip-h">
        <h3>{year}</h3>
        <span>{scaleCaption(max, "a month")}</span>
      </div>
      <div className="cal-months">
        {NAMES.map((n, m) => {
          const key = `${year}-${String(m + 1).padStart(2, "0")}`;
          const min = totals.get(key) ?? 0;
          return (
            <button
              key={key}
              type="button"
              className={`cal-chip l${levelFor(min, max)}${m === cur ? " is-sel" : ""}${today.startsWith(key) ? " today" : ""}`}
              aria-pressed={m === cur}
              aria-label={`${LONG[m]} ${year}: ${min ? shortDur(min) : "nothing played"}`}
              onClick={() => onPick(isoOf(year, m, Math.min(Number(date.slice(8)), new Date(Date.UTC(year, m + 1, 0)).getUTCDate())))}
            >
              <b>{n}</b>
              <span>{min ? shortDur(min) : "none"}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
