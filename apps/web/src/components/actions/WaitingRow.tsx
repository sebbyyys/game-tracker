import { formatDuration, type WaitingTime } from "@gt/core";
import { useId } from "react";
import { shortDate } from "../../lib/dates.ts";

/** "2h 00m on 11 Dec, 1h 00m on 12 Dec", or "over 5 days, 11 to 18 Dec" for more than three. */
export function daysText(days: WaitingTime["days"], today: string): string {
  if (days.length <= 3) return days.map((d) => `${formatDuration(d.minutes)} on ${shortDate(d.date, today)}`).join(", ");
  const first = days[0]!.date;
  const last = days[days.length - 1]!.date;
  const from = first.slice(0, 7) === last.slice(0, 7) ? String(Number(first.slice(8))) : shortDate(first, today);
  return `over ${days.length} days, ${from} to ${shortDate(last, today)}`;
}

/** The waiting days that go on the run when `loggedDay` is being typed by hand: the typed time wins for that day. */
export const waitingBeside = (waiting: WaitingTime, loggedDay?: string) => {
  const days = waiting.days.filter((d) => d.date !== loggedDay);
  return { days, minutes: days.length === waiting.days.length ? waiting.minutes : days.reduce((n, d) => n + d.minutes, 0) };
};

/** The ticked row for play time a tracker saw before the game was started. */
export function WaitingRow({ waiting, checked, onChange, today, loggedDay }: { waiting: WaitingTime; checked: boolean; onChange: (checked: boolean) => void; today: string; loggedDay?: string }) {
  const id = useId();
  const { days, minutes } = waitingBeside(waiting, loggedDay);
  const typed = checked ? waiting.days.find((d) => d.date === loggedDay) : undefined;
  return (
    <div className="field span2">
      {minutes > 0 ? (
        <label className="check">
          <input type="checkbox" checked={checked} aria-describedby={id} onChange={(e) => onChange(e.target.checked)} /> Add the {formatDuration(minutes)} {waiting.source} already counted
        </label>
      ) : null}
      <span id={id} className="hint">
        {minutes > 0 ? daysText(days, today) : null}
        {typed ? `${minutes > 0 ? ". " : ""}What you type counts for ${shortDate(loggedDay, today)}, not the ${formatDuration(typed.minutes)} ${waiting.source} counted then.` : null}
      </span>
    </div>
  );
}
