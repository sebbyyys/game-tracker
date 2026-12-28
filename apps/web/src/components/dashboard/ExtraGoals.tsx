import { Pencil, Plus, X } from "lucide-react";
import { useRef, useState, type CSSProperties } from "react";
import { daysBetween, formatPercent, type ExtraGoal, type GoalKind } from "@gt/core";
import { api, type Mutation } from "../../lib/api.ts";
import { keys, queryClient, useSetup } from "../../lib/queries.ts";
import { noPaceYet } from "../../lib/firstDay.ts";
import { useStyle } from "../../lib/theme.ts";
import { toast } from "../../lib/undo.ts";
import type { Dashboard, Settings } from "../../lib/types.ts";
import { Menu } from "../Menu.tsx";
import { Icon, IconButton, Warn } from "../ui.tsx";
import "../../styles/goals.css";

const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));

/** "N behind the pace for G", once there is a pace to be behind. */
export function BehindPace({ stats }: { stats: Dashboard }) {
  const setup = useSetup().data?.setup;
  const { goal, tiles } = stats;
  return goal.behind > 0 && !noPaceYet(tiles, setup) ? <Warn>{goal.behind} behind the pace for {goal.goal}</Warn> : null;
}

/** The yearly goal's bar, one segment a month: the goal panel's and the week card's. */
export function goalSegments({ completionsByMonth: cbm, today, statsYear }: Pick<Dashboard, "completionsByMonth" | "today" | "statsYear">) {
  const curMonth = statsYear === Number(today.slice(0, 4)) ? Number(today.slice(5, 7)) - 1 : -1;
  let cum = 0;
  return cbm.months.map((m, i) => {
    cum += m.games;
    const name = MONTHS[i] ?? "";
    return {
      label: name.slice(0, 3),
      value: m.games,
      current: i === curMonth,
      ariaLabel: `${name}: ${m.games} finished, ${cum} by month end`,
      tip: <><b>{name}: {m.games} finished</b><br />{cum} by month end</>,
    };
  });
}

const KINDS: { kind: GoalKind; label: string; unit: string; start: number; step: number }[] = [
  { kind: "weekHours", label: "Hours this week", unit: "hours", start: 5, step: 0.5 },
  { kind: "monthHours", label: "Hours this month", unit: "hours", start: 20, step: 0.5 },
  { kind: "monthAchievements", label: "Achievements this month", unit: "achievements", start: 20, step: 1 },
  { kind: "monthGames", label: "Games finished this month", unit: "games", start: 2, step: 1 },
];

type Patch = { yearlyGoal?: number; goals?: Partial<Record<GoalKind, number | null>> };

/** Save a goal change: the dashboard and settings caches change at once, the server answers with an undoable activity. */
async function saveGoals(patch: Patch) {
  const statsKey = ["data", "stats"] as const;
  const before = queryClient.getQueriesData<Dashboard>({ queryKey: statsKey });
  const prevSettings = queryClient.getQueryData<Settings>(keys.settings);
  for (const [key, d] of before) {
    if (!d?.goal) continue;
    const yearly = patch.yearlyGoal;
    let extra = d.extraGoals ?? [];
    for (const [k, v] of Object.entries(patch.goals ?? {})) {
      if (v == null) extra = extra.filter((g) => g.kind !== k);
      else extra = extra.map((g) => (g.kind === k ? { ...g, goal: v, pct: g.done / v } : g));
    }
    queryClient.setQueryData<Dashboard>(key, {
      ...d,
      extraGoals: extra,
      goal: yearly ? { ...d.goal, goal: yearly, pct: d.goal.done / yearly } : d.goal,
    });
  }
  if (prevSettings) queryClient.setQueryData<Settings>(keys.settings, { ...prevSettings, ...(patch.yearlyGoal ? { yearlyGoal: patch.yearlyGoal } : null), goals: { ...prevSettings.goals, ...patch.goals } });
  try {
    const m = await api<Mutation<Settings>>("/api/settings", { method: "PUT", json: patch });
    toast("Saved goals.", { activityId: m.activityId });
  } catch (e) {
    toast((e as Error).message, { tone: "error" });
  } finally {
    await queryClient.invalidateQueries({ queryKey: ["data"] });
  }
}

/**
 * The pencil on the goal panel and its popover: change the yearly target, edit or remove the extra goals, add one.
 * `label` shows a text button instead of the pencil; `confirm` gives the yearly target a Save button that saves it even unchanged.
 */
export function GoalEditor({ stats, settings, label, confirm }: { stats: Dashboard; settings: Settings | undefined; label?: string; confirm?: boolean }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const goals = settings?.goals ?? {};
  const on = KINDS.filter((k) => goals[k.kind] != null);
  const off = KINDS.filter((k) => goals[k.kind] == null);
  return (
    <>
      <button ref={btn} type="button" className={label ? "btn" : "ibtn2"} aria-label={label ? undefined : "Edit goals"} title={label ? undefined : "Edit goals"} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label ?? <Icon icon={Pencil} />}
      </button>
      <Menu anchor={btn.current} open={open} onClose={() => setOpen(false)} label="Edit goals" align="end">
        <div className="goal-edit">
          <GoalField id="ge-year" label={`${stats.statsYear} goal (games finished)`} value={settings?.yearlyGoal ?? stats.goal.goal} step={1} min={1} confirm={confirm} onCommit={(v) => { if (confirm) setOpen(false); void saveGoals({ yearlyGoal: v }); }} />
          {on.map((k) => (
            <GoalField key={k.kind} id={`ge-${k.kind}`} label={k.label} value={goals[k.kind]!} step={k.step} min={k.step} onCommit={(v) => saveGoals({ goals: { [k.kind]: v } })} onRemove={() => saveGoals({ goals: { [k.kind]: null } })} />
          ))}
          {off.length ? (
            <div className="goal-add" role="group" aria-label="Add a goal">
              <span className="lbl">Add goal</span>
              {off.map((k) => (
                <button key={k.kind} type="button" className="opt" onClick={() => void saveGoals({ goals: { [k.kind]: k.start } })}>
                  <Icon icon={Plus} /> {k.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </Menu>
    </>
  );
}

function GoalField({ id, label, value, step, min, confirm, onCommit, onRemove }: { id: string; label: string; value: number; step: number; min: number; confirm?: boolean; onCommit: (v: number) => void; onRemove?: () => void }) {
  const [text, setText] = useState(String(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(String(value));
  }
  const commit = () => {
    const v = Number(text);
    if (!Number.isFinite(v) || v < min || (step === 1 && !Number.isInteger(v))) return setText(String(value));
    if (confirm || v !== value) onCommit(v);
  };
  return (
    <div className="field goal-field">
      <label htmlFor={id}>{label}</label>
      <div className="goal-field-row">
        <input id={id} className="inp num" type="number" inputMode="decimal" min={min} step={step} value={text} onChange={(e) => setText(e.target.value)} onBlur={confirm ? undefined : commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
        {confirm ? <button type="button" className="btn primary" onClick={commit}>Save goal</button> : null}
        {onRemove ? <IconButton icon={X} label={`Turn off ${label.toLowerCase()}`} onClick={onRemove} /> : null}
      </div>
    </div>
  );
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** How much of a goal's week or month has gone, counting today: where an even pace would be. */
export function paceShare(g: Pick<ExtraGoal, "kind" | "from">, today: string): number {
  const days = g.kind === "weekHours" ? 7 : new Date(Date.UTC(Number(g.from.slice(0, 4)), Number(g.from.slice(5, 7)), 0)).getUTCDate();
  return Math.min(1, Math.max(0, (daysBetween(g.from, today) + 1) / days));
}

/** The week and month goals that are on, as slim progress rows under the yearly bar. */
export function ExtraGoalRows({ rows }: { rows: ExtraGoal[] }) {
  // Midnight draws the bar in cells with a mark for today.
  const marked = useStyle() === "midnight";
  if (!rows.length) return null;
  const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return (
    <ul className="xgoals" aria-label="Other goals">
      {rows.map((g) => {
        const unit = KINDS.find((k) => k.kind === g.kind)!.unit;
        const share = marked ? paceShare(g, today) : null;
        const even = share === null ? "" : `, ${fmt(Math.round(g.goal * share * 10) / 10)} by today at an even pace`;
        const cells = share === null ? undefined : ({ "--cells": Number.isInteger(g.goal) && g.goal <= 40 ? g.goal : 20, "--mark": share, "--fill": Math.min(1, g.pct) } as CSSProperties);
        return (
          <li key={g.kind} data-kind={g.kind}>
            <div className="xg-head">
              <span>{g.label}</span>
              <span className="xg-fig"><b>{fmt(g.done)}</b> of {fmt(g.goal)} {unit} · {formatPercent(g.pct)}</span>
            </div>
            <div className="xg-bar" style={cells} title={share === null ? undefined : even.slice(2)} role="progressbar" aria-label={g.label} aria-valuemin={0} aria-valuemax={g.goal} aria-valuenow={Math.min(g.done, g.goal)} aria-valuetext={`${fmt(g.done)} of ${fmt(g.goal)} ${unit}${even}`}>
              <span style={{ width: `${Math.min(100, g.pct * 100)}%` }} data-done={g.pct >= 1 ? "" : undefined} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
