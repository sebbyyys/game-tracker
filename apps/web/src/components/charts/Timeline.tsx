import type { ReactNode } from "react";
import { addDays, daysBetween, type TimelineState, type TimelineWindow } from "@gt/core";
import { useTooltip } from "./Tooltip.tsx";
import "../../styles/timeline.css";

export const TIMELINE_STATES: { state: TimelineState; label: string }[] = [
  { state: "finished", label: "Finished" },
  { state: "playing", label: "Playing" },
  { state: "onHold", label: "On hold" },
];

const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const monthShort = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the tooltip says about a bar: "Started 12 Dec, finished 3 Jan, 23 days". */
export function timelineSummary(r: TimelineWindow["rows"][number]): string {
  if (r.state === "finished" && !r.startKnown) return `Finished ${dayMonth(r.end)}, start date unknown`;
  const days = plural(daysBetween(r.start, r.end) + 1, "day", "days");
  if (r.state === "finished") return `Started ${dayMonth(r.start)}, finished ${dayMonth(r.end)}, ${days}`;
  return `Started ${dayMonth(r.start)}, ${r.state === "onHold" ? "on hold" : "still playing"}, ${days}`;
}

/**
 * Gantt-style play timeline: months along the top, one row per game, a bar from start to finish. Finished bars are solid
 * green, playing bars are blue and fade out at the right (still open), on-hold bars are hatched amber. The fill style
 * says the state as well as the hue. Titles stay put while the chart scrolls sideways on a phone.
 */
export function Timeline({ window: w, today, onOpen, ariaLabel }: { window: TimelineWindow; today: string; onOpen: (gameId: number) => void; ariaLabel: string }) {
  const { tip, bind } = useTooltip();
  const total = daysBetween(w.from, w.to) + 1;
  const pct = (iso: string) => (daysBetween(w.from, iso) / total) * 100;
  const ticks: { at: number; label: string }[] = [];
  for (let d = w.from.slice(8) === "01" ? w.from : `${addDays(`${w.from.slice(0, 7)}-01`, 32).slice(0, 7)}-01`; d <= w.to; d = `${addDays(d, 32).slice(0, 7)}-01`) {
    ticks.push({ at: pct(d), label: monthShort(d) });
  }
  const todayAt = today >= w.from && today <= w.to ? pct(today) + (0.5 / total) * 100 : null;
  return (
    <div className="tl" role="group" aria-label={ariaLabel}>
      <ul className="tl-legend" aria-label="Bar colours">
        {TIMELINE_STATES.map((s) => (
          <li key={s.state}><span className={`tl-sw ${s.state}`} />{s.label}</li>
        ))}
        {todayAt != null ? <li><span className="tl-sw today" />Today</li> : null}
      </ul>
      <div className="tl-scroll">
        <div className="tl-grid">
          <div className="tl-lines" aria-hidden="true">
            {ticks.map((t) => <span key={t.at} className="tl-line" style={{ left: `${t.at}%` }} />)}
            {todayAt != null ? <span className="tl-today" style={{ left: `${todayAt}%` }} /> : null}
          </div>
          <div className="tl-row tl-head">
            <div className="tl-title" />
            <div className="tl-track" aria-hidden="true">
              {ticks.map((t) => <span key={t.at} className="tl-tick" style={{ left: `${t.at}%` }}>{t.label}</span>)}
            </div>
          </div>
          {w.rows.map((r, i) => {
            const left = pct(r.barStart);
            const width = ((daysBetween(r.barStart, r.barEnd) + 1) / total) * 100;
            const content: ReactNode = (
              <>
                <b>{r.title}</b>
                <br />
                {timelineSummary(r)}
                {r.clippedStart || r.clippedEnd ? <><br />Runs past the edge of this view</> : null}
              </>
            );
            const unknown = r.state === "finished" && !r.startKnown;
            return (
              <div className="tl-row" key={`${r.gameId}-${r.start}-${i}`}>
                <button type="button" className="tl-title" onClick={() => onOpen(r.gameId)} title={r.title}>{r.title}</button>
                <div className="tl-track">
                  <button
                    type="button"
                    className={`tl-bar ${r.state}${unknown ? " unk" : ""}${r.clippedStart ? " cs" : ""}${r.clippedEnd ? " ce" : ""}`}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    aria-label={`${r.title}: ${timelineSummary(r)}`}
                    onClick={() => onOpen(r.gameId)}
                    {...bind(content)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {tip}
    </div>
  );
}
