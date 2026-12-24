import { Link, useNavigate } from "@tanstack/react-router";
import { GripVertical, LayoutGrid, Plus, Rows3 } from "lucide-react";
import { useRef, useState } from "react";
import { pluralize, type GameList } from "@gt/core";
import { useRunAction } from "../../lib/actions.ts";
import { listApi } from "../../lib/lists.ts";
import { OVERVIEW_VIEWS, type OverviewViewMode } from "../../lib/listViews.ts";
import { useLists } from "../../lib/queries.ts";
import { useDragReorder } from "../../lib/useDragReorder.ts";
import { ListsIcon } from "../icons/OwnIcon.tsx";
import { Button, EmptyState, ErrorState, GameArt, Icon, PageHead, Panel, Skeleton } from "../ui.tsx";
import { useViewPref } from "../views/useViewPrefs.ts";
import { ViewSwitcher, type ViewChoice } from "../views/ViewSwitcher.tsx";
import { BestOf } from "./BestOf.tsx";
import { ListDialog } from "./ListDialog.tsx";

const VIEWS: readonly ViewChoice<OverviewViewMode>[] = [
  { id: "cards", label: "Cards", icon: LayoutGrid },
  { id: "rows", label: "Rows", icon: Rows3 },
];

/** Up to four covers in a fixed two-by-two, so every card is the same height. */
function Mosaic({ list }: { list: GameList }) {
  return (
    <span className="lst-mosaic" aria-hidden="true">
      {list.covers.length === 0 ? (
        <span className="lst-none">
          <Icon icon={ListsIcon} size={28} />
        </span>
      ) : (
        [0, 1, 2, 3].map((n) => (list.covers[n] ? <GameArt key={n} game={list.covers[n]!} variant="card" /> : <span key={n} className="lst-gap" />))
      )}
    </span>
  );
}

/** Your lists as cards or rows. With two or more, each has a grip to put it somewhere else. */
function ListCards({ lists, rows, refetch }: { lists: GameList[]; rows: boolean; refetch: () => void }) {
  const { run } = useRunAction();
  const [announce, setAnnounce] = useState("");
  // The order shown while a move is on its way; moves are sent one after another so the last one wins.
  const [pending, setPending] = useState<number[] | null>(null);
  const moves = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const byId = new Map(lists.map((l) => [l.id, l]));
  const shown = pending ? pending.map((l) => byId.get(l)).filter((l): l is GameList => !!l) : lists;
  const ids = shown.map((l) => l.id);
  const movable = shown.length > 1;

  const move = (listId: number, to: number) => {
    const name = byId.get(listId)?.name ?? "";
    const next = ids.filter((l) => l !== listId);
    next.splice(to, 0, listId);
    setPending(next);
    setAnnounce(`${name} moved to position ${to + 1} of ${next.length}.`);
    const n = ++moves.current;
    const send = () => {
      const p = queue.current.catch(() => {}).then(() => listApi.orderAll(next));
      queue.current = p;
      return p;
    };
    void run(send, `Moved ${name} to number ${to + 1}.`).then((saved) => {
      if (!saved) refetch(); // the lists may have changed elsewhere, which is why it was refused
      if (n === moves.current) setPending(null);
    });
  };
  const { wrap, drag, startDrag, gripKey, dropClass } = useDragReorder<HTMLUListElement>({ items: ".lst-slot", ids, onMove: move, rootClass: "ach-dragging" });

  return (
    <>
      <ul className={`${rows ? "lst-rows" : "lst-cards"}${movable ? " movable" : ""}`} ref={wrap} aria-label="Your lists">
        {shown.map((l, i) => (
          <li key={l.id} className={`lst-slot${drag?.id === l.id ? " dragging" : ""}${dropClass(l.id)}`}>
            <Link to="/lists" search={{ list: l.id }} className="lst-card">
              <Mosaic list={l} />
              <span className="lst-name">{l.name}</span>
              <span className="lst-sub">{pluralize(l.gameIds.length, "game")}</span>
              {rows && l.note ? <span className="lst-rownote">{l.note}</span> : null}
            </Link>
            {movable ? (
              <button
                type="button"
                className="lst-grip"
                data-grip={l.id}
                aria-label={`Move ${l.name}, position ${i + 1} of ${shown.length}`}
                aria-description="Drag, or press the arrow keys to move it."
                title="Drag to reorder, or use the arrow keys"
                onPointerDown={(e) => startDrag(e, l.id)}
                onKeyDown={(e) => gripKey(e, l.id)}
              >
                <Icon icon={GripVertical} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>
    </>
  );
}

export function Overview() {
  const lists = useLists();
  const navigate = useNavigate();
  const { run } = useRunAction();
  const [adding, setAdding] = useState(false);
  const [view, setView, shownView] = useViewPref<OverviewViewMode>("lists", "cards", OVERVIEW_VIEWS);

  const create = async (values: { name: string; note: string | null }) => {
    setAdding(false);
    const made = await run(() => listApi.create(values), `Made the list ${values.name}.`);
    if (made) void navigate({ to: "/lists", search: { list: made.id } });
  };
  const newList = (
    <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
      New list
    </Button>
  );

  return (
    <>
      <PageHead title="Lists" sub="Your own lists, and the best of what you've finished.">
        {newList}
      </PageHead>
      <div className="lst-page">
        <Panel title="Your lists" hue="done" actions={lists.data?.length ? <ViewSwitcher views={VIEWS} value={view} onChange={setView} /> : null}>
          {lists.isError && !lists.data ? (
            <ErrorState error={lists.error} retry={() => void lists.refetch()} />
          ) : !lists.data ? (
            <Skeleton rows={3} height={56} />
          ) : lists.data.length === 0 ? (
            <EmptyState icon={ListsIcon} title="No lists yet">
              Make one for anything: favourites, games to play with friends, a ranking. Add games from the list, a game's details or a right-click.
            </EmptyState>
          ) : (
            <ListCards lists={lists.data} rows={shownView === "rows"} refetch={() => void lists.refetch()} />
          )}
        </Panel>
        <BestOf />
      </div>
      <ListDialog open={adding} title="New list" submit="Make list" onClose={() => setAdding(false)} onSubmit={(v) => void create(v)} />
    </>
  );
}
