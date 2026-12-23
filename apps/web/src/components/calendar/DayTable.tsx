import { formatDuration, type PlayDay } from "@gt/core";
import { addDays, dayLong, dayShort, weekdayShort } from "../../lib/calendar.ts";

/** The same numbers as the grid or chart, as a plain table (for screen readers and anyone who prefers rows). Every day of the period is listed. */
export function DayTable({ from, to, byDate, selected, onSelect }: { from: string; to: string; byDate: Map<string, PlayDay>; selected: string; onSelect: (d: string) => void }) {
  const rows: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) rows.push(d);
  return (
    <div className="cal-tablewrap">
      <table className="ct cal-table">
        <caption className="vh">Time played each day, with the games</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col" className="n">Time</th>
            <th scope="col">Games</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => {
            const day = byDate.get(d);
            return (
              <tr key={d} className={`clickable${d === selected ? " is-sel" : ""}`} aria-selected={d === selected} onClick={() => onSelect(d)}>
                <th scope="row">
                  <button type="button" className="rowlink" onClick={() => onSelect(d)}>
                    <span className="cal-d-full">{dayLong(d)}</span>
                    {/* On a phone only this one shows; the full date is still what a screen reader says. */}
                    <span className="cal-d-brief" aria-hidden="true">{`${weekdayShort(d)} ${dayShort(d)}`}</span>
                  </button>
                </th>
                <td className="n">{day ? formatDuration(day.minutes) : ""}</td>
                <td className="cal-table-g">{day ? day.games.map((g) => g.title).join(", ") : <span className="sub2">Nothing played</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
