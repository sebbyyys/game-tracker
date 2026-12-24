import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ImagePlus, LayoutGrid, LayoutList, Pencil, Rows3, Trash2, X } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";
import { pluralize, type GameListDetail, type ListEntry, type ListViewMode } from "@gt/core";
import { useRunAction } from "../../lib/actions.ts";
import { listApi } from "../../lib/lists.ts";
import { arrange, type StatusFilter } from "../../lib/listViews.ts";
import { STATUS_LABEL } from "../../lib/nav.ts";
import { keys, queryOptions } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import { useOpenGame } from "../../router.tsx";
import { GamePicker } from "../achievements/GamePicker.tsx";
import { Dialog } from "../Dialog.tsx";
import { ListsIcon } from "../icons/OwnIcon.tsx";
import { Select } from "../Select.tsx";
import { Button, EmptyState, ErrorState, Icon, PageHead, Panel, Skeleton } from "../ui.tsx";
import { SortControl, type SortOption } from "../views/SortControl.tsx";
import type { SortState } from "../views/types.ts";
import { ViewSwitcher, type ViewChoice } from "../views/ViewSwitcher.tsx";
import { coverText, ListCover, ListCoverDialog } from "./ListCover.tsx";
import { ListDialog } from "./ListDialog.tsx";
import { ListCovers, ListDetails, ListRows } from "./ListViews.tsx";

const VIEWS: readonly ViewChoice<ListViewMode>[] = [
  { id: "list", label: "List", icon: Rows3 },
  { id: "covers", label: "Covers", icon: LayoutGrid },
  { id: "details", label: "Details", icon: LayoutList },
];
const SHOWN_AS = { list: ListRows, covers: ListCovers, details: ListDetails };
const SORTS: SortOption[] = [
  { id: "title", label: "Title" },
  { id: "score", label: "Score", defaultDesc: true },
  { id: "year", label: "Release year", defaultDesc: true },
];
const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "backlog", label: STATUS_LABEL.backlog },
  { value: "wishlist", label: "Wishlist" },
  { value: "playing", label: STATUS_LABEL.playing },
  { value: "completed", label: STATUS_LABEL.completed },
];

/**
 * The view this list opens in, saved with it. The switch shows a new choice at once; `shown` follows without blocking
 * that paint, as on other pages. Choices are saved one after another, so the last one wins.
 */
function useListView(list: GameListDetail) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<ListViewMode | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const view = picked ?? list.view ?? "list";
  const setView = (v: ListViewMode) => {
    setPicked(v);
    queue.current = queue.current
      .then(() => listApi.view(list.id, v))
      // Only the view: the rest of this answer may be older than what a change since has brought.
      .then((saved) => qc.setQueryData<GameListDetail>(keys.list(list.id), (old) => old && { ...old, view: saved.view }))
      .catch((e: Error) => void toast(e.message, { tone: "error" }));
  };
  return [view, setView, useDeferredValue(view)] as const;
}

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
  const [covering, setCovering] = useState(false);
  const [announce, setAnnounce] = useState("");
  // The order shown while a move is on its way; moves are sent one after another so the last one wins.
  const [pending, setPending] = useState<number[] | null>(null);
  const moves = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // The switch shows the new setting at once, not after the round trip.
  const [numbering, setNumbering] = useState<boolean | null>(null);
  const numbered = numbering ?? list.numbered;
  const [view, setView, shownView] = useListView(list);
  const [sort, setSort] = useState<SortState>();
  const [filter, setFilter] = useState<StatusFilter>("all");

  const byId = new Map(list.items.map((i) => [i.game.id, i]));
  const ordered = pending ? pending.map((g) => byId.get(g)).filter((i): i is ListEntry => !!i) : list.items;
  const ids = ordered.map((i) => i.game.id);
  const title = (gameId: number) => byId.get(gameId)?.game.title ?? "";
  const entries = arrange(ordered, filter, sort);
  const movable = !sort && filter === "all";
  const finished = list.items.filter((i) => i.game.status === "completed").length;
  const Shown = SHOWN_AS[shownView];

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
        <Button icon={ImagePlus} onClick={() => setCovering(true)}>
          Change cover
        </Button>
        <Button icon={Pencil} onClick={() => setEditing(true)}>
          Edit
        </Button>
        <Button icon={Trash2} onClick={() => setDeleting(true)}>
          Delete list
        </Button>
      </PageHead>
      {list.items.length > 0 || list.coverPicture || list.note ? (
        <div className="lst-top">
          {list.items.length > 0 || list.coverPicture ? (
            <div className="lst-banner" role="img" aria-label={coverText(list)}>
              <ListCover list={list} />
            </div>
          ) : null}
          {list.note ? <p className="lst-note">{list.note}</p> : null}
        </div>
      ) : null}
      <Panel className="lst-one">
        <GamePicker label="Add a game" value={null} exclude={list.gameIds} onChange={(gameId) => gameId && void run(() => listApi.add(list.id, [gameId]), `Added to ${list.name}.`)} />
        {list.items.length === 0 ? (
          <EmptyState icon={ListsIcon} title="Nothing on this list yet">
            Search above, or choose Add to list on any game.
          </EmptyState>
        ) : (
          <>
            <div className="lst-bar">
              <div className="lst-fin">
                <span>
                  {finished} of {list.items.length} finished
                </span>
                <span className="lst-meter" aria-hidden="true">
                  <i style={{ width: `${(100 * finished) / list.items.length}%` }} />
                </span>
              </div>
              <Select aria-label="Status" className="lst-status" fit="min" value={filter} onChange={(v) => setFilter(v as StatusFilter)} options={FILTERS} />
              <SortControl options={SORTS} sort={sort} onChange={setSort} defaultLabel="Your order" />
              <ViewSwitcher views={VIEWS} value={view} onChange={setView} />
            </div>
            {movable ? null : <p className="lst-hint">To move games, sort by Your order and show all statuses.</p>}
            {entries.length === 0 ? (
              <p className="lst-hint">No game on this list has that status.</p>
            ) : (
              <Shown label={list.name} entries={entries} total={list.items.length} numbered={numbered} movable={movable} onMove={move} onOpen={openGame} onRemove={(g) => void run(() => listApi.take(list.id, g.id), `Removed ${g.title} from the list.`)} />
            )}
          </>
        )}
        <div className="sr-only" role="status" aria-live="polite">
          {announce}
        </div>
      </Panel>
      <ListDialog open={editing} title="Edit list" submit="Save" initial={list} onClose={() => setEditing(false)} onSubmit={rename} onCover={() => setCovering(true)} />
      <ListCoverDialog list={list} open={covering} onClose={() => setCovering(false)} />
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
