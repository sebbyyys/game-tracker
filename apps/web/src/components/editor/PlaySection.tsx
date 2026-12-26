import { AlertCircle, Pencil, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { formatDuration, SOURCE_LABEL, TARGET_OVERRIDE_FIELD, targetFromTimeLeft, type Target } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { api, type Mutation } from "../../lib/api.ts";
import { lastPlayedText, shortDate } from "../../lib/dates.ts";
import { useSessions } from "../../lib/queries.ts";
import { DurationCommit, Switch, TextCommit, type SaveResult } from "../playing/fields.tsx";
import { paceText, quietNote, useShowProgress, type PlayingItem } from "../playing/parts.tsx";
import { IconButton, Icon } from "../ui.tsx";
import { NamesField } from "../people/NamesField.tsx";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { TargetPicker } from "./controls.tsx";
import "../../styles/play-fields.css";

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
  const [logging, setLogging] = useState(false);
  const [editing, setEditing] = useState<null | { id: number; minutes: number; playedOn: string }>(null);
  return (
    <div className="ed-sessions">
      <div className="ed-sessions-h">
        <h4 className="ed-h">Sessions</h4>
        <button type="button" className="btn sm" onClick={() => setLogging(true)}>
          Log time
        </button>
      </div>
      {logging ? <LogTimeDialog playthroughId={item.row.playthroughId} title={item.row.title} onClose={() => setLogging(false)} /> : null}
      {editing ? <LogTimeDialog playthroughId={item.row.playthroughId} title={item.row.title} edit={editing} onClose={() => setEditing(null)} /> : null}
      {q.isError ? (
        <p className="hint bad" role="alert">
          Couldn't load the sessions. Reload the page to try again.
        </p>
      ) : !q.data ? (
        <p className="hint">Loading sessions…</p>
      ) : mine.length === 0 ? (
        <p className="hint">No time yet. Steam adds one row per day, and time you log shows up here too.</p>
      ) : (
        <ul className="ed-slist" aria-label={`Sessions for ${item.row.title}`}>
          {mine.map((s) => (
            <li key={s.id}>
              <span className="d">{shortDate(s.playedOn, today)}</span>
              <span className="m">{formatDuration(s.minutes)}</span>
              <span className="note" title={s.note ?? undefined}>
                <span className={`src-tag ${s.source}`}>{SOURCE_LABEL[s.source]}</span>
                {s.source === "manual" && s.note ? ` ${s.note}` : ""}
              </span>
              <span className="dw-sess-act">
                {s.source === "manual" ? <IconButton icon={Pencil} label={`Edit ${formatDuration(s.minutes)} session from ${shortDate(s.playedOn, today)}`} onClick={() => setEditing({ id: s.id, minutes: s.minutes, playedOn: s.playedOn })} /> : null}
                <IconButton
                  icon={Trash2}
                  label={`Delete ${formatDuration(s.minutes)} session from ${shortDate(s.playedOn, today)}`}
                  onClick={() => void run(() => api<Mutation<unknown>>(`/api/sessions/${s.id}`, { method: "DELETE" }), `Removed ${formatDuration(s.minutes)} from ${item.row.title}.`)}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The play fields of a game being played: started on, target, target time, played, time left, clock start, area, notes, on hold,
 * then the sessions. The same component is the Play section of the editor and the quick panel on Now playing.
 * Every field saves on blur or Enter (toggles, dates and the target on change) with an Undo toast; bad input shows a message and is not saved.
 */
export function PlayFields({ item, today }: { item: PlayingItem; today: string }) {
  const { row, playthrough: pt, game } = item;
  const { run } = useRunAction();
  const showProgress = useShowProgress() && !game.ongoing;
  const [startErr, setStartErr] = useState<string | null>(null);
  const uid = useId();
  const savePt = async (patch: Record<string, unknown>, message: string): Promise<SaveResult> => ((await run(() => actions.updatePlaythrough(pt.id, patch), message)) ? null : FAILED);
  const own = ownTime(item, row.target);
  const field = TARGET_OVERRIDE_FIELD[row.target];
  const note = quietNote(row, game.ongoing);
  // What you're aiming for is your own choice, so it stays editable with progress off.
  const picker = game.ongoing ? null : (
    <div className="field ed-t">
      <TargetPicker value={row.target} labelId={`${uid}-t`} onChange={(t) => void savePt({ target: t }, `Set the target of ${row.title} to ${t}.`)} />
    </div>
  );

  return (
    <div className={`ed${showProgress ? "" : " nl"}`}>
      <div className="ed-grid">
        {showProgress ? null : picker}
        <div className="field ed-start">
          <label htmlFor={`${uid}-start`}>Started on</label>
          <input
            id={`${uid}-start`}
            type="date"
            className="inp num"
            value={pt.startedOn ?? ""}
            max={today}
            aria-invalid={startErr ? true : undefined}
            aria-describedby={`${uid}-start-h`}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              if (v > today) return setStartErr("Pick today or an earlier day.");
              setStartErr(null);
              if (v !== pt.startedOn) void savePt({ startedOn: v }, `Set the start date of ${row.title} to ${shortDate(v, today)}.`);
            }}
          />
          <span id={`${uid}-start-h`} className={`hint${startErr ? " bad" : ""}`} aria-live="polite">
            {startErr}
          </span>
        </div>

        {showProgress ? (
          <>
            {picker}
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
          minutes={row.loggedMin}
          onSave={(m) => savePt({ played: m }, `Set the time played on ${row.title} to ${formatDuration(m)}.`)}
          hint={
            pt.clockStartMin > 0
              ? `The game's whole clock. This run is ${formatDuration(row.playedMin)}: the ${formatDuration(pt.clockStartMin)} from before the run is left out.`
              : row.playedSource === "steam"
                ? "Your own total. Steam's time is higher, so that is what shows."
                : "The total, including time before you started tracking."
          }
        />

        {showProgress ? (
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

        <DurationCommit
          className="ed-half"
          label="Clock start"
          minutes={pt.clockStartMin}
          onSave={(m) => savePt({ clockStart: m }, `Set the clock start of ${row.title} to ${formatDuration(m)}.`)}
          hint="Time already on the clock when tracking began. Pace only counts time after it."
        />
        <TextCommit className="ed-half" label="Area" value={row.currentArea ?? ""} placeholder="Where are you?" onSave={(v) => savePt({ currentArea: v }, `Updated the area for ${row.title}.`)} />

        <div className="ed-full">
          <TextCommit label="Playthrough notes" value={pt.notes ?? ""} multiline placeholder="Where you are, what's next" onSave={(v) => savePt({ notes: v }, `Updated the notes for ${row.title}.`)} />
        </div>

        <NamesField className="field ed-full" names={pt.playedWith ?? []} onChange={async (next) => (await savePt({ playedWith: next }, `Names on ${row.title} updated.`)) === null} />

        <div className="ed-full ed-hold">
          <Switch label="On hold" checked={row.onHold} onChange={(v) => void savePt({ onHold: v }, v ? `${row.title} is on hold.` : `${row.title} is back on the go.`)} />
          <span className="hint">{showProgress ? "Games on hold sit at the bottom and are left out of the time-left total." : "Games on hold sit at the bottom of the list."}</span>
        </div>
      </div>

      <div className="ed-lower">
        <div>
          <Sessions item={item} today={today} />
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
        </dl>
      </div>
    </div>
  );
}
