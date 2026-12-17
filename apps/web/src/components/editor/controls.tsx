import { RECOMMEND, TARGETS, type Recommend, type Target } from "@gt/core";
import "../../styles/actions.css";

/** The three small choosers the editor and the Start playing / Mark complete confirmations share. Clicking the chosen one again clears score and recommend. */

export function TargetPicker({ value, onChange, labelId, hint }: { value: Target; onChange: (t: Target) => void; labelId: string; hint?: string }) {
  return (
    <>
      <span className="lbl" id={labelId}>
        Target
      </span>
      <div className="seg-ctl lg act-seg" role="group" aria-labelledby={labelId}>
        {TARGETS.map((t) => (
          <button type="button" key={t} aria-pressed={value === t} onClick={() => value !== t && onChange(t)}>
            {t}
          </button>
        ))}
      </div>
      {hint ? <span className="hint">{hint}</span> : <span className="hint" />}
    </>
  );
}

export function ScorePicker({ value, onChange, labelId, disabled, hint }: { value: number | null; onChange: (n: number | null) => void; labelId: string; disabled?: boolean; hint?: React.ReactNode }) {
  return (
    <>
      <span className="lbl" id={labelId}>
        Score
      </span>
      <div className="seg-ctl lg act-seg act-score" role="group" aria-labelledby={labelId}>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
          <button type="button" key={n} className="num" aria-pressed={value === n} disabled={disabled} onClick={() => onChange(value === n ? null : n)}>
            {n}
          </button>
        ))}
      </div>
      <span className="hint">{hint ?? "Out of 10. Leave empty if you'd rather not score it."}</span>
    </>
  );
}

export function RecommendPicker({ value, onChange, labelId, disabled }: { value: Recommend | null; onChange: (r: Recommend | null) => void; labelId: string; disabled?: boolean }) {
  return (
    <>
      <span className="lbl" id={labelId}>
        Would you recommend it?
      </span>
      <div className="seg-ctl lg act-seg" role="group" aria-labelledby={labelId}>
        {RECOMMEND.map((r) => (
          <button type="button" key={r} aria-pressed={value === r} disabled={disabled} onClick={() => onChange(value === r ? null : r)}>
            {r}
          </button>
        ))}
      </div>
    </>
  );
}
