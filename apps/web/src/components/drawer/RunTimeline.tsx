import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { buildRunTimeline, formatDuration, pluralize, type Game, type Run, type RunNote, type TimelineDay } from "@gt/core";
import type { Achievement, PlaySession } from "../../lib/types.ts";
import { Icon } from "../ui.tsx";
import { sampleMood, type Mood } from "../wrapped/mood.ts";
import { niceDate } from "./shared.tsx";
import type { RunEvent } from "./RunsTab.tsx";
import { AchievementsIcon } from "../icons/OwnIcon.tsx";

const BAR_MAX = 72;
const dayLabel = (d: TimelineDay) => `${niceDate(d.date)}: ${d.minutes > 0 ? formatDuration(d.minutes) : "no play"}${d.unlocks.length ? `, ${pluralize(d.unlocks.length, "achievement")}` : ""}${d.notes.length ? `, ${pluralize(d.notes.length, "note")}` : ""}`;

/** A run laid out day by day: a bar per day (height is minutes), achievement dots above, a diamond for notes, shelve/resume flags. Click a day to list it. */
export function RunTimeline({ run, game, sessions, achievements, notes, today, events }: { run: Run; game: Game; sessions: readonly PlaySession[]; achievements: readonly Achievement[]; notes: readonly RunNote[]; today: string; events?: readonly RunEvent[] }) {
  const t = useMemo(() => buildRunTimeline({ sessions, achievements, notes, startedOn: run.startedOn, endedOn: run.endedOn, status: run.status, today, events }), [sessions, achievements, notes, run.startedOn, run.endedOn, run.status, today, events]);
  const [mood, setMood] = useState<Mood | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void sampleMood(game).then((m) => live && setMood(m));
    return () => { live = false; };
  }, [game]);
  const open = run.status === "playing";
  useEffect(() => {
    const el = scroller.current;
    if (el && open) el.scrollLeft = el.scrollWidth;
  }, [t, open]);
  if (!t || (t.maxMin === 0 && !t.marks.length)) return null;
  const byDate = new Map(t.days.map((d) => [d.date, d]));
  const markAt = new Map<string, { labels: string[]; approx: boolean }>();
  for (const m of t.marks) {
    const prev = markAt.get(m.date);
    markAt.set(m.date, { labels: [...(prev?.labels ?? []), m.label], approx: (prev?.approx ?? true) && !!m.approx });
  }
  const shown = byDate.get(hover ?? picked ?? "");
  const sel = picked ? byDate.get(picked) : undefined;
  const style = mood ? ({ "--mood": mood.mood } as CSSProperties) : undefined;
  return (
    <div className="rt" style={style}>
      <p className="rt-read" aria-live="polite">{shown ? dayLabel(shown) : `${niceDate(t.from)} to ${niceDate(t.to)}. Select a day for its sessions.`}</p>
      <div className="rt-scroll" ref={scroller} tabIndex={0} role="group" aria-label={`Timeline of ${run.label}`}>
        <div className="rt-inner">
        <div className="rt-cols" onMouseLeave={() => setHover(null)}>
          {t.days.map((d) => {
            const marks = markAt.get(d.date);
            return (
              <button
                key={d.date}
                type="button"
                className={`rt-day${picked === d.date ? " on" : ""}${d.minutes === 0 ? " none" : ""}`}
                aria-pressed={picked === d.date}
                aria-label={`${dayLabel(d)}${marks ? `. ${marks.labels.join(", ")}${marks.approx ? " (estimated from a long gap)" : ""}` : ""}`}
                data-date={d.date}
                onMouseEnter={() => setHover(d.date)}
                onFocus={() => setHover(d.date)}
                onBlur={() => setHover(null)}
                onClick={() => setPicked(picked === d.date ? null : d.date)}
              >
                <span className="rt-dots" aria-hidden="true">{d.unlocks.slice(0, 4).map((u, i) => <i key={u.id ?? i} />)}</span>
                <span className="rt-flag" aria-hidden="true" data-has={marks ? "" : undefined} data-approx={marks?.approx ? "" : undefined}>{marks ? <em>{marks.labels.join(", ")}</em> : null}</span>
                {d.notes.length ? <span className="rt-mark" aria-hidden="true" /> : null}
                <span className="rt-bar" aria-hidden="true" style={{ height: d.minutes > 0 ? Math.max(4, (d.minutes / t.maxMin) * BAR_MAX) : 2 }} />
              </button>
            );
          })}
        </div>
        <div className="rt-ends" aria-hidden="true"><span>{niceDate(t.from)}</span><span>{open ? "Today" : niceDate(t.to)}</span></div>
        </div>
      </div>
      {sel ? (
        <div className="rt-list" role="region" aria-label={`Sessions on ${niceDate(sel.date)}`}>
          <h4>{niceDate(sel.date)}</h4>
          {sel.sessions.length ? (
            <ul>
              {sel.sessions.map((s, i) => (
                <li key={s.id ?? i}><b className="num">{formatDuration(s.minutes)}</b><span>{s.source === "steam" ? "Steam sync" : "Logged"}{s.note ? `: ${s.note}` : ""}</span></li>
              ))}
            </ul>
          ) : <p className="sub">No play logged this day.</p>}
          {sel.notes.length ? (
            <ul className="rt-notes">
              {sel.notes.map((n, i) => (
                <li key={n.id ?? i}><span className="rt-mark" aria-hidden="true" /><span>{n.kind === "area" ? `Area: ${n.text}` : n.text}</span></li>
              ))}
            </ul>
          ) : null}
          {sel.unlocks.length ? <ul className="rt-un">{sel.unlocks.map((u, i) => <li key={u.id ?? i}><Icon icon={AchievementsIcon} size={14} /> {u.name}</li>)}</ul> : null}
        </div>
      ) : null}
    </div>
  );
}
