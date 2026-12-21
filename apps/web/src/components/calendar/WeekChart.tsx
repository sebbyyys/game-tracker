import { formatDuration, levelFor, type PlayDay } from "@gt/core";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { addDays, dayShort, mondayOf, shortDur, todayLocal, weekdayShort } from "../../lib/calendar.ts";
import { useTooltip } from "../charts/index.ts";
import { dayLabel, seriesIndex } from "./shared.tsx";

/**
 * A week as seven bars (Monday first), each stacked by game. A game keeps one colour all week and the same place in every bar.
 * Hours sit on top, hovering a part shows the game, and the legend names every game. On a phone the bars lie down.
 */
export function WeekChart({ date, byDate, dayMax, onSelect, onOpen, onMove }: { date: string; byDate: Map<string, PlayDay>; dayMax: number; onSelect: (d: string) => void; onOpen: (d: string) => void; onMove: (key: string) => void }) {
  const start = mondayOf(date);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const days = dates.map((d) => byDate.get(d));
  const idx = seriesIndex(days.filter((d): d is PlayDay => !!d));
  const top = Math.max(60, ...days.map((d) => d?.minutes ?? 0));
  const scale = Math.ceil(top / 60) * 60; // the tallest bar fills at most the whole height, rounded up to a full hour
  const today = todayLocal();
  const { tip, bind } = useTooltip();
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
  // Legend: every game of the week once, in colour order.
  const legend = new Map<number, { title: string; minutes: number }>();
  for (const d of days) for (const g of d?.games ?? []) legend.set(g.gameId, { title: g.title, minutes: (legend.get(g.gameId)?.minutes ?? 0) + g.minutes });
  const legendList = [...legend].sort((a, b) => (idx.get(a[0]) ?? 0) - (idx.get(b[0]) ?? 0) || a[0] - b[0]);
  return (
    <div className="cal-weekview" ref={root} onKeyDown={onKey}>
      <div className="cal-wk" role="group" aria-label={`Week of ${dayShort(start)}`}>
        <div className="cal-axis" aria-hidden="true">
          <span className="cal-wd-h" />
          <span className="cal-wd-plot">
            {[0, 0.5, 1].map((f) => (
              <span key={f} className="cal-tick" style={{ bottom: `${f * 100}%` }}>{f === 0 ? "0" : shortDur(Math.round(scale * f))}</span>
            ))}
          </span>
        </div>
        {dates.map((d, i) => {
          const day = days[i];
          const parts = [...(day?.games ?? [])].sort((a, b) => (idx.get(a.gameId) ?? 0) - (idx.get(b.gameId) ?? 0) || a.gameId - b.gameId);
          return (
            <button key={d} type="button" data-date={d} className={`cal-wd l${levelFor(day?.minutes ?? 0, dayMax)}${d === date ? " is-sel" : ""}${d === today ? " today" : ""}`} tabIndex={d === date ? 0 : -1} aria-label={dayLabel(d, day)} aria-pressed={d === date} onClick={() => onSelect(d)} onDoubleClick={() => onOpen(d)}>
              <span className="cal-wd-h">
                <b>{weekdayShort(d)}</b>
                <span>{Number(d.slice(8))}</span>
              </span>
              <span className="cal-wd-plot">
                <span className="cal-wd-bar" style={{ "--tot": day ? (day.minutes / scale) * 100 : 0 } as React.CSSProperties}>
                  {day ? <span className="cal-wd-total">{shortDur(day.minutes)}</span> : null}
                  {parts.map((g) => (
                    <span
                      key={g.gameId}
                      className="cal-seg"
                      style={{ "--m": g.minutes, "--c": `var(--cal-c${(idx.get(g.gameId) ?? 0) + 1})` } as React.CSSProperties}
                      {...bind(
                        <>
                          <b>{g.title}</b>
                          <br />
                          {formatDuration(g.minutes)} on {dayShort(d)}
                          {g.steamMin && g.manualMin ? <><br />Steam {shortDur(g.steamMin)}, logged {shortDur(g.manualMin)}</> : null}
                        </>,
                      )}
                    />
                  ))}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {legendList.length ? (
        <ul className="cal-key" aria-label="Games this week">
          {legendList.map(([id, g]) => (
            <li key={id}>
              <i className="cal-swatch" style={{ "--c": `var(--cal-c${(idx.get(id) ?? 0) + 1})` } as React.CSSProperties} aria-hidden="true" />
              <span className="cal-key-t" title={g.title}>{g.title}</span>
              <span className="cal-key-h">{shortDur(g.minutes)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="cal-key-empty">Nothing was played this week.</p>
      )}
      {tip}
    </div>
  );
}
