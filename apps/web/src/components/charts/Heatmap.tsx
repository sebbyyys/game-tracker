import type { ReactNode } from "react";
import { useSize } from "./useSize.ts";
import { useTooltip } from "./Tooltip.tsx";

export interface HeatDay {
  date: string;
  /** Intensity 0 (none) to 4. */
  level: 0 | 1 | 2 | 3 | 4;
  tip: ReactNode;
}

const DAY_LABELS: [number, string][] = [[0, "Mon"], [2, "Wed"], [4, "Fri"]];
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }));

/**
 * A GitHub-style grid: one column per week (Monday first), one row per day, one hue in four steps plus an empty step.
 * `days` starts on a Monday. Cells size to the width (5 to 18px) with 2px between them; the grid scrolls sideways if it
 * still doesn't fit. Hover shows the day; the Table view next to it carries the same numbers for keyboard and screen readers.
 */
export function Heatmap({ days, ariaLabel, className = "" }: { days: HeatDay[]; ariaLabel: string; className?: string }) {
  const [ref, { width }] = useSize<HTMLDivElement>();
  const { tip, bind } = useTooltip();
  const weeks = Math.ceil(days.length / 7);
  const gap = 2, padL = 30, padT = 18;
  const cell = Math.max(5, Math.min(18, Math.floor((width - padL + gap) / Math.max(weeks, 1)) - gap));
  const step = cell + gap;
  const W = padL + weeks * step - gap;
  const H = padT + 7 * step - gap;
  // A month name above the first week that starts in it, unless it would sit right on top of the one before.
  const labels: { col: number; name: string }[] = [];
  for (let c = 0, last = -9; c < weeks; c++) {
    const m = Number(days[c * 7]?.date.slice(5, 7)) - 1;
    if (c > 0 && m === Number(days[(c - 1) * 7]?.date.slice(5, 7)) - 1) continue;
    if (c === 0 && [1, 2].some((k) => days[k * 7] && Number(days[k * 7]!.date.slice(5, 7)) - 1 !== m)) continue;
    if (c - last < 3) continue;
    labels.push({ col: c, name: MONTHS[m] ?? "" });
    last = c;
  }
  return (
    <div className={`heat ${className}`}>
      <div className="heat-scroll chart" ref={ref}>
        {width > 0 ? (
          <svg width={Math.max(W, 1)} height={H} viewBox={`0 0 ${Math.max(W, 1)} ${H}`} role="img" aria-label={ariaLabel}>
            {DAY_LABELS.map(([row, name]) => (
              <text key={name} className="ax" x={0} y={padT + row * step + cell - 1}>{name}</text>
            ))}
            {labels.map((l) => (
              <text key={l.col} className="ax" x={padL + l.col * step} y={11}>{l.name}</text>
            ))}
            {days.map((d, i) => (
              <rect key={d.date} className={`hc l${d.level}`} x={padL + Math.floor(i / 7) * step} y={padT + (i % 7) * step} width={cell} height={cell} rx={2} {...bind(d.tip)} />
            ))}
          </svg>
        ) : null}
      </div>
      <div className="heat-key" aria-hidden="true">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((l) => (
          <svg key={l} width="12" height="12"><rect className={`hc l${l}`} width="12" height="12" rx="2" /></svg>
        ))}
        <span>More</span>
      </div>
      {tip}
    </div>
  );
}
