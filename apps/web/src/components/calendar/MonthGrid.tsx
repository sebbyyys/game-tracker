import { formatDuration, levelBounds, levelFor, weekGoalMark, type PlayDay } from "@gt/core";
import { Check } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { dayShort, monthWeeks, shortDur, todayLocal, weekdayShort } from "../../lib/calendar.ts";
import { Icon } from "../ui.tsx";
import { dayLabel, seriesIndex } from "./shared.tsx";

const HEAD = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"].map(weekdayShort); // Monday first

/**
 * One month as a grid of days (Monday first). Each day shows its number, the time played and up to two game chips in the game's colour (then "+N more"); the fill is
 * the time (four steps of one hue). On a phone the cell is just the number and one coloured dot per game. It is an ARIA grid with one tab stop: arrows move by a day or a week, PageUp/PageDown by a month, Enter opens the day.
 */
export function MonthGrid({ date, byDate, dayMax, weekMins, weekMax, goalHours, onWeek, onSelect, onOpen, onMove }: { date: string; byDate: Map<string, PlayDay>; dayMax: number; weekMins: Map<string, number>; weekMax: number; goalHours: number | null; onWeek: (monday: string) => void; onSelect: (d: string) => void; onOpen: (d: string) => void; onMove: (key: string) => void }) {
  const { weeks } = monthWeeks(date);
  const month = date.slice(0, 7);
  const today = todayLocal();
  // One colour per game for the whole month, the same order as the week chart.
  const idx = seriesIndex(weeks.flat().map((d) => byDate.get(d)).filter((d): d is PlayDay => !!d));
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
            const games = [...(day?.games ?? [])].sort((a, b) => b.minutes - a.minutes || a.gameId - b.gameId);
            const shown = games.slice(0, 2);
            const more = games.length - shown.length;
            const col = (id: number) => ({ "--c": `var(--cal-c${(idx.get(id) ?? 0) + 1})` }) as React.CSSProperties;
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
                    <span className="cal-chips" aria-hidden="true">
                      {shown.map((g) => (
                        <span key={g.gameId} className="cal-gchip" style={col(g.gameId)}>
                          <i />
                          <span>{g.title}</span>
                        </span>
                      ))}
                      {more > 0 ? <span className="cal-more">+{more} more</span> : null}
                    </span>
                  ) : null}
                  {day ? <span className="cal-dots" aria-hidden="true">{games.slice(0, 3).map((g) => <i key={g.gameId} style={col(g.gameId)} />)}</span> : null}
                </button>
              </div>
            );
          })}
          <div role="gridcell" className="cal-gc">
            {(() => {
              const min = weekMins.get(w[0]!) ?? 0;
              const mark = weekGoalMark(min, goalHours, w[0]!, today);
              const goal = mark ? shortDur(Math.round(goalHours! * 60)) : "";
              const goalSays = !mark ? "" : mark.met ? ` Reached the weekly goal of ${goal}.` : ` ${min ? shortDur(min) : "0h"} of the ${goal} weekly goal so far.`;
              return (
                <button type="button" tabIndex={-1} className={`cal-wk-chip l${levelFor(min, weekMax)}${mark ? " goal" : ""}`} aria-label={`Week of ${dayShort(w[0]!)}: ${min ? formatDuration(min) : "nothing played"}.${goalSays} Show the week.`} title={`Summary of the week of ${dayShort(w[0]!)}`} onClick={() => onWeek(w[0]!)}>
                  {mark?.met ? <Icon icon={Check} size={16} /> : null}
                  {mark ? <span>{min ? shortDur(min) : "0h"}</span> : min ? shortDur(min) : ""}
                  {mark?.current ? <span className="cal-wk-of">of {goal}</span> : null}
                </button>
              );
            })()}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Under the month, while a weekly hours goal is set: what the tick means. A phone has no week column, so there the line
 * itself says how this week is going and which weeks reached the goal.
 */
export function WeekGoalNote({ date, goalHours, weekMins }: { date: string; goalHours: number; weekMins: Map<string, number> }) {
  const today = todayLocal();
  const marks = monthWeeks(date).weeks.map((w) => ({ monday: w[0]!, min: weekMins.get(w[0]!) ?? 0 })).map((w) => ({ ...w, mark: weekGoalMark(w.min, goalHours, w.monday, today) }));
  const goal = shortDur(Math.round(goalHours * 60));
  const now = marks.find((w) => w.mark?.current);
  const reached = marks.filter((w) => w.mark?.met && !w.mark.current).map((w) => dayShort(w.monday));
  const list = reached.length > 1 ? `${reached.slice(0, -1).join(", ")} and ${reached.at(-1)}` : reached[0];
  return (
    <p className="cal-goal">
      <span className="cal-goal-wide">
        <Icon icon={Check} size={14} /> Week reached your {goal} goal. Past weeks are checked against today's goal.
      </span>
      <span className="cal-goal-phone">
        Weekly goal {goal}.{now ? ` This week ${now.min ? shortDur(now.min) : "0h"}${now.mark!.met ? ", reached" : " so far"}.` : ""}
        {list ? ` Reached in the ${reached.length === 1 ? "week" : "weeks"} of ${list}.` : now ? "" : " No week shown here reached it."} Past weeks are checked against today's goal.
      </span>
    </p>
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
    </div>
  );
}
