import { levelFor } from "@gt/core";
import { addDays } from "@gt/core";
import { dayShort, monthWeeks, scaleCaption, shortDur } from "../../lib/calendar.ts";

/** The weeks of the month as chips, brighter the more you played that week (scale: the busiest week of the year). Click one to jump there. */
export function WeekStrip({ date, weekMins, weekMax, current, onPick }: { date: string; weekMins: Map<string, number>; weekMax: number; current: string; onPick: (monday: string) => void }) {
  const weeks = monthWeeks(date).weeks;
  return (
    <section className="cal-strip" aria-label="Weeks of the month">
      <div className="cal-strip-h">
        <h3>Weeks</h3>
        <span>{scaleCaption(weekMax, "a week")}</span>
      </div>
      <div className="cal-weeks">
        {weeks.map((w) => {
          const mon = w[0]!;
          const min = weekMins.get(mon) ?? 0;
          return (
            <button
              key={mon}
              type="button"
              className={`cal-chip l${levelFor(min, weekMax)}${mon === current ? " is-sel" : ""}`}
              aria-pressed={mon === current}
              aria-label={`Week of ${dayShort(mon)} to ${dayShort(addDays(mon, 6))}: ${min ? shortDur(min) : "nothing played"}`}
              onClick={() => onPick(mon)}
            >
              <b>{dayShort(mon)}</b>
              <span>{min ? shortDur(min) : "none"}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
