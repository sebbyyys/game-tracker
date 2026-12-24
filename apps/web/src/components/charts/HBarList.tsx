import type { ReactNode } from "react";
import { useTooltip } from "./Tooltip.tsx";

export interface HBarRow {
  key: string;
  label: string;
  /** A short word after the label, for what the colour alone would say. */
  tag?: string;
  /** Bar length value (compared against the list maximum). */
  value: number;
  /** Bar colour token, e.g. "var(--len-1)". Text never takes it. */
  color: string;
  /** Parts of `value`, drawn over the bar from the same end, each a part of the one before it. */
  layers?: { value: number; color: string }[];
  /** Right-aligned value cells after the bar. */
  cells: ReactNode[];
  tip: ReactNode;
}

/**
 * Label | bar | numbers rows (the mockup's `.sm` grid). `headers` names the number columns.
 * `variant="scores"` uses the narrow label column. Rows are focusable and show a tooltip.
 */
export function HBarList({ rows, headers, variant, labelHeader = "", animate, hideHeader }: { rows: HBarRow[]; headers: string[]; variant?: "scores"; labelHeader?: string; animate?: boolean; hideHeader?: boolean }) {
  const { tip, bind } = useTooltip();
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className={`sm${variant === "scores" ? " scores" : ""}`}>
      {hideHeader ? null : (
        <>
          <span className="hd">{labelHeader}</span>
          <span className="hd" />
          {headers.map((h) => (
            <span key={h} className="hd n">{h}</span>
          ))}
        </>
      )}
      {rows.map((r, n) => (
        <div key={r.key} className="row" {...bind(r.tip)}>
          <span className={`lbl${/^\d+$/.test(r.label) ? " num" : ""}`} tabIndex={0}>{r.label}{r.tag ? <> <span className="sm-tag">{r.tag}</span></> : null}</span>
          <span className={`trk${r.layers ? " layered" : ""}`}>
            {[r, ...(r.layers ?? [])].map((b, i) => (b.value ? <i key={i} className={animate ? "in" : undefined} style={{ width: `${(b.value / max) * 100}%`, ["--c" as string]: b.color, ["--i" as string]: n }} /> : null))}
          </span>
          {r.cells.map((c, i) => (
            <span key={i} className="n">{c}</span>
          ))}
        </div>
      ))}
      {tip}
    </div>
  );
}
