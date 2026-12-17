import { formatDuration, levelBounds, levelFor, type PlayDay } from "@gt/core";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { dayShort, monthWeeks, shortDur, todayLocal, weekdayShort } from "../../lib/calendar.ts";
import { GameArt } from "../GameArt.tsx";
import { artOf, dayLabel } from "./shared.tsx";

const HEAD = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"].map(weekdayShort); // Monday first

/**
 * One month as a grid of days (Monday first). Each day shows its number, the time played and up to three covers; the fill is
 * the time (four steps of one hue). It is an ARIA grid with one tab stop: arrows move by a day or a week, PageUp/PageDown by a month, Enter opens the day.
 */
export function MonthGrid({ date, byDate, dayMax, weekMins, weekMax, onWeek, onSelect, onOpen, onMove }: { date: string; byDate: Map<string, PlayDay>; dayMax: number; weekMins: Map<string, number>; weekMax: number; onWeek: (monday: string) => void; onSelect: (d: string) => void; onOpen: (d: string) => void; onMove: (key: string) => void }) {
  const { weeks } = monthWeeks(date);
  const month = date.slice(0, 7);
  const today = todayLocal();
  const kbd = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!kbd.current) return;
    kbd.current = false;
    root.current?.querySelector<HTMLElement>(`[data-date="${date}"]`)?.focus();
  }, [date]);
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      kbd.current = true;
      onMove(e.key);
    } else if (e.key === "Enter") {
      e.preventDefault();
      onOpen(date);
    }
  };
  return (
    <div className="cal-month" role="grid" aria-label={new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })} ref={root} onKeyDown={onKey}>
      <div className="cal-head" role="row">
        {HEAD.map((h) => (
          <span key={h} role="columnheader">{h}</span>
        ))}
        <span role="columnheader" className="cal-wk-h">Week</span>
      </div>
      {weeks.map((w) => (
        <div key={w[0]} className="cal-week" role="row">
          {w.map((d) => {
            const day = byDate.get(d);
            const lvl = levelFor(day?.minutes ?? 0, dayMax);
            const shown = day?.games.slice(0, 3) ?? [];
            const more = (day?.games.length ?? 0) - shown.length;
            return (
              <div key={d} role="gridcell" aria-selected={d === date} className="cal-gc">
                <button
                  type="button"
                  data-date={d}
                  className={`cal-cell l${lvl}${d.startsWith(month) ? "" : " out"}${d === today ? " today" : ""}${d === date ? " is-sel" : ""}`}
                  tabIndex={d === date ? 0 : -1}
                  aria-label={dayLabel(d, day)}
                  aria-current={d === today ? "date" : undefined}
                  onClick={() => onSelect(d)}
                  onDoubleClick={() => onOpen(d)}
                >
                  <span className="cal-num">{Number(d.slice(8))}</span>
                  {day ? <span className="cal-hrs" title={formatDuration(day.minutes)}>{shortDur(day.minutes)}</span> : null}
                  {day ? (
                    <span className="cal-thumbs" aria-hidden="true">
                      {shown.map((g) => (
                        <GameArt key={g.gameId} game={artOf(g)} w={28} />
                      ))}
                      {more > 0 ? <span className="cal-more">+{more}</span> : null}
                    </span>
                  ) : null}
                  {day ? <span className="cal-dots" aria-hidden="true">{day.games.slice(0, 3).map((g) => <i key={g.gameId} />)}</span> : null}
                </button>
              </div>
            );
          })}
          <div role="gridcell" className="cal-gc">
            {(() => {
              const min = weekMins.get(w[0]!) ?? 0;
              return (
                <button type="button" tabIndex={-1} className={`cal-wk-chip l${levelFor(min, weekMax)}`} aria-label={`Week of ${dayShort(w[0]!)}: ${min ? formatDuration(min) : "nothing played"}. Open the week.`} title={`Open the week of ${dayShort(w[0]!)}`} onClick={() => onWeek(w[0]!)}>
                  {min ? shortDur(min) : ""}
                </button>
              );
            })()}
          </div>
        </div>
      ))}
    </div>
  );
}

/** "Less … More" for a scale: the five steps, then the hour range of each step. */
export function CalendarLegend({ max, per = "day" }: { max: number; per?: string }) {
  const b = levelBounds(max);
  const ranges = ["None", `Up to ${shortDur(b[0])}`, `to ${shortDur(b[1])}`, `to ${shortDur(b[2])}`, `to ${shortDur(b[3])}`];
  return (
    <div className="cal-legend" role="group" aria-label={`Colour scale per ${per}: ${max > 0 ? ranges.join(", ") : "no play yet"}`}>
      <span aria-hidden="true">Less</span>
      {[0, 1, 2, 3, 4].map((l) => (
        <i key={l} className={`cal-sw l${l}`} title={ranges[l]} aria-hidden="true" />
      ))}
      <span aria-hidden="true">More</span>
      <small aria-hidden="true">{max > 0 ? `Per ${per}: ${ranges.slice(1).join(", ")}` : "No play yet"}</small>
    </div>
  );
}
