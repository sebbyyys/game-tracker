import type { CSSProperties, ReactNode } from "react";
import { useSize } from "./useSize.ts";
import { useTooltip } from "./Tooltip.tsx";

export interface GoalSegment {
  /** Axis label, e.g. "Apr". */
  label: string;
  /** Games in this segment (segment width). */
  value: number;
  tip: ReactNode;
  ariaLabel: string;
  current?: boolean;
}

/**
 * Goal bar: one segment per period sized by value, dashed goal line, "N by today" tick, axis labels.
 * Segments are focusable and show a tooltip. Zero-value periods draw nothing.
 */
export function GoalBar({
  segments,
  goal,
  expected,
  expectedTip,
  ariaLabel,
  animate,
}: {
  segments: GoalSegment[];
  goal: number;
  /** Where the "by today" tick sits (games); null hides it. */
  expected: number | null;
  expectedTip?: ReactNode;
  ariaLabel: string;
  /** Grow the segments in from the left (once). */
  animate?: boolean;
}) {
  const [ref, { width: W }] = useSize<HTMLDivElement>();
  const { tip, bind } = useTooltip();
  const scale = Math.max(goal, segments.reduce((a, s) => a + s.value, 0), 1);
  const x = (v: number) => (v / scale) * W;
  let cum = 0;
  const placedSegs = segments.flatMap((s, i) => {
    if (!s.value) return [];
    const left = x(cum);
    cum += s.value;
    return [{ s, i, left, w: x(s.value) - 2 }];
  });
  const curIdx = segments.findIndex((s) => s.current);
  const approx = 26;
  const placed: typeof placedSegs = [];
  const cur = placedSegs.find((p) => p.i === curIdx);
  if (cur) placed.push(cur);
  placedSegs
    .filter((p) => p.i !== curIdx && p.w >= 22)
    .forEach((p) => {
      if (placed.every((q) => p.left + approx + 6 <= q.left || p.left >= q.left + approx + 6)) placed.push(p);
    });
  // One game's width (five when games would be slivers), for looks that draw the bar in cells.
  const unit = x(1) < 8 ? x(5) : x(1);
  return (
    <div ref={ref}>
      {W > 0 ? (
        <>
          <div className={`gbar${animate ? " in" : ""}`} role="group" aria-label={ariaLabel} style={{ "--unit": `${unit}px` } as CSSProperties}>
            <div className="trk" style={{ width: W }} />
            {placedSegs.map(({ s, i, left, w }) => (
              <div key={i} className={`seg${s.current ? " cur" : ""}`} style={{ left, width: w, ["--i" as string]: i }} tabIndex={0} role="img" aria-label={s.ariaLabel} {...bind(s.tip)}>
                {w >= 18 ? s.value : ""}
              </div>
            ))}
            <div className="ref goalline" style={{ left: x(goal) - 1 }}>
              <span>Goal {goal}</span>
            </div>
            {expected !== null ? (
              <div className="ref exp" style={{ left: x(expected) }} tabIndex={0} role="img" aria-label={`${expected} by today`} {...bind(expectedTip)}>
                <span>{expected} by today</span>
              </div>
            ) : null}
          </div>
          <div className="gaxis" aria-hidden="true">
            {placed.map((p) => (
              <span key={p.i} className={p.i === curIdx ? "cur" : ""} style={{ left: p.left }}>
                {p.s.label}
              </span>
            ))}
          </div>
        </>
      ) : (
        <div style={{ height: 96 }} />
      )}
      {tip}
    </div>
  );
}
