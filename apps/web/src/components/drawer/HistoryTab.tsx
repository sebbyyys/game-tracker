import { Pencil, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { buildRuns, formatDuration, runDays, SOURCE_LABEL, type Run, withText } from "@gt/core";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import type { PlaySession, Playthrough } from "../../lib/types.ts";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { EmptyState, Icon } from "../ui.tsx";
import "../../styles/log-time.css";
import { storyAndTotal, storyText } from "../../lib/story.ts";
import { niceDate, type DrawerData } from "./shared.tsx";
import { TimelineView } from "./TimelineView.tsx";

type View = "timeline" | "playtime";
const VIEWS: [View, string][] = [
  ["timeline", "Timeline"],
  ["playtime", "Play time"],
];
const VIEW_KEY = "gt.history.view";

function savedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "playtime" ? "playtime" : "timeline";
  } catch {
    return "timeline";
  }
}

/**
 * The timeline, or the play time of each playthrough with editing. The switch is remembered.
 * `playTime`: "All play history" was picked on Overview, so this visit starts on Play time (then `onPlayTimeOpened`).
 */
export function HistoryTab({ d, playTime = false, onPlayTimeOpened }: { d: DrawerData; playTime?: boolean; onPlayTimeOpened?: () => void }) {
  const [view, setView] = useState<View>(() => (playTime ? "playtime" : savedView()));
  useEffect(() => {
    if (!playTime) return;
    setView("playtime");
    onPlayTimeOpened?.();
  }, [playTime, onPlayTimeOpened]);
  const pick = (next: View) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Private mode: the choice lasts while the tab is open.
    }
  };
  return (
    <div className="dw-sec">
      <div className="seg-ctl lg gtl-switch" role="group" aria-label="Play history view">
        {VIEWS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => pick(id)}>
            {label}
          </button>
        ))}
      </div>
      {view === "timeline" ? <TimelineView d={d} /> : <PlayTime d={d} />}
    </div>
  );
}

function PlayTime({ d }: { d: DrawerData }) {
  const runs = buildRuns(d.game, d.detail.playthroughs, d.detail.completions);
  // In the Runs tab's order, newest first: a past run may have no start date and still be a recent one.
  const age = (id: number) => runs.findIndex((r) => r.playthroughId === id);
  const list = [...d.detail.playthroughs].sort((a, b) => Number(b.active) - Number(a.active) || age(b.id) - age(a.id));
  if (!list.length) return <EmptyState title="No playthroughs yet">When you start playing {d.game.title}, each playthrough and its sessions are listed here.</EmptyState>;
  return (
    <div className="dw-sec">
      {list.map((p, i) => (
        <Playthrough key={p.id} p={p} run={runs.find((r) => r.playthroughId === p.id)} title={d.game.title} number={list.length - i} within={p.active ? undefined : runDays(p, d.detail.completions, d.today)} />
      ))}
    </div>
  );
}

function Playthrough({ p, run: asRun, title, number, within }: { p: Playthrough & { sessions: PlaySession[] }; run: Run | undefined; title: string; number: number; /** The days of a run that is over. */ within?: { from: string | null; to: string } }) {
  const { run, busy } = useRunAction();
  const [all, setAll] = useState(false);
  const [dialog, setDialog] = useState<null | "add" | PlaySession>(null);
  const sessions = [...p.sessions].sort((a, b) => b.playedOn.localeCompare(a.playedOn) || b.id - a.id);
  const shown = all ? sessions : sessions.slice(0, 6);
  // This run's time, as on the Runs tab: without what was on the clock at its start.
  const runMin = asRun?.runMin ?? Math.max(0, p.playedMin - p.clockStartMin);
  return (
    <section className="dw-pt" aria-label={`Playthrough ${number}`}>
      <div className="dw-pt-h">
        <h3>Playthrough {number}</h3>
        {p.active ? <span className="badge-active">Active</span> : null}
        <span className="dw-note">{p.target}</span>
        <span className="num ml-auto">
          {p.active || asRun?.storyMin == null ? formatDuration(runMin) : storyAndTotal(asRun.storyMin, runMin, asRun.status === "mastered")}
        </span>
        {p.active && asRun?.storyMin != null ? <span className="dw-note">{storyText(asRun.storyMin)}</span> : null}
      </div>
      <p className="dw-note">
        Started {niceDate(p.startedOn)}
        {p.lastPlayedOn ? `, last played ${niceDate(p.lastPlayedOn)}` : ""}
        {p.clockStartMin ? `. ${formatDuration(p.clockStartMin)} was already on the clock.` : ""}
      </p>
      {asRun?.playedWith.length ? <p className="dw-note">{withText(asRun.playedWith)}</p> : null}
      <button type="button" className="btn sm" aria-label={p.active ? undefined : `Log time on playthrough ${number}`} onClick={() => setDialog("add")}>
        Log time
      </button>
      {dialog ? <LogTimeDialog playthroughId={p.id} title={title} day={within ? (asRun?.endedOn && asRun.endedOn < within.to ? asRun.endedOn : within.to) : undefined} within={within} edit={dialog === "add" ? undefined : dialog} onClose={() => setDialog(null)} /> : null}
      {sessions.some((s) => s.source !== "manual") ? <p className="dw-note">Days from Steam and other trackers can't be edited. Use Log time to add your own on top.</p> : null}
      {sessions.length ? (
        <ul className="dw-sessions">
          {shown.map((s) => (
            <li key={s.id}>
              <span className="num">{niceDate(s.playedOn)}</span>
              <span className="num">{formatDuration(s.minutes)}</span>
              <span className="note">
                <span className={`src-tag ${s.source}`}>{SOURCE_LABEL[s.source]}</span>
                {s.source === "manual" && s.note ? ` ${s.note}` : ""}
              </span>
              <span className="dw-sess-act">
                {s.source === "manual" ? (
                  <button type="button" className="ibtn2" aria-label={`Edit the ${formatDuration(s.minutes)} session on ${niceDate(s.playedOn)}`} onClick={() => setDialog(s)}>
                    <Icon icon={Pencil} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ibtn2"
                  disabled={busy}
                  aria-label={`Delete the ${formatDuration(s.minutes)} session on ${niceDate(s.playedOn)}`}
                  onClick={() => void run(() => api<Mutation<Playthrough>>(`/api/sessions/${s.id}`, { method: "DELETE" }), `Removed ${formatDuration(s.minutes)} from ${title}.`)}
                >
                  <Icon icon={Trash2} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dw-note">No sessions logged.</p>
      )}
      {sessions.length > 6 ? (
        <button type="button" className="btn ghost" onClick={() => setAll((a) => !a)}>
          {all ? "Show fewer" : `Show all ${sessions.length} days`}
        </button>
      ) : null}
    </section>
  );
}
