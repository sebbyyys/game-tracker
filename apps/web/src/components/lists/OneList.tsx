import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, GripVertical, Pencil, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { pluralize, type GameListDetail, type ListEntry } from "@gt/core";
import { useRunAction } from "../../lib/actions.ts";
import { listApi } from "../../lib/lists.ts";
import { STATUS_HUE, STATUS_LABEL } from "../../lib/nav.ts";
import { queryOptions } from "../../lib/queries.ts";
import { useDragReorder } from "../../lib/useDragReorder.ts";
import { useOpenGame } from "../../router.tsx";
import { GamePicker } from "../achievements/GamePicker.tsx";
import { Dialog } from "../Dialog.tsx";
import { ListsIcon } from "../icons/OwnIcon.tsx";
import { Button, EmptyState, ErrorState, GameArt, Icon, IconButton, PageHead, Panel, Pill, Skeleton } from "../ui.tsx";
import { ListDialog } from "./ListDialog.tsx";

const AllLists = () => (
  <Link to="/lists" className="btn ghost sm lst-back">
    <Icon icon={ArrowLeft} small />
    All lists
  </Link>
);

export function OneList({ id }: { id: number }) {
  const list = useQuery(queryOptions.list(id));
  // Undoing the change that made a list leaves this page on a list that no longer exists, with the old copy still cached.
  const gone = (list.error as { status?: number } | null)?.status === 404;
  if (list.data && !gone) return <ListView key={id} list={list.data} />;
  return (
    <>
      <AllLists />
      <Panel>
        {gone ? (
          <EmptyState icon={ListsIcon} title="This list is gone">
            It was deleted, or the link is old. Your other lists are under All lists.
          </EmptyState>
        ) : list.isError ? (
          <ErrorState error={list.error} retry={() => void list.refetch()} />
        ) : (
          <Skeleton rows={6} height={44} />
        )}
      </Panel>
    </>
  );
}

function ListView({ list }: { list: GameListDetail }) {
  const navigate = useNavigate();
  const openGame = useOpenGame();
  const { run } = useRunAction();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [announce, setAnnounce] = useState("");
  // The order shown while a move is on its way; moves are sent one after another so the last one wins.
  const [pending, setPending] = useState<number[] | null>(null);
  const moves = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // The switch shows the new setting at once, not after the round trip.
  const [numbering, setNumbering] = useState<boolean | null>(null);
  const numbered = numbering ?? list.numbered;

  const byId = new Map(list.items.map((i) => [i.game.id, i]));
  const shown = pending ? pending.map((g) => byId.get(g)).filter((i): i is ListEntry => !!i) : list.items;
  const ids = shown.map((i) => i.game.id);
  const title = (gameId: number) => byId.get(gameId)?.game.title ?? "";

  const move = (gameId: number, to: number) => {
    const next = ids.filter((g) => g !== gameId);
    next.splice(to, 0, gameId);
    setPending(next);
    setAnnounce(`${title(gameId)} moved to position ${to + 1} of ${next.length}.`);
    const n = ++moves.current;
    const send = () => {
      const p = queue.current.catch(() => {}).then(() => listApi.order(list.id, next));
      queue.current = p;
      return p;
    };
    void run(send, `Moved ${title(gameId)} to number ${to + 1}.`).then(() => {
      if (n === moves.current) setPending(null);
    });
  };
  const { wrap, drag, startDrag, gripKey, dropClass } = useDragReorder<HTMLOListElement>({ items: ".lst-item", ids, onMove: move, rootClass: "ach-dragging" });

  const setNumbered = (on: boolean) => {
    setNumbering(on);
    void run(() => listApi.update(list.id, { numbered: on }), on ? "Numbering on." : "Numbering off.").then(() => setNumbering(null));
  };
  const rename = (values: { name: string; note: string | null }) => {
    setEditing(false);
    void run(() => listApi.update(list.id, values), "List saved.");
  };
  const remove = () => {
    setDeleting(false);
    void run(async () => {
      const done = await listApi.remove(list.id);
      // Leave before the data refreshes, or this page would ask for the list that has just gone.
      await navigate({ to: "/lists" });
      return done;
    }, `Deleted the list ${list.name}. Its games stay in the tracker.`);
  };

  return (
    <>
      <AllLists />
      <PageHead title={list.name} sub={pluralize(list.items.length, "game")}>
        <label className="check">
          <input type="checkbox" role="switch" checked={numbered} onChange={(e) => setNumbered(e.target.checked)} />
          Numbered
        </label>
        <Button icon={Pencil} onClick={() => setEditing(true)}>
          Edit
        </Button>
        <Button icon={Trash2} onClick={() => setDeleting(true)}>
          Delete list
        </Button>
      </PageHead>
      {list.note ? <p className="lst-note">{list.note}</p> : null}
      <Panel className="lst-one">
        <GamePicker label="Add a game" value={null} exclude={list.gameIds} onChange={(gameId) => gameId && void run(() => listApi.add(list.id, [gameId]), `Added to ${list.name}.`)} />
        {shown.length === 0 ? (
          <EmptyState icon={ListsIcon} title="Nothing on this list yet">
            Search above, or choose Add to list on any game.
          </EmptyState>
        ) : (
          <ol className={`lst-items${numbered ? " numbered" : ""}`} ref={wrap} aria-label={list.name}>
            {shown.map((it, i) => (
              <li key={it.game.id} className={`lst-item${drag?.id === it.game.id ? " dragging" : ""}${dropClass(it.game.id)}`}>
                <button
                  type="button"
                  className="lst-grip"
                  data-grip={it.game.id}
                  aria-label={`Move ${it.game.title}, position ${i + 1} of ${shown.length}`}
                  aria-description="Drag, or press the up and down arrow keys to move it."
                  title="Drag to reorder, or use the arrow keys"
                  onPointerDown={(e) => startDrag(e, it.game.id)}
                  onKeyDown={(e) => gripKey(e, it.game.id)}
                >
                  <Icon icon={GripVertical} />
                </button>
                {numbered ? <span className="lst-num">{i + 1}</span> : null}
                <button type="button" className="lst-open" data-game-id={it.game.id} onClick={() => openGame(it.game.id)}>
                  <GameArt game={it.game} w={64} />
                  <span className="lst-txt">
                    <span className="lst-title">{it.game.title}</span>
                    <span className="lst-sub">
                      <Pill hue={STATUS_HUE[it.game.status]}>{STATUS_LABEL[it.game.status]}</Pill>
                      {it.game.releaseYear ? <span>{it.game.releaseYear}</span> : null}
                    </span>
                    {it.note ? <span className="lst-why">{it.note}</span> : null}
                  </span>
                </button>
                <span className="lst-score">
                  {it.game.score == null ? (
                    <span className="muted">Not scored</span>
                  ) : (
                    <>
                      <b>{it.game.score}</b>/10
                    </>
                  )}
                </span>
                <IconButton icon={X} label={`Remove ${it.game.title} from this list`} className="lst-x" onClick={() => void run(() => listApi.take(list.id, it.game.id), `Removed ${it.game.title} from the list.`)} />
              </li>
            ))}
          </ol>
        )}
        <div className="sr-only" role="status" aria-live="polite">
          {announce}
        </div>
      </Panel>
      <ListDialog open={editing} title="Edit list" submit="Save" initial={list} onClose={() => setEditing(false)} onSubmit={rename} />
      <Dialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete ${list.name}?`}
        width={440}
        onSubmit={remove}
        footer={
          <>
            <button type="button" className="btn ghost" onClick={() => setDeleting(false)}>
              <Icon icon={X} />
              Cancel
            </button>
            <button type="submit" className="btn danger">
              <Icon icon={Trash2} />
              Delete list
            </button>
          </>
        }
      >
        <p>Only the list goes. Its games stay in the tracker, and you can undo this.</p>
      </Dialog>
    </>
  );
}
