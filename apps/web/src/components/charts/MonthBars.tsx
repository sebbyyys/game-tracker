import type { ReactNode } from "react";
import { useSize } from "./useSize.ts";
import { useTooltip } from "./Tooltip.tsx";
import { offLine } from "./figure.ts";

export interface MonthBar {
  /** Short axis label, e.g. "Aug" (first letter only on narrow charts). */
  label: string;
  /** Full name for the accessible label, e.g. "August 2026". */
  fullLabel: string;
  value: number;
  tip: ReactNode;
  /** Emphasised bar (current month): --mo-cur plus a value label. */
  current?: boolean;
}

/**
 * Vertical bars, one per month: thin marks with 4px rounded tops, recessive grid, one axis.
 * Value labels on the maximum and on the current bar. Fills its parent (give it a height).
 * Each column is a focusable hit target with a tooltip. Green is completions. `animate` grows the bars in from the baseline (once).
 */
export function MonthBars({ bars, ariaLabel, className = "", animate }: { bars: MonthBar[]; ariaLabel: string; className?: string; animate?: boolean }) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const { tip, bind } = useTooltip();
  const W = Math.max(240, width);
  const H = Math.max(160, height || 172);
  const padL = 22, padB = 22, padT = 18;
  const max = Math.max(...bars.map((b) => b.value), 0);
  const top = Math.max(2, Math.ceil(max / 2) * 2);
  const bw = (W - padL) / bars.length;
  const barW = Math.min(16, bw * 0.5);
  const y = (v: number) => H - padB - (v / top) * (H - padB - padT);
  return (
    <div className={`chart ${className}`} ref={ref}>
      {width > 0 ? (
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={ariaLabel}>
          {[top / 2, top].map((t) => (
            <g key={t}>
              <line className="gl" x1={padL} x2={W} y1={y(t)} y2={y(t)} />
              <text className="ax" x={padL - 8} y={y(t) + 4} textAnchor="end">{t}</text>
            </g>
          ))}
          <text className="ax" x={padL - 8} y={y(0) + 4} textAnchor="end">0</text>
          {bars.map((b, i) => {
            const cx = padL + bw * i + bw / 2;
            const h = H - padB - y(b.value);
            const bx = cx - barW / 2;
            const r = Math.min(4, h);
            return (
              <g key={i}>
                <rect className="hit" x={padL + bw * i} y={padT} width={bw} height={H - padB - padT} tabIndex={0} role="img" aria-label={`${b.fullLabel}: ${b.value}`} {...bind(b.tip)} />
                {b.value > 0 ? (
                  <path className={`bar${b.current ? " cur" : ""}${animate ? " in" : ""}`} style={{ ["--i" as string]: i }} pointerEvents="none" d={`M${bx},${H - padB} v${-(h - r)} q0,${-r} ${r},${-r} h${barW - 2 * r} q${r},0 ${r},${r} v${h - r} z`} />
                ) : null}
                {b.value === max || b.current ? (
                  <text className="vl" x={cx} y={offLine(y(b.value) - 6, [y(top / 2), y(top)])} textAnchor="middle">{b.value}</text>
                ) : null}
                <text className={`ax${b.current ? " cur" : ""}`} x={cx} y={H - 5} textAnchor="middle">{W < 400 ? b.label[0] : b.label}</text>
              </g>
            );
          })}
          <line className="bl" x1={padL} x2={W} y1={H - padB + 0.5} y2={H - padB + 0.5} />
        </svg>
      ) : null}
      {tip}
    </div>
  );
}
