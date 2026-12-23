import { Pencil, Trash2 } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import type { RunNote } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { IconButton } from "../ui.tsx";
import { niceDate } from "./shared.tsx";

/** How many entries of each list show before "Show all". */
const SHOWN = 3;

/**
 * A run's journal on its card: the form for a new note (opened by the card's "Add note"), your notes and, below them,
 * where you've been (the history of the Area box). `current` is the Area of the run being played, else null.
 */
export function RunNotes({ playthroughId, journal, current, today, adding, onAdded }: { playthroughId: number; journal: readonly RunNote[]; current: string | null; today: string; adding: boolean; onAdded: () => void }) {
  const { run, busy } = useRunAction();
  const newest = [...journal].reverse(); // the server sends them oldest first
  const notes = newest.filter((n) => n.kind === "note");
  const areas = newest.filter((n) => n.kind === "area");
  if (!adding && !journal.length) return null;
  return (
    <div className="rn-notes">
      {adding ? (
        <NoteForm
          label="Note"
          today={today}
          busy={busy}
          onCancel={onAdded}
          onSave={async (text, notedOn) => {
            if ((await run(() => actions.addNote(playthroughId, { text, notedOn }), "Note added.")) !== undefined) onAdded();
          }}
        />
      ) : null}
      <Entries title="Notes" kind="note" list={notes} today={today} />
      <Entries title="Where you've been" kind="area" list={areas} today={today} now={current !== null && areas[0]?.text === current.trim() ? areas[0].id : null} />
    </div>
  );
}

/** One of the two dated lists, newest first, each entry with Edit and Delete (the toast undoes it). */
function Entries({ title, kind, list, today, now = null }: { title: string; kind: RunNote["kind"]; list: RunNote[]; today: string; now?: number | null }) {
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const { run, busy } = useRunAction();
  const ul = useRef<HTMLUListElement>(null);
  if (!list.length) return null;
  const what = kind === "area" ? "area entry" : "note";
  const close = (id: number) => {
    flushSync(() => setEditing(null));
    ul.current?.querySelector<HTMLButtonElement>(`[data-note="${id}"] button`)?.focus();
  };
  return (
    <section className={`rn-jr ${kind}`} aria-label={title}>
      <h4>{title}</h4>
      <ul ref={ul}>
        {(all ? list : list.slice(0, SHOWN)).map((n) => (
          <li key={n.id} data-note={n.id}>
            {editing === n.id ? (
              <NoteForm
                label={kind === "area" ? "Area" : "Note"}
                line={kind === "area"}
                note={n}
                today={today}
                busy={busy}
                onCancel={() => close(n.id)}
                onSave={async (text, notedOn) => {
                  if ((await run(() => actions.updateNote(n.id, { text, notedOn }), kind === "area" ? "Area entry saved." : "Note saved.")) !== undefined) close(n.id);
                }}
              />
            ) : (
              <>
                <span className="rn-jr-d num">{niceDate(n.notedOn)}</span>
                <p>
                  {n.text}
                  {n.id === now ? <span className="rn-now">Now</span> : null}
                </p>
                <span className="rn-jr-act">
                  <IconButton icon={Pencil} label={`Edit ${what} of ${niceDate(n.notedOn)}`} onClick={() => setEditing(n.id)} />
                  <IconButton icon={Trash2} label={`Delete ${what} of ${niceDate(n.notedOn)}`} disabled={busy} onClick={() => void run(() => actions.deleteNote(n.id), kind === "area" ? "Area entry deleted." : "Note deleted.")} />
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {list.length > SHOWN ? (
        <button type="button" className="btn sm" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${list.length}`}
        </button>
      ) : null}
    </section>
  );
}

/** Text and date. Ctrl or Cmd with Enter saves; Esc closes just the form, not the game behind it. */
function NoteForm({ label, line = false, note, today, busy, onSave, onCancel }: { label: string; line?: boolean; note?: RunNote; today: string; busy: boolean; onSave: (text: string, notedOn: string) => Promise<void>; onCancel: () => void }) {
  const [text, setText] = useState(note?.text ?? "");
  const [date, setDate] = useState(note?.notedOn ?? today);
  const id = useId(); // two runs can each have a form open
  const ready = !busy && text.trim() !== "" && date !== "" && date <= today;
  const save = () => {
    if (ready) void onSave(text.trim(), date);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      save();
    }
  };
  const field = { id: `${id}-t`, value: text, maxLength: 2000, autoFocus: true, onChange: (e: { target: { value: string } }) => setText(e.target.value) };
  return (
    <form
      className="rn-jr-form"
      onKeyDown={keys}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="field">
        <label htmlFor={field.id}>{label}</label>
        {line ? <input className="inp" {...field} /> : <textarea className="txa" rows={3} {...field} />}
      </div>
      <div className="rn-jr-row">
        <div className="field">
          <label htmlFor={`${id}-d`}>Date</label>
          <input id={`${id}-d`} type="date" className="inp num" max={today} required value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <button type="submit" className="btn primary sm" disabled={!ready}>
          Save
        </button>
        <button type="button" className="btn sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
