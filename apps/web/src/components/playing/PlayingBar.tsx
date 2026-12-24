import { X } from "lucide-react";
import { useState } from "react";
import { pluralize } from "@gt/core";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useSelectedGames } from "../../lib/selectedGames.ts";
import { CompletedIcon, DropIcon, PauseIcon } from "../icons/OwnIcon.tsx";
import { AddToListButton } from "../lists/AddToList.tsx";

const localToday = () => new Date().toLocaleDateString("sv");

/**
 * The selection bar on Now playing, the Backlog's bar with the ends a run can have: shelve, drop, or mark complete with one
 * date for all. Each is one undoable change.
 */
export function PlayingBar({ games, onClear, onDone }: { games: { id: number; title: string }[]; onClear: () => void; onDone: () => void }) {
  const ids = games.map((g) => g.id);
  useSelectedGames(ids);
  const { run, busy } = useRunAction();
  const [finishing, setFinishing] = useState(false);
  const [day, setDay] = useState(localToday);
  const n = pluralize(ids.length, "game");
  const end = async (action: "shelve" | "drop") => {
    const r = await run(() => actions.bulkRun(ids, action), `${action === "shelve" ? "Shelved" : "Dropped"} ${n}.`);
    if (r) onDone();
  };
  const today = localToday();
  return (
    <div className="bbar pl-bbar" role="region" aria-label="Edit selected games">
      <div className="bbar-head">
        <span className="count" aria-live="polite">
          <i aria-hidden="true" />
          {ids.length} selected
        </span>
        <button type="button" className="btn ghost bbar-clear" onClick={onClear}>
          <Icon icon={X} />
          Clear
        </button>
      </div>
      <div className="bbar-acts">
        <AddToListButton games={games} />
        <button type="button" className="btn" disabled={busy} onClick={() => void end("shelve")}>
          <Icon icon={PauseIcon} small />
          Shelve
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void end("drop")}>
          <Icon icon={DropIcon} small />
          Drop
        </button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => setFinishing(true)}>
          <Icon icon={CompletedIcon} small />
          Mark complete
        </button>
      </div>
      <Dialog
        open={finishing}
        onClose={() => setFinishing(false)}
        title={`Mark ${n} complete`}
        sub="The same finish date goes on every game. You can score each one afterwards."
        width={420}
        onSubmit={async () => {
          if (!day || day > today) return;
          const r = await run(() => actions.bulkRun(ids, "complete", day), `Completed ${n}.`);
          if (r) {
            setFinishing(false);
            onDone();
          }
        }}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setFinishing(false)}>
              Cancel
            </button>
            <button className="btn primary" disabled={busy || !day || day > today}>
              Mark complete
            </button>
          </>
        }
      >
        <div className="field">
          <label htmlFor="pb-day">Finished on</label>
          <input id="pb-day" type="date" className="inp num" value={day} max={today} onChange={(e) => setDay(e.target.value)} />
        </div>
      </Dialog>
    </div>
  );
}
