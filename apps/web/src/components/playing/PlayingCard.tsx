import { AlertTriangle, ArrowLeft, Check, Pencil } from "lucide-react";
import { useState } from "react";
import { formatDuration, formatPercent } from "@gt/core";
import type { PlayingRow } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import type { Game, Playthrough } from "../../lib/types.ts";
import { AddTime } from "../actions/AddTime.tsx";
import { BigDuration, Icon } from "../ui.tsx";
import { ago, lastPlayedText, shortDate } from "../../lib/dates.ts";

export interface PlayingItem {
  game: Game;
  playthrough: Playthrough;
  row: PlayingRow;
}

/** Pace in words, e.g. "3h 20m a week". */
export const paceText = (r: PlayingRow) => (r.paceMinPerWeek == null ? "—" : `${formatDuration(Math.round(r.paceMinPerWeek))} a week`);

/** Why there's no estimated finish. */
export function noEstimateReason(r: PlayingRow): string {
  if (r.targetMin == null) return "no target time";
  if (r.daysActive == null) return "no start date";
  if (r.daysActive <= 0) return "started today";
  return "nothing logged yet";
}

function Area({ item }: { item: PlayingItem }) {
  const { run } = useRunAction();
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState("");
  const cur = item.row.currentArea;
  const save = async () => {
    setEdit(false);
    const next = val.trim() || null;
    if (next === cur) return;
    await run(() => actions.updatePlaythrough(item.row.playthroughId, { currentArea: next }), `Updated the area for ${item.row.title}.`);
  };
  if (edit)
    return (
      <input
        className="area-inp"
        autoFocus
        value={val}
        aria-label={`Current area for ${item.row.title}`}
        placeholder="Where are you?"
        onChange={(e) => setVal(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
          if (e.key === "Escape") setEdit(false);
        }}
      />
    );
  return (
    <button
      className="area-btn"
      onClick={() => {
        setVal(cur ?? "");
        setEdit(true);
      }}
      aria-label={`Edit current area for ${item.row.title}`}
    >
      {cur ?? <span className="area-empty">Add area</span>}
      <Icon icon={Pencil} />
    </button>
  );
}

export function PlayingCard({
  item,
  today,
  onOpen,
  onComplete,
  onEdit,
}: {
  item: PlayingItem;
  today: string;
  onOpen: () => void;
  onComplete: () => void;
  onEdit: () => void;
}) {
  const r = item.row;
  const { run, busy } = useRunAction();
  const pct = r.progress == null ? 0 : Math.round(r.progress * 100);
  return (
    <article className="np-card" aria-label={r.title}>
      <div className="np-card-top">
        <div className="np-main">
          <h2 className="np-title">
            <button className="np-title-btn" onClick={onOpen}>
              {r.title}
            </button>
          </h2>
          <div className="np-meta">
            <span>
              <span className="k">Target</span>
              {r.target}
            </span>
            <span className="plat">
              <span className="k">Platform</span>
              {r.platform ?? "—"}
            </span>
            <span className="area">
              <span className="k">Area</span>
              <Area item={item} />
            </span>
            {r.stale ? (
              <span className="stale">
                <Icon icon={AlertTriangle} />
                <span className="k">Last played</span>
                {lastPlayedText(r, today)}
              </span>
            ) : (
              <span>
                <span className="k">Last played</span>
                {lastPlayedText(r, today)}
              </span>
            )}
          </div>
        </div>
        <div className="np-left">
          <b>{r.hoursLeftMin == null ? "—" : <BigDuration minutes={r.hoursLeftMin} />}</b>
          <span>{r.hoursLeftMin == null ? "no target time" : "left"}</span>
        </div>
      </div>
      <div className="np-prog">
        <div className="track" role="progressbar" aria-label={`Progress on ${r.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <i style={{ width: `${pct}%` }} />
        </div>
        <span className="pct">
          <b>{r.progress == null ? "—" : formatPercent(r.progress)}</b> of {r.targetMin == null ? "?" : formatDuration(r.targetMin)}
        </span>
      </div>
      <dl className="np-stats">
        <div>
          <dt>Played</dt>
          <dd>
            {formatDuration(r.playedMin)} <span className="of">/ {r.targetMin == null ? "—" : formatDuration(r.targetMin)}</span>
          </dd>
        </div>
        <div>
          <dt>Days active</dt>
          <dd>{r.daysActive ?? "—"}</dd>
        </div>
        <div>
          <dt>Since played</dt>
          <dd className={r.stale ? "warn" : undefined}>
            {r.stale ? <Icon icon={AlertTriangle} /> : null}
            {r.daysSincePlayed == null ? "—" : `${r.daysSincePlayed} days`}
          </dd>
        </div>
        <div>
          <dt>Pace</dt>
          <dd>{paceText(r)}</dd>
        </div>
        <div>
          <dt>Estimated finish</dt>
          <dd>
            {r.estFinish ? shortDate(r.estFinish, today) : "—"}
            {!r.estFinish ? <span className="of"> {noEstimateReason(r)}</span> : null}
          </dd>
        </div>
      </dl>
      <div className="np-actions">
        <AddTime playthroughId={r.playthroughId} title={r.title} compact />
        <div className="np-btns">
          <button className="btn" onClick={onComplete}>
            <Icon icon={Check} /> Mark complete
          </button>
          <button
            className="btn ghost"
            disabled={busy}
            onClick={() => void run(() => actions.toBacklog(r.gameId), `${r.title} moved back to the backlog.`)}
          >
            <Icon icon={ArrowLeft} /> Move back to backlog
          </button>
          <button className="btn ghost" onClick={onEdit}>
            <Icon icon={Pencil} /> Edit
          </button>
        </div>
      </div>
    </article>
  );
}
