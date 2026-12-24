import { Check, Plus } from "lucide-react";
import { useId, useRef, useState } from "react";
import { pluralize, type GameList } from "@gt/core";
import { useRunAction } from "../../lib/actions.ts";
import { listApi } from "../../lib/lists.ts";
import { countOn } from "../../lib/listViews.ts";
import { useLists } from "../../lib/queries.ts";
import { Dialog } from "../Dialog.tsx";
import { ListsIcon } from "../icons/OwnIcon.tsx";
import { Button, ErrorState, Icon, Skeleton } from "../ui.tsx";
import "../../styles/lists.css";

type Picked = { id: number; title: string };

/**
 * Tick the lists these games are on, or make a new one with them already there. Each tick is saved at once.
 * With several games, a list that has only some of them is half-ticked; ticking it adds the rest.
 */
export function AddToListDialog({ games, onClose }: { games: Picked[]; onClose: () => void }) {
  const id = useId();
  const lists = useLists();
  const { run } = useRunAction();
  const [name, setName] = useState("");
  // What a box shows while its change is on the way. Changes are sent one after another, so quick ticks all count.
  const [want, setWant] = useState<Record<number, boolean>>({});
  const latest = useRef<Record<number, number>>({});
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const ids = games.map((g) => g.id);
  const one = games.length === 1 ? games[0]! : null;
  const what = one ? one.title : `${games.length} games`;
  const onIt = (list: GameList) => (want[list.id] === undefined ? countOn(list.gameIds, ids) : want[list.id] ? ids.length : 0);

  const toggle = (list: GameList, on: boolean) => {
    const changed = one ? one.title : pluralize(on ? ids.length - onIt(list) : onIt(list), "game");
    setWant((w) => ({ ...w, [list.id]: on }));
    const n = (latest.current[list.id] = (latest.current[list.id] ?? 0) + 1);
    const send = () => {
      // The server skips what is already on the list, or already off it, so all of them can be sent.
      const p = queue.current.catch(() => {}).then(() => (on ? listApi.add(list.id, ids) : one ? listApi.take(list.id, one.id) : listApi.takeMany(list.id, ids)));
      queue.current = p;
      return p;
    };
    void run(send, on ? `Added ${changed} to ${list.name}.` : `Removed ${changed} from ${list.name}.`).then(() => {
      if (latest.current[list.id] === n) setWant(({ [list.id]: _, ...rest }) => rest);
    });
  };
  const create = async () => {
    const listName = name.trim();
    if (!listName) return;
    setName("");
    const made = await run(() => listApi.create({ name: listName, gameIds: ids }), `Made the list ${listName} with ${what} on it.`);
    if (!made) setName(listName);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add to list"
      sub={what}
      width={440}
      onSubmit={() => void create()}
      footer={
        <button type="button" className="btn primary" onClick={onClose}>
          <Icon icon={Check} />
          Done
        </button>
      }
    >
      <div className="lst-form">
        {lists.isError && !lists.data ? (
          <ErrorState error={lists.error} retry={() => void lists.refetch()} />
        ) : !lists.data ? (
          <Skeleton rows={3} height={32} />
        ) : lists.data.length === 0 ? (
          <p className="muted">No lists yet. Name one below to start it with {one ? "this game" : "these games"}.</p>
        ) : (
          <ul className="lst-ticks" aria-label="Your lists">
            {lists.data.map((l) => {
              const n = onIt(l);
              const some = n > 0 && n < ids.length;
              return (
                <li key={l.id}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={n === ids.length}
                      ref={(el) => {
                        if (el) el.indeterminate = some;
                      }}
                      aria-describedby={some ? `${id}-s${l.id}` : undefined}
                      onChange={(e) => toggle(l, e.target.checked)}
                    />
                    <span>{l.name}</span>
                  </label>
                  <span className="lst-sub" id={`${id}-s${l.id}`}>
                    {some ? `${n} of ${ids.length} on it` : pluralize(l.gameIds.length, "game")}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <div className="field">
          <label htmlFor={`${id}-n`}>New list</label>
          <div className="lst-new">
            <input id={`${id}-n`} className="inp" value={name} maxLength={120} autoComplete="off" placeholder="Name" onChange={(e) => setName(e.target.value)} />
            <Button type="submit" icon={Plus} disabled={!name.trim()}>
              Make list
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** "Add to list" for the selection bars. The selection stays after the dialog closes. */
export function AddToListButton({ games }: { games: Picked[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => button.current?.focus()); // once the dialog has gone, or the page stays inert
  };
  return (
    <>
      <button type="button" className="btn" ref={button} onClick={() => setOpen(true)}>
        <Icon icon={ListsIcon} small />
        Add to list
      </button>
      {open ? <AddToListDialog games={games} onClose={close} /> : null}
    </>
  );
}
