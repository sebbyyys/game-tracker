import { Check, Plus } from "lucide-react";
import { useId, useRef, useState } from "react";
import { pluralize, type GameList } from "@gt/core";
import { useRunAction } from "../../lib/actions.ts";
import { listApi } from "../../lib/lists.ts";
import { useLists } from "../../lib/queries.ts";
import { Dialog } from "../Dialog.tsx";
import { Button, ErrorState, Icon, Skeleton } from "../ui.tsx";
import "../../styles/lists.css";

/** Tick the lists a game is on, or make a new one with it already there. Each tick is saved at once. */
export function AddToListDialog({ game, onClose }: { game: { id: number; title: string }; onClose: () => void }) {
  const id = useId();
  const lists = useLists();
  const { run } = useRunAction();
  const [name, setName] = useState("");
  // What a box shows while its change is on the way. Changes are sent one after another, so quick ticks all count.
  const [want, setWant] = useState<Record<number, boolean>>({});
  const latest = useRef<Record<number, number>>({});
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const toggle = (list: GameList, on: boolean) => {
    setWant((w) => ({ ...w, [list.id]: on }));
    const n = (latest.current[list.id] = (latest.current[list.id] ?? 0) + 1);
    const send = () => {
      const p = queue.current.catch(() => {}).then(() => (on ? listApi.add(list.id, [game.id]) : listApi.take(list.id, game.id)));
      queue.current = p;
      return p;
    };
    void run(send, on ? `Added ${game.title} to ${list.name}.` : `Removed ${game.title} from ${list.name}.`).then(() => {
      if (latest.current[list.id] === n) setWant(({ [list.id]: _, ...rest }) => rest);
    });
  };
  const create = async () => {
    const listName = name.trim();
    if (!listName) return;
    setName("");
    const made = await run(() => listApi.create({ name: listName, gameIds: [game.id] }), `Made the list ${listName} with ${game.title} on it.`);
    if (!made) setName(listName);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add to list"
      sub={game.title}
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
          <p className="muted">No lists yet. Name one below to start it with this game.</p>
        ) : (
          <ul className="lst-ticks" aria-label="Your lists">
            {lists.data.map((l) => (
              <li key={l.id}>
                <label className="check">
                  <input type="checkbox" checked={want[l.id] ?? l.gameIds.includes(game.id)} onChange={(e) => toggle(l, e.target.checked)} />
                  <span>{l.name}</span>
                </label>
                <span className="lst-sub">{pluralize(l.gameIds.length, "game")}</span>
              </li>
            ))}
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
