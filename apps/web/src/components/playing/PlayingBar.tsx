import { RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { pluralize } from "@gt/core";
import { DayField } from "../DayField.tsx";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useSelectedGames } from "../../lib/selectedGames.ts";
import { CompletedIcon, DropIcon, PauseIcon } from "../icons/OwnIcon.tsx";
import { AddToListButton } from "../lists/AddToList.tsx";
import { useSyncFirst } from "./syncFirst.ts";
import "../../styles/actions.css";
import "../../styles/steam-sync.css";

const localToday = () => new Date().toLocaleDateString("sv");

/**
 * The selection bar on Now playing, the Backlog's bar with the ends a run can have: shelve, drop, or mark complete with one
 * date for all. Each is one undoable change.
 */
export function PlayingBar({ games, steamIds, onClear, onDone }: { games: { id: number; title: string }[]; /** Those of them linked to a Steam app. */ steamIds: number[]; onClear: () => void; onDone: () => void }) {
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
  const sync = useSyncFirst(steamIds);
  const close = () => {
    sync.cancel();
    setFinishing(false);
  };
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
        onClose={close}
        title={`Mark ${n} complete`}
        sub="The same finish date goes on every game. You can score each one afterwards."
        width={420}
        onSubmit={async () => {
          if (!day || day > today || sync.progress) return;
          const synced = await sync.run();
          if (!synced) return;
          const missed = synced.failed ? ` Couldn't sync ${synced.failed} of them with Steam.` : "";
          const r = await run(() => actions.bulkRun(ids, "complete", day), `Completed ${n}.${missed}`);
          if (r) {
            setFinishing(false);
            onDone();
          }
        }}
        footer={
          <>
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            {sync.progress ? (
              <button type="button" className="btn" onClick={sync.skip}>
                Finish without waiting
              </button>
            ) : null}
            <button className="btn primary" disabled={busy || !!sync.progress || !day || day > today}>
              {sync.progress ? "Syncing…" : "Mark complete"}
            </button>
          </>
        }
      >
        {sync.progress ? (
          <div className="mc-sync is-syncing">
            <p role="status">
              <Icon icon={RefreshCw} />
              <span>
                Syncing {sync.progress.at} of {sync.progress.of}
              </span>
            </p>
          </div>
        ) : null}
        <div inert={!!sync.progress}>
          <DayField id="pb-day" label="Finished on" value={day} today={today} onChange={setDay} />
        </div>
      </Dialog>
    </div>
  );
}
