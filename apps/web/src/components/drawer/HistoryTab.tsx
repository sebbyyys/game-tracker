import { Trash2 } from "lucide-react";
import { useState } from "react";
import { formatDuration } from "@gt/core";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import type { PlaySession, Playthrough } from "../../lib/types.ts";
import { EmptyState, Icon } from "../ui.tsx";
import { niceDate, type DrawerData } from "./shared.tsx";

export function HistoryTab({ d }: { d: DrawerData }) {
  const list = [...d.detail.playthroughs].sort((a, b) => Number(b.active) - Number(a.active) || (b.startedOn ?? "").localeCompare(a.startedOn ?? "") || b.id - a.id);
  if (!list.length) return <EmptyState title="No playthroughs yet">When you start playing {d.game.title}, each playthrough and its sessions are listed here.</EmptyState>;
  return (
    <div className="dw-sec">
      {list.map((p, i) => (
        <Playthrough key={p.id} p={p} title={d.game.title} number={list.length - i} />
      ))}
    </div>
  );
}

function Playthrough({ p, title, number }: { p: Playthrough & { sessions: PlaySession[] }; title: string; number: number }) {
  const { run, busy } = useRunAction();
  const [all, setAll] = useState(false);
  const sessions = [...p.sessions].sort((a, b) => b.playedOn.localeCompare(a.playedOn) || b.id - a.id);
  const shown = all ? sessions : sessions.slice(0, 6);
  return (
    <section className="dw-pt" aria-label={`Playthrough ${number}`}>
      <div className="dw-pt-h">
        <h3>Playthrough {number}</h3>
        {p.active ? <span className="badge-active">Active</span> : null}
        <span className="dw-note">{p.target}</span>
        <span className="num ml-auto">{formatDuration(p.playedMin)}</span>
      </div>
      <p className="dw-note">
        Started {niceDate(p.startedOn)}
        {p.lastPlayedOn ? `, last played ${niceDate(p.lastPlayedOn)}` : ""}
        {p.clockStartMin ? `. ${formatDuration(p.clockStartMin)} was already on the clock.` : ""}
      </p>
      {sessions.length ? (
        <ul className="dw-sessions">
          {shown.map((s) => (
            <li key={s.id}>
              <span className="num">{niceDate(s.playedOn)}</span>
              <span className="num">{formatDuration(s.minutes)}</span>
              <span className="note">{s.note ?? ""}</span>
              <button
                type="button"
                className="ibtn2"
                disabled={busy}
                aria-label={`Delete the ${formatDuration(s.minutes)} session on ${niceDate(s.playedOn)}`}
                onClick={() => void run(() => api<Mutation<Playthrough>>(`/api/sessions/${s.id}`, { method: "DELETE" }), `Removed ${formatDuration(s.minutes)} from ${title}.`)}
              >
                <Icon icon={Trash2} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dw-note">No sessions logged.</p>
      )}
      {sessions.length > 6 ? (
        <button type="button" className="btn ghost" onClick={() => setAll((a) => !a)}>
          {all ? "Show fewer" : `Show all ${sessions.length} sessions`}
        </button>
      ) : null}
    </section>
  );
}
