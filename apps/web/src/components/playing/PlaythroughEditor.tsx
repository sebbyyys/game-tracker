import { AlertCircle, Check, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { formatDuration, TARGET_OVERRIDE_FIELD, TARGETS, targetFromTimeLeft, type Target } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { api, type Mutation } from "../../lib/api.ts";
import { lastPlayedText, shortDate } from "../../lib/dates.ts";
import { useSessions, useSettings } from "../../lib/queries.ts";
import { useGameDrawer } from "../../router.tsx";
import { AddTime } from "../actions/AddTime.tsx";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { Combobox } from "../Combobox.tsx";
import { IconButton, Icon } from "../ui.tsx";
import { DurationCommit, Switch, TextCommit, type SaveResult } from "./fields.tsx";
import { noEstimateReason, paceText, quietNote, useShowTimeLeft, type PlayingItem } from "./parts.tsx";

const FAILED = "That didn't save. Check the message above and try again.";

/** The own-time override stored on the playthrough for one target. */
const ownTime = (item: PlayingItem, target: Target): number | null => {
  const p = item.playthrough;
  return target === "Main" ? p.hltbMainMin : target === "Main+Extra" ? p.hltbExtraMin : p.hltb100Min;
};

/** Sessions of this playthrough, newest first, each with a delete (undoable from the toast). */
function Sessions({ item, today }: { item: PlayingItem; today: string }) {
  const q = useSessions({ gameId: item.row.gameId });
  const { run } = useRunAction();
  const mine = useMemo(() => (q.data ?? []).filter((s) => s.playthroughId === item.row.playthroughId), [q.data, item.row.playthroughId]);
  return (
    <div className="ed-sessions">
      <h4 className="ed-h">Sessions</h4>
      {q.isError ? (
        <p className="hint bad" role="alert">
          Couldn't load the sessions. Reload the page to try again.
        </p>
      ) : !q.data ? (
        <p className="hint">Loading sessions…</p>
      ) : mine.length === 0 ? (
        <p className="hint">No sessions yet. Add time below, and each time you log shows up here.</p>
      ) : (
        <ul className="ed-slist" aria-label={`Sessions for ${item.row.title}`}>
          {mine.map((s) => (
            <li key={s.id}>
              <span className="d">{shortDate(s.playedOn, today)}</span>
              <span className="m">{formatDuration(s.minutes)}</span>
              <span className="n" title={s.note ?? undefined}>
                {s.note ?? ""}
              </span>
              <IconButton
                icon={Trash2}
                label={`Delete ${formatDuration(s.minutes)} session from ${shortDate(s.playedOn, today)}`}
                onClick={() => void run(() => api<Mutation<unknown>>(`/api/sessions/${s.id}`, { method: "DELETE" }), `Removed ${formatDuration(s.minutes)} from ${item.row.title}.`)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The one editor for a game on the go, used by all three Now playing layouts.
 * Every field saves on blur or Enter (toggles and dates on change) through the usual actions, so each change has an Undo toast.
 * Bad input shows a message under the field and is not saved.
 */
export function PlaythroughEditor({ item, today, onBackToBacklog }: { item: PlayingItem; today: string; onBackToBacklog?: () => void }) {
  const { row, playthrough: pt, game } = item;
  const { run } = useRunAction();
  const drawer = useGameDrawer();
  const showLeft = useShowTimeLeft() && !game.ongoing;
  const settings = useSettings();
  const [completing, setCompleting] = useState(false);
  const [startErr, setStartErr] = useState<string | null>(null);
  const platformId = useId();
  const [platform, setPlatform] = useState(row.platform ?? "");
  const [platformKey, setPlatformKey] = useState(row.platform ?? "");
  if (platformKey !== (row.platform ?? "")) {
    // The saved platform changed (undo, or another tab): follow it.
    setPlatformKey(row.platform ?? "");
    setPlatform(row.platform ?? "");
  }

  const savePt = async (patch: Record<string, unknown>, message: string): Promise<SaveResult> => ((await run(() => actions.updatePlaythrough(pt.id, patch), message)) ? null : FAILED);
  const own = ownTime(item, row.target);
  const field = TARGET_OVERRIDE_FIELD[row.target];
  const note = quietNote(row, game.ongoing);
  const platforms = settings.data?.platforms ?? [];

  const commitPlatform = async () => {
    const next = platform.trim();
    if (next === (row.platform ?? "")) return;
    const r = await run(() => actions.updateGame(row.gameId, { platform: next || null }), `Set the platform of ${row.title} to ${next || "nothing"}.`);
    if (!r) setPlatform(row.platform ?? "");
  };

  return (
    <div className={`ed${showLeft ? "" : " nl"}`} role="group" aria-label={`Edit ${row.title}`}>
      <div className="ed-grid">
        <div className="field ed-start">
          <label htmlFor={`${platformId}-start`}>Started on</label>
          <input
            id={`${platformId}-start`}
            type="date"
            className="inp num"
            value={pt.startedOn ?? ""}
            max={today}
            aria-invalid={startErr ? true : undefined}
            aria-describedby={`${platformId}-start-h`}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              if (v > today) return setStartErr("Pick today or an earlier day.");
              setStartErr(null);
              if (v !== pt.startedOn) void savePt({ startedOn: v }, `Set the start date of ${row.title} to ${shortDate(v, today)}.`);
            }}
          />
          <span id={`${platformId}-start-h`} className={`hint${startErr ? " bad" : ""}`} aria-live="polite">
            {startErr}
          </span>
        </div>

        {showLeft ? (
          <>
        <div className="field ed-t">
          <span className="lbl" id={`${platformId}-t`}>
            Target
          </span>
          <div className="seg-ctl lg ed-seg" role="group" aria-labelledby={`${platformId}-t`}>
            {TARGETS.map((t) => (
              <button key={t} type="button" aria-pressed={row.target === t} onClick={() => row.target !== t && void savePt({ target: t }, `Set the target of ${row.title} to ${t}.`)}>
                {t}
              </button>
            ))}
          </div>
          <span className="hint" />
        </div>

        <DurationCommit
          label="Target time"
          minutes={row.targetMin}
          onSave={(m) => savePt({ [field]: m }, `Set your own target time for ${row.title} to ${formatDuration(m)}.`)}
          hint={
            own != null ? (
              <>
                Your own time.{" "}
                <button type="button" className="linkbtn" onClick={() => void savePt({ [field]: null }, `${row.title} now uses the HowLongToBeat time.`)}>
                  Use HowLongToBeat
                </button>
              </>
            ) : row.targetMin != null ? (
              "From HowLongToBeat."
            ) : (
              "No time on file. Enter your own."
            )
          }
        />
          </>
        ) : null}

        <DurationCommit
          label="Played"
          minutes={row.playedMin}
          onSave={(m) => savePt({ played: m }, `Set the time played on ${row.title} to ${formatDuration(m)}.`)}
          hint="The total, including time before you started tracking."
        />

        {showLeft ? (
          <DurationCommit
            label="Time left"
            minutes={row.hoursLeftMin}
            onSave={async (m) => {
              const target = targetFromTimeLeft(row.playedMin, m ?? 0);
              if (target == null) return "Enter more than 0, or play a little first.";
              return savePt({ [field]: target }, `${row.title} has ${formatDuration(m)} left.`);
            }}
            hint="Sets your own target time to played plus this."
          />
        ) : null}

        <TextCommit className="ed-half" label="Area" value={row.currentArea ?? ""} placeholder="Where are you?" onSave={(v) => savePt({ currentArea: v }, `Updated the area for ${row.title}.`)} />

        <div className="field ed-half">
          <label htmlFor={platformId}>Platform</label>
          <Combobox id={platformId} value={platform} onChange={setPlatform} options={platforms} placeholder="e.g. Linux" onBlur={() => void commitPlatform()} blurOnPick />
          <span className="hint" />
        </div>

        <div className="ed-full">
          <TextCommit label="Notes" value={pt.notes ?? ""} multiline placeholder="Where you are, what's next" onSave={(v) => savePt({ notes: v }, `Updated the notes for ${row.title}.`)} />
        </div>

        <div className="ed-full ed-hold">
          <Switch label="On hold" checked={row.onHold} onChange={(v) => void savePt({ onHold: v }, v ? `${row.title} is on hold.` : `${row.title} is back on the go.`)} />
          <span className="hint">{showLeft ? "Games on hold sit at the bottom and are left out of the time-left total." : "Games on hold sit at the bottom of the list."}</span>
        </div>
      </div>

      <div className="ed-lower">
        <div>
          <Sessions item={item} today={today} />
          <div className="ed-add">
            <AddTime playthroughId={row.playthroughId} title={row.title} compact />
          </div>
        </div>
        <dl className="ed-facts">
          <div>
            <dt>Last played</dt>
            <dd className={note ? "quiet" : undefined} title={note ?? undefined}>
              {note ? <Icon icon={AlertCircle} /> : null}
              {lastPlayedText(row, today)}
            </dd>
          </div>
          <div>
            <dt>Pace</dt>
            <dd>{paceText(row)}</dd>
          </div>
          {showLeft ? (
            <div>
              <dt>Estimated finish</dt>
              <dd>{row.estFinish ? shortDate(row.estFinish, today) : <span className="none">{noEstimateReason(row)}</span>}</dd>
            </div>
          ) : null}
        </dl>
      </div>

      <div className="ed-actions">
        <button type="button" className="btn primary" onClick={() => setCompleting(true)}>
          <Icon icon={Check} /> Mark complete
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            onBackToBacklog?.();
            void run(() => actions.toBacklog(row.gameId), `${row.title} moved back to the backlog.`);
          }}
        >
          Back to backlog
        </button>
        <button type="button" className="btn ghost" onClick={() => drawer.open(row.gameId)}>
          Open game details
        </button>
      </div>
      {completing ? <MarkCompleteDialog game={game} playthrough={pt} today={today} onClose={() => setCompleting(false)} /> : null}
    </div>
  );
}
