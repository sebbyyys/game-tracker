import { formatDuration } from "@gt/core";
import { useState } from "react";
import { actions, addedText, useRunAction } from "../../lib/actions.ts";
import { api, type Mutation } from "../../lib/api.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import "../../styles/log-time.css";

const localToday = () => new Date().toLocaleDateString("sv");

/** Log time you played: a day (today by default) and how long. It is a separate "Logged" row, apart from Steam's time. */
export function LogTimeDialog({ playthroughId, title, onClose, edit, day: startDay }: { playthroughId: number; title: string; onClose: () => void; /** The day the form starts on (default today). */ day?: string; edit?: { id: number; minutes: number; playedOn: string } }) {
  const today = localToday();
  const [day, setDay] = useState(edit?.playedOn ?? (startDay && startDay <= today ? startDay : today));
  const time = useDurationField(edit?.minutes ?? null);
  const { run, busy } = useRunAction();
  const ready = time.minutes != null && time.minutes > 0 && !!day && day <= today;
  return (
    <Dialog
      open
      onClose={onClose}
      title={edit ? "Edit logged time" : "Log time"}
      sub={title}
      width={420}
      onSubmit={async () => {
        if (!ready || time.minutes == null) return;
        const r = edit
          ? await run(() => api<Mutation<unknown>>(`/api/sessions/${edit.id}`, { method: "PATCH", json: { duration: time.minutes, playedOn: day } }), `Changed the logged time on ${title} to ${formatDuration(time.minutes)}.`)
          : await run(() => actions.addSession(playthroughId, time.minutes!, day), addedText(time.minutes, title));
        if (r) onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !ready}>
            {edit ? "Save" : "Log time"}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="lt-day">Day played</label>
          <input id="lt-day" type="date" className="inp num" value={day} max={today} onChange={(e) => setDay(e.target.value)} />
        </div>
        <DurationField label="How long" field={time} placeholder="e.g. 1h 30m" autoFocus />
      </div>
    </Dialog>
  );
}
