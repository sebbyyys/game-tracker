import { useState } from "react";
import { compareRuns, formatDuration, pluralize, type Run, type RunAchievements, type RunFigures } from "@gt/core";
import type { Achievement } from "../../lib/types.ts";
import { Select } from "../Select.tsx";
import { niceDate, RUN_STATUS_LABEL, type DrawerData } from "./shared.tsx";

/** "2h 10m less", "1 higher", "Same"; empty when it can't be told. */
function change(n: number | null, amount: (abs: number) => string, more = "more", less = "fewer"): string {
  return n === null ? "" : n === 0 ? "Same" : `${amount(Math.abs(n))} ${n > 0 ? more : less}`;
}
const time = (n: number | null) => change(n, formatDuration, "more", "less");
const days = (n: number | null) => change(n, (x) => pluralize(x, "day"));

/** Two runs of a game side by side: their numbers, the plain difference, the score history and both reviews. */
export function RunCompare({ d, runs, earned }: { d: DrawerData; runs: Run[]; earned: Map<string, RunAchievements<Achievement>> }) {
  const [first, setFirst] = useState<string>();
  const [second, setSecond] = useState<string>();
  // The last two runs unless others are picked; never the same run twice.
  const a = runs.find((r) => r.key === first) ?? runs[runs.length - 2]!;
  const picked = runs.find((r) => r.key === second) ?? runs[runs.length - 1]!;
  const b = picked.key === a.key ? runs.find((r) => r.key !== a.key)! : picked;
  const side = (r: Run) => {
    const e = earned.get(r.key);
    return { run: r, sessions: d.detail.playthroughs.find((p) => p.id === r.playthroughId)?.sessions ?? [], achievements: e?.known ? e.count : null };
  };
  const c = compareRuns(side(a), side(b), d.today);
  const both = (get: (f: RunFigures) => string | null) => [get(c.a), get(c.b)] as const;
  const num = (n: number | null) => (n === null ? null : String(n));
  const dur = (n: number | null) => (n === null ? null : formatDuration(n));
  const rows: [string, readonly [string | null, string | null], string][] = [
    ["How it ended", both((f) => RUN_STATUS_LABEL[f.status]), ""],
    ["Started", both((f) => (f.startedOn ? niceDate(f.startedOn) : null)), ""],
    ["Ended", both((f) => (f.status === "playing" ? "Still playing" : f.endedOn ? niceDate(f.endedOn) : null)), ""],
    ["Time played", both((f) => dur(f.timeMin)), time(c.diff.timeMin)],
    ["Days from start to end", both((f) => num(f.spanDays)), days(c.diff.spanDays)],
    ["Days played", both((f) => num(f.daysPlayed)), days(c.diff.daysPlayed)],
    ["Average session", both((f) => dur(f.avgSessionMin)), time(c.diff.avgSessionMin)],
    ["Score", both((f) => (f.score === null ? null : `${f.score}/10`)), change(c.diff.score, String, "higher", "lower")],
    ["Achievements", both((f) => num(f.achievements)), change(c.diff.achievements, String)],
  ];
  const scored = runs.filter((r) => r.score !== null);
  const [early, late] = a.number < b.number ? [c.a, c.b] : [c.b, c.a];
  const fewer = d.game.steamAppId != null && early.achievements !== null && late.achievements !== null && late.achievements < early.achievements;
  const options = (taken: string) => runs.map((r) => ({ value: r.key, label: r.label, disabled: r.key === taken }));

  return (
    <section className="rn-cmp" aria-label="Compare runs">
      {/* With two runs there is nothing to pick. */}
      {runs.length > 2 ? (
        <div className="rn-cmp-pick">
          <div className="field">
            <label htmlFor="rn-cmp-a">First run</label>
            <Select id="rn-cmp-a" value={a.key} onChange={setFirst} options={options(b.key)} />
          </div>
          <div className="field">
            <label htmlFor="rn-cmp-b">Second run</label>
            <Select id="rn-cmp-b" value={b.key} onChange={setSecond} options={options(a.key)} />
          </div>
        </div>
      ) : null}
      <table className="rn-cmp-t">
        <caption>
          {b.label} compared with {a.label}
        </caption>
        <thead>
          <tr>
            <td />
            <th scope="col">{a.label}</th>
            <th scope="col">{b.label}</th>
            <th scope="col">Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows
            .filter(([, [x, y]]) => x !== null || y !== null)
            .map(([name, [x, y], diff]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td className="num">{x ?? "Unknown"}</td>
                <td className="num">{y ?? "Unknown"}</td>
                <td className="num rn-cmp-d">{diff}</td>
              </tr>
            ))}
        </tbody>
      </table>
      {/* With two the table already says it. */}
      {scored.length > 2 ? <p className="rn-meta">Scores: {scored.map((r) => `${r.label}: ${r.score}/10`).join(", ")}</p> : null}
      {fewer ? <p className="dw-note">Steam unlocks each achievement once, so a replay usually shows fewer.</p> : null}
      {a.review || b.review ? (
        <div className="rn-cmp-rev">
          {[a, b].map((r) => (
            <div key={r.key}>
              <h4>{r.label} review</h4>
              <p className="rn-review">{r.review || "No review"}</p>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
