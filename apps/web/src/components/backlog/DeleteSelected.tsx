import { Trash2, X } from "lucide-react";
import { useState } from "react";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import { actions, useRunAction } from "../../lib/actions.ts";

const SHOWN = 5;

/**
 * "Delete" for the selection bars (Backlog, Completed, Wishlist). Asks first, listing a few titles;
 * the delete is a soft delete, so the toast and the activity log can bring the games back.
 * Focus starts on Cancel.
 */
export function DeleteSelected({ games, onDone }: { games: { id: number; title: string }[]; onDone: () => void }) {
  const { run, busy } = useRunAction();
  const [open, setOpen] = useState(false);
  const n = games.length;
  const noun = n === 1 ? "game" : "games";
  const shown = games.slice(0, SHOWN);

  const confirm = async () => {
    const r = await run(() => actions.bulkDelete(games.map((g) => g.id)), (res) => `Deleted ${res.count} ${res.count === 1 ? "game" : "games"}.`);
    setOpen(false);
    if (r) onDone();
  };

  return (
    <>
      <button type="button" className="btn danger" onClick={() => setOpen(true)}>
        <Icon icon={Trash2} />
        Delete
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Delete ${n} ${noun}?`}
        width={440}
        onSubmit={() => void confirm()}
        footer={
          <>
            <button type="button" className="btn ghost" data-autofocus onClick={() => setOpen(false)}>
              <Icon icon={X} />
              Cancel
            </button>
            <button type="submit" className="btn danger" disabled={busy}>
              <Icon icon={Trash2} />
              Delete {n} {noun}
            </button>
          </>
        }
      >
        <ul className="del-list">
          {shown.map((g) => (
            <li key={g.id}>{g.title}</li>
          ))}
          {n > SHOWN ? <li className="muted">and {n - SHOWN} more</li> : null}
        </ul>
        <p className="muted">You can undo this from the toast or the activity log.</p>
      </Dialog>
    </>
  );
}

/** A small selection bar for tables without bulk edits (Completed, Wishlist): the count, Clear and Delete. */
export function DeleteBar({ games, onClear }: { games: { id: number; title: string }[]; onClear: () => void }) {
  return (
    <div className="bbar" role="region" aria-label="Selected rows">
      <div className="bbar-head">
        <span className="count" aria-live="polite">
          <i aria-hidden="true" />
          {games.length} selected
        </span>
        <button type="button" className="btn ghost bbar-clear" onClick={onClear}>
          <Icon icon={X} />
          Clear
        </button>
      </div>
      <div className="bbar-acts">
        <DeleteSelected games={games} onDone={onClear} />
      </div>
    </div>
  );
}
