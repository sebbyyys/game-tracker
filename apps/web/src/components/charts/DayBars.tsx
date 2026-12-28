import type { ReactNode } from "react";
import { useSize } from "./useSize.ts";
import { useTooltip } from "./Tooltip.tsx";

export interface TimeBar {
  /** Short axis label, e.g. "5 Oct". */
  label: string;
  /** Accessible name, e.g. "Week of 5 October". */
  fullLabel: string;
  /** Minutes played. */
  minutes: number;
  tip: ReactNode;
  current?: boolean;
}

const fmt = (m: number) => (m % 60 === 0 ? `${m / 60}h` : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`);
const STEPS = [30, 60, 120, 180, 240, 360, 480, 600, 900, 1200, 1800, 2400, 3600];

/**
 * Vertical bars of minutes played (one per day or week): thin marks with 4px rounded tops, recessive grid,
 * one axis in hours. Labelled on the maximum and the current bar. Fills its parent (give it a height).
 */
export function DayBars({ bars, ariaLabel, className = "", hue = "done", animate, labelEvery }: { bars: TimeBar[]; ariaLabel: string; className?: string; hue?: "done" | "play"; animate?: boolean; /** Label every nth bar from the first, instead of as many as fit counting back from the last. */ labelEvery?: number }) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const { tip, bind } = useTooltip();
  const W = Math.max(240, width);
  const H = Math.max(160, height || 172);
  const padB = 22, padT = 18;
  const max = Math.max(...bars.map((b) => b.minutes), 0);
  // Hours of the day often tie: their chart writes the figure once, so two don't run into each other.
  const peak = labelEvery ? bars.findIndex((b) => b.minutes === max) : -1;
  const top = STEPS.find((s) => s >= max) ?? Math.ceil(max / 600) * 600;
  // Room for "1h 30m" on the axis; "3h" and "30m" need less.
  const padL = fmt(top / 2).length > 4 ? 48 : 34;
  const bw = (W - padL) / bars.length;
  const barW = Math.min(16, bw * 0.5);
  const y = (v: number) => H - padB - (v / top) * (H - padB - padT);
  const every = bw < 44 ? 2 : 1;
  // The figures over the tallest bar and this one are wider than a bar on a phone: each sits above every bar it reaches over, and clear of the other.
  const figures = new Map<number, { x: number; y: number; text: string; half: number }>();
  const labelled = bars.map((b, i) => ({ ...b, i })).filter((b) => b.minutes > 0 && (b.minutes === max ? peak < 0 || b.i === peak : b.current));
  for (const b of labelled.sort((m, n) => n.minutes - m.minutes)) {
    const text = fmt(b.minutes);
    const half = text.length * 3.8;
    const x = Math.min(padL + bw * b.i + bw / 2, W - half);
    const under = Math.max(...bars.filter((_, j) => Math.abs(padL + bw * j + bw / 2 - x) < half + barW / 2).map((o) => o.minutes));
    let at = y(under) - 6;
    const near = [...figures.values()].find((f) => Math.abs(f.x - x) < f.half + half && Math.abs(f.y - at) < 13);
    if (near && near.text === text) continue;
    if (near) at = near.y - 13;
    figures.set(b.i, { x, y: at, text, half });
  }
  return (
    <div className={`chart ${hue === "play" ? "play " : ""}${className}`} ref={ref}>
      {width > 0 ? (
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={ariaLabel}>
          {[top / 2, top].map((t) => (
            <g key={t}>
              <line className="gl" x1={padL} x2={W} y1={y(t)} y2={y(t)} />
              <text className="ax" x={padL - 8} y={y(t) + 4} textAnchor="end">{fmt(t)}</text>
            </g>
          ))}
          <text className="ax" x={padL - 8} y={y(0) + 4} textAnchor="end">0</text>
          {bars.map((b, i) => {
            const cx = padL + bw * i + bw / 2;
            const h = H - padB - y(b.minutes);
            const bx = cx - barW / 2;
            const r = Math.min(4, h, barW / 2);
            const showLabel = labelEvery ? i % labelEvery === 0 : (bars.length - 1 - i) % every === 0;
            return (
              <g key={i}>
                <rect className="hit" x={padL + bw * i} y={padT} width={bw} height={H - padB - padT} tabIndex={0} role="img" aria-label={`${b.fullLabel}: ${fmt(b.minutes)}`} {...bind(b.tip)} />
                {b.minutes > 0 ? (
                  <path className={`bar${b.current ? " cur" : ""}${animate ? " in" : ""}`} style={{ ["--i" as string]: i }} pointerEvents="none" d={`M${bx},${H - padB} v${-(h - r)} q0,${-r} ${r},${-r} h${barW - 2 * r} q${r},0 ${r},${r} v${h - r} z`} />
                ) : null}
                {figures.has(i) ? <text className="vl" x={figures.get(i)!.x} y={figures.get(i)!.y} textAnchor="middle">{figures.get(i)!.text}</text> : null}
                {showLabel ? (
                  // Evenly spaced labels start at the axis, clear of its "0".
                  <text className={`ax${b.current ? " cur" : ""}`} x={labelEvery && i === 0 ? padL : cx} y={H - 5} textAnchor={labelEvery && i === 0 ? "start" : "middle"}>{b.label}</text>
                ) : null}
              </g>
            );
          })}
          <line className="bl" x1={padL} x2={W} y1={y(0) + 0.5} y2={y(0) + 0.5} />
        </svg>
      ) : null}
      {tip}
    </div>
  );
}
