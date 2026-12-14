import type { CSSProperties, ReactNode } from "react";
import { useTooltip } from "../charts/index.ts";

export interface WBarRow {
  key: string;
  label: string;
  value: number;
  /** Text shown after the bar. */
  display: ReactNode;
  tip: ReactNode;
  /** Makes the label a button (opens the game drawer). */
  onOpen?: () => void;
}

/**
 * Local variant of HBarList: wide label column that wraps on phones, one value after the bar.
 * The shared HBarList has a fixed 62px label column, too narrow for platform, genre and game names.
 */
export function WBars({ rows, color, ariaLabel }: { rows: WBarRow[]; color: string; ariaLabel: string }) {
  const { tip, bind } = useTooltip();
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="wr-bars" aria-label={ariaLabel} style={{ ["--c" as string]: color }}>
      {rows.map((r) => (
        <li key={r.key} {...bind(r.tip)}>
          {r.onOpen ? (
            <button type="button" className="lbl" onClick={r.onOpen} title={r.label}>{r.label}</button>
          ) : (
            <span className="lbl" tabIndex={0} title={r.label}>{r.label}</span>
          )}
          <span className="trk">{r.value ? <i className="grow-x" style={{ "--p": r.value / max } as CSSProperties} /> : null}</span>
          <span className="n">{r.display}</span>
        </li>
      ))}
      {tip}
    </ul>
  );
}
