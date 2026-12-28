import type { ReactNode } from "react";
import { useSize } from "./useSize.ts";
import { useTooltip } from "./Tooltip.tsx";
import { figureAt, offLine } from "./figure.ts";

export interface BarSeries {
  name: string;
  /** Mark colour token, e.g. "var(--h-play)". Text never takes it. */
  color: string;
}

export interface BarGroup {
  /** Axis label, e.g. "Oct". */
  label: string;
  /** Accessible name, e.g. "October 2026". */
  fullLabel: string;
  /** One value per series. */
  values: number[];
  tip: ReactNode;
  current?: boolean;
}

const MINUTE_STEPS = [30, 60, 120, 180, 240, 360, 480, 600, 900, 1200, 1800, 2400, 3600];

/** Minutes as the axis writes them: 30m, 2h, 1h 30m. */
export const minutesShort = (m: number) => (m % 60 === 0 ? `${m / 60}h` : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`);

/**
 * Vertical bars, one group per category and one bar per series (up to three): thin marks with 4px rounded data ends,
 * 2px between bars, recessive grid, one axis starting at zero. The largest bar of each series and the current group carry
 * their value; a legend names the series when there is more than one. Fills its parent's width (give it a height).
 * Each group is a focusable hit target with a tooltip. `band` shades a range of values behind the bars; say what it is
 * in text next to the chart.
 */
export function GroupedBars({
  groups,
  series,
  ariaLabel,
  className = "",
  unit = "count",
  labelW = 34,
  animate,
  band,
}: {
  groups: BarGroup[];
  series: BarSeries[];
  ariaLabel: string;
  className?: string;
  unit?: "count" | "minutes";
  /** Width one axis label needs: labels thin out to every n-th group so none overlap. */
  labelW?: number;
  animate?: boolean;
  band?: { from: number; to: number };
}) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const { tip, bind } = useTooltip();
  const W = Math.max(240, width);
  const H = Math.max(160, height || 172);
  const fmt = unit === "minutes" ? minutesShort : (n: number) => String(n);
  const padL = unit === "minutes" ? 34 : 22, padB = 22, padT = 18, gap = 2;
  const max = Math.max(...groups.flatMap((g) => g.values), band?.to ?? 0, 0);
  const top = unit === "minutes" ? (MINUTE_STEPS.find((s) => s >= max) ?? Math.ceil(max / 600) * 600) : Math.max(2, Math.ceil(max / 2) * 2);
  const bw = (W - padL) / Math.max(groups.length, 1);
  const n = series.length;
  const barW = Math.max(3, Math.min(n > 1 ? 12 : 16, (bw * 0.78 - gap * (n - 1)) / n));
  const groupW = barW * n + gap * (n - 1);
  const y = (v: number) => H - padB - (v / top) * (H - padB - padT);
  const every = Math.max(1, Math.ceil(labelW / bw));
  const seriesMax = series.map((_, s) => Math.max(...groups.map((g) => g.values[s] ?? 0), 0));
  const maxAt = series.map((_, s) => groups.findIndex((g) => (g.values[s] ?? 0) === seriesMax[s] && seriesMax[s]! > 0));
  // Every bar, left to right, so a figure can keep clear of its neighbours.
  const boxes = groups.flatMap((g, i) => series.map((_, k) => ({ x: padL + bw * i + bw / 2 - groupW / 2 + k * (barW + gap), w: barW, top: y(g.values[k] ?? 0) })));
  const place = (i: number, text: string) => {
    const at = figureAt(boxes, i, text, W + 15);
    return { x: at.x, y: offLine(at.y, [y(top / 2), y(top)]) };
  };
  return (
    <div className={`gbars ${className}`}>
      {n > 1 ? (
        <ul className="legend" aria-label="Series">
          {series.map((s) => (
            <li key={s.name}><span className="sw" style={{ background: s.color }} />{s.name}</li>
          ))}
        </ul>
      ) : null}
      <div className="chart gb-plot" ref={ref}>
        {width > 0 ? (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={ariaLabel}>
            {band ? (
              <g aria-hidden="true" pointerEvents="none">
                <rect className="band" x={padL} width={W - padL} y={y(band.to)} height={y(band.from) - y(band.to)} />
                {[...new Set([band.from, band.to])].filter((v) => v > 0).map((v) => <line key={v} className="band-edge" x1={padL} x2={W} y1={y(v)} y2={y(v)} />)}
              </g>
            ) : null}
            {[top / 2, top].map((t) => (
              <g key={t}>
                <line className="gl" x1={padL} x2={W} y1={y(t)} y2={y(t)} />
                <text className="ax" x={padL - 8} y={y(t) + 4} textAnchor="end">{fmt(t)}</text>
              </g>
            ))}
            <text className="ax" x={padL - 8} y={y(0) + 4} textAnchor="end">0</text>
            {groups.map((g, i) => {
              const cx = padL + bw * i + bw / 2;
              const x0 = cx - groupW / 2;
              return (
                <g key={i}>
                  <rect className="hit" x={padL + bw * i} y={padT} width={bw} height={H - padB - padT} tabIndex={0} role="img" aria-label={`${g.fullLabel}: ${series.map((s, k) => `${s.name} ${fmt(g.values[k] ?? 0)}`).join(", ")}`} {...bind(g.tip)} />
                  {series.map((s, k) => {
                    const v = g.values[k] ?? 0;
                    if (v <= 0) return null;
                    const h = H - padB - y(v);
                    const bx = x0 + k * (barW + gap);
                    const r = Math.min(4, h, barW / 2);
                    const label = maxAt[k] === i || g.current;
                    return (
                      <g key={k} pointerEvents="none">
                        <path className={`bar gb${animate ? " in" : ""}`} style={{ fill: s.color, ["--i" as string]: i }} d={`M${bx},${H - padB} v${-(h - r)} q0,${-r} ${r},${-r} h${barW - 2 * r} q${r},0 ${r},${r} v${h - r} z`} />
                        {label ? <text className="vl" {...place(i * n + k, fmt(v))} textAnchor="middle">{fmt(v)}</text> : null}
                      </g>
                    );
                  })}
                  {(groups.length - 1 - i) % every === 0 ? (
                    <text className={`ax${g.current ? " cur" : ""}`} x={cx} y={H - 5} textAnchor="middle">{g.label}</text>
                  ) : null}
                </g>
              );
            })}
            <line className="bl" x1={padL} x2={W} y1={H - padB + 0.5} y2={H - padB + 0.5} />
          </svg>
        ) : null}
        {tip}
      </div>
    </div>
  );
}
