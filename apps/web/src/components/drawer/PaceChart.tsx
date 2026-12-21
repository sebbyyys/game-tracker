import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  daysBetween,
  formatDuration,
  formatPercent,
  hasPaceChart,
  paceDateTicks,
  paceFinishDate,
  paceHours,
  paceHourTicks,
  paceMoments,
  paceSummary,
  paceTargetName,
  paceWindow,
  runPace,
  type Game,
  type Pace,
  type PaceMoment,
  type Playthrough,
  type Run,
} from "@gt/core";
import { useSettings } from "../../lib/queries.ts";
import type { PlaySession } from "../../lib/types.ts";
import { useSize } from "../charts/useSize.ts";
import { Skel } from "../ui.tsx";
import { niceDate } from "./shared.tsx";
import "../../styles/wishlist.css";
import "../../styles/pace.css";

const HEIGHT = 200;
const PAD = { l: 44, r: 12, t: 18, b: 24 };

/** The date of a moment as the readout and the table write it; a finish years off is only a month and year. */
const momentDate = (m: PaceMoment, today: string) =>
  m.kind === "finish" && daysBetween(today, m.date) >= 365 ? paceFinishDate(m.date, today) : niceDate(m.date);
const MOMENT_NOTE = { start: "Start", day: "", today: "Today", end: "Run ended", finish: "Estimate" } as const;
const ofTarget = (min: number, target: number) => formatPercent(min / target);

/**
 * The pace of one run: its time added up day by day against the length aimed for, and for the run being played
 * a dashed line to the likely finish. A graph or a table of the same numbers.
 */
export function RunPace({ run, game, pt, today, firstRun }: { run: Run; game: Game; pt: (Playthrough & { sessions: PlaySession[] }) | null; today: string; firstRun: boolean }) {
  const settings = useSettings().data;
  const [view, setView] = useState<"chart" | "table">("chart");
  const pace = useMemo(
    () => (pt && settings ? runPace({ run, playthrough: pt, game, sessions: pt.sessions, settings, today, firstRun }) : null),
    [run, pt, game, settings, today, firstRun],
  );
  if (pt && !settings) return <Skel h={HEIGHT} r={8} />;
  const chart = pace !== null && hasPaceChart(pace);
  return (
    <div className="pc" role="group" aria-label={`Pace of ${run.label}`} data-s={run.status}>
      <div className="wl-hist-bar">
        <h4 className="pc-h">Pace</h4>
        {chart ? (
          <div className="wl-seg" role="group" aria-label="Pace view">
            {(["chart", "table"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
                {v === "chart" ? "Graph" : "Table"}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {pace ? <p className="pc-sum">{paceSummary(pace, today)}</p> : null}
      {!chart ? (
        <p className="wl-hist-empty">The graph needs play dated on at least two days.</p>
      ) : (
        <>
          {view === "chart" ? <PaceGraph pace={pace} today={today} /> : <PaceTable pace={pace} today={today} />}
          {pace.overDatedMin > 0 ? (
            <p className="pc-note">
              Dated play adds up to {paceHours(pace.datedMin)}, more than this run's {paceHours(pace.totalMin)}, so the line is counted back from {paceHours(pace.totalMin)}.
            </p>
          ) : pace.startMin > 0 ? (
            <p className="pc-note">{paceHours(pace.startMin)} isn't dated, so the line starts there.</p>
          ) : null}
        </>
      )}
    </div>
  );
}

/** A line key: solid for time played, dashed for the estimate, so the two never rest on colour alone. */
function Key({ dashed }: { dashed?: boolean }) {
  return (
    <svg width="22" height="8" viewBox="0 0 22 8" aria-hidden="true">
      <line className="pc-line" x1="1" y1="4" x2="21" y2="4" strokeDasharray={dashed ? "5 4" : undefined} />
    </svg>
  );
}

/** Hand-built SVG like the price graph: the pointer (or arrow keys) snaps a crosshair to the nearest moment. */
function PaceGraph({ pace, today }: { pace: Pace; today: string }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const moments = useMemo(() => paceMoments(pace), [pace]);
  const win = paceWindow(pace);
  const { targetMin, totalMin } = pace;

  const w = Math.max(size.width, 240);
  const iw = w - PAD.l - PAD.r;
  const ih = HEIGHT - PAD.t - PAD.b;
  const span = Math.max(1, daysBetween(win.from, win.to));
  const ticks = paceHourTicks(Math.max(totalMin, targetMin ?? 0));
  const top = ticks[ticks.length - 1]!;
  const x = (date: string) => PAD.l + (Math.min(span, daysBetween(win.from, date)) / span) * iw;
  const y = (min: number) => PAD.t + ih - (min / top) * ih;
  const xticks = paceDateTicks(win.from, win.to, iw / 68);

  const r = (n: number) => Math.round(n * 10) / 10;
  let line = `M${r(x(pace.from))} ${r(y(pace.startMin))}`;
  for (const p of pace.points) line += `H${r(x(p.date))}V${r(y(p.totalMin))}`;
  line += `H${r(x(pace.to))}`;

  const nowX = x(pace.to);
  const nowY = y(totalMin);
  // The current total sits above its dot, or under it when the target line runs just above.
  const labelBelow = targetMin !== null && totalMin <= targetMin && nowY - y(targetMin) < 24;

  const at = (m: PaceMoment) => ({ x: x(m.date), y: m.kind === "finish" && win.projectionEnd ? y(win.projectionEnd.totalMin) : y(m.totalMin) });
  const shown = hover === null ? null : (moments[hover] ?? null);
  const nearest = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const px = e.clientX - box.left;
    let best = 0;
    moments.forEach((m, i) => {
      if (Math.abs(at(m).x - px) < Math.abs(at(moments[best]!).x - px)) best = i;
    });
    setHover(best);
  };
  const onKey = (e: KeyboardEvent) => {
    const last = moments.length - 1;
    const next =
      e.key === "ArrowLeft" ? (hover === null ? last : Math.max(0, hover - 1))
      : e.key === "ArrowRight" ? (hover === null ? 0 : Math.min(last, hover + 1))
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next !== null) {
      e.preventDefault();
      setHover(next);
    } else if (e.key === "Escape" && hover !== null) {
      // Closes the readout, not the drawer.
      e.preventDefault();
      e.stopPropagation();
      setHover(null);
    }
  };
  const tipLeft = shown ? Math.min(Math.max(at(shown).x, 82), w - 82) : 0;

  return (
    <>
      <div className="wl-chart" ref={ref} style={{ height: HEIGHT }}>
        <svg
          width={w}
          height={HEIGHT}
          viewBox={`0 0 ${w} ${HEIGHT}`}
          role="group"
          aria-label={`Pace graph: hours played over time${targetMin === null ? "" : ` against ${paceTargetName(pace.target)}, ${paceHours(targetMin)}`}. Left and right arrow keys move between days. The table view lists the same numbers.`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
        >
          <g className="wl-grid">
            {ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={w - PAD.r} y1={y(v)} y2={y(v)} className={v === 0 ? "base" : undefined} />
                <text x={PAD.l - 8} y={y(v)} dy="0.32em" textAnchor="end">
                  {v === 0 ? "0h" : paceHours(v)}
                </text>
              </g>
            ))}
            {xticks.map((t) => {
              const tx = x(t.date);
              return (
                <text key={t.date} x={tx} y={HEIGHT - 6} textAnchor={tx - PAD.l < 20 ? "start" : w - tx < 24 ? "end" : "middle"}>
                  {t.label}
                </text>
              );
            })}
          </g>
          {targetMin !== null ? <line className="pc-target" x1={PAD.l} x2={w - PAD.r} y1={y(targetMin)} y2={y(targetMin)} /> : null}
          <path className="pc-line" d={line} />
          {win.projectionEnd ? (
            <>
              <line className="pc-line pc-proj" x1={nowX} y1={nowY} x2={x(win.projectionEnd.date)} y2={y(win.projectionEnd.totalMin)} strokeDasharray="5 4" />
              {win.clipped ? null : <circle className="pc-goal-dot" cx={x(win.projectionEnd.date)} cy={y(win.projectionEnd.totalMin)} r={4} />}
            </>
          ) : null}
          {targetMin !== null ? (
            <text className="pc-label" x={PAD.l + 6} y={y(targetMin) - 6}>
              {paceTargetName(pace.target)}, {paceHours(targetMin)}
            </text>
          ) : null}
          <circle className="pc-dot" cx={nowX} cy={nowY} r={4} />
          <text className="pc-label pc-now" x={nowX - PAD.l < 64 ? nowX : nowX - 6} y={nowY + (labelBelow ? 16 : -8)} textAnchor={nowX - PAD.l < 64 ? "start" : "end"}>
            {formatDuration(totalMin)}
          </text>
          {shown ? (
            <g pointerEvents="none">
              <line className="wl-cross" x1={at(shown).x} x2={at(shown).x} y1={PAD.t} y2={PAD.t + ih} />
              <circle className="pc-dot" cx={at(shown).x} cy={at(shown).y} r={5} />
            </g>
          ) : null}
          <rect x={PAD.l} y={PAD.t} width={iw + PAD.r} height={ih} fill="transparent" onPointerMove={nearest} onPointerDown={nearest} onPointerLeave={() => setHover(null)} />
        </svg>
        <div aria-live="polite">
          {shown ? (
            <div className="wl-tip" style={{ left: tipLeft }}>
              <div className="wl-tip-d">
                {momentDate(shown, today)}
                {MOMENT_NOTE[shown.kind] ? `, ${MOMENT_NOTE[shown.kind].toLowerCase()}` : ""}
              </div>
              <div className="wl-tip-r">
                <b>{formatDuration(shown.totalMin)}</b>
                <span>{targetMin === null ? "in total" : `${ofTarget(shown.totalMin, targetMin)} of ${paceTargetName(pace.target)}`}</span>
              </div>
              {shown.dayMin > 0 ? (
                <div className="wl-tip-r">
                  <span>{formatDuration(shown.dayMin)} that day</span>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {win.projectionEnd ? (
        <ul className="wl-legend" aria-label="Lines in the graph">
          <li>
            <Key />
            Played
          </li>
          <li>
            <Key dashed />
            {win.clipped ? "Estimate, runs past the graph" : "Estimate"}
          </li>
        </ul>
      ) : null}
    </>
  );
}

function PaceTable({ pace, today }: { pace: Pace; today: string }) {
  const { targetMin } = pace;
  return (
    <div className="wl-hist-tbl pc-tbl" tabIndex={0} role="region" aria-label="Pace table">
      <table>
        {targetMin === null ? null : (
          <caption>
            Target: {paceTargetName(pace.target)}, {paceHours(targetMin)}
          </caption>
        )}
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">That day</th>
            <th scope="col">Total</th>
            {targetMin === null ? null : <th scope="col">Of target</th>}
          </tr>
        </thead>
        <tbody>
          {[...paceMoments(pace)].reverse().map((m) => (
            <tr key={`${m.kind}${m.date}`}>
              <th scope="row">
                <time dateTime={m.date}>{momentDate(m, today)}</time>
              </th>
              <td>{m.kind === "day" ? formatDuration(m.dayMin) : <span className="muted">{MOMENT_NOTE[m.kind]}</span>}</td>
              <td>{formatDuration(m.totalMin)}</td>
              {targetMin === null ? null : <td>{ofTarget(m.totalMin, targetMin)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
