import { Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { pluralize, type GameList } from "@gt/core";
import { useRunAction } from "../../lib/actions.ts";
import { listApi } from "../../lib/lists.ts";
import { useLists } from "../../lib/queries.ts";
import { ListsIcon } from "../icons/OwnIcon.tsx";
import { Button, EmptyState, ErrorState, GameArt, Icon, PageHead, Panel, Skeleton } from "../ui.tsx";
import { BestOf } from "./BestOf.tsx";
import { ListDialog } from "./ListDialog.tsx";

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

export function Overview() {
  const lists = useLists();
  const navigate = useNavigate();
  const { run } = useRunAction();
  const [adding, setAdding] = useState(false);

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
        <Panel title="Your lists" hue="done">
          {lists.isError && !lists.data ? (
            <ErrorState error={lists.error} retry={() => void lists.refetch()} />
          ) : !lists.data ? (
            <Skeleton rows={3} height={56} />
          ) : lists.data.length === 0 ? (
            <EmptyState icon={ListsIcon} title="No lists yet">
              Make one for anything: favourites, games to play with friends, a ranking. Add games from the list, a game's details or a right-click.
            </EmptyState>
          ) : (
            <ul className="lst-cards">
              {lists.data.map((l) => (
                <li key={l.id}>
                  <Link to="/lists" search={{ list: l.id }} className="lst-card">
                    <Mosaic list={l} />
                    <span className="lst-name">{l.name}</span>
                    <span className="lst-sub">{pluralize(l.gameIds.length, "game")}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <BestOf />
      </div>
      <ListDialog open={adding} title="New list" submit="Make list" onClose={() => setAdding(false)} onSubmit={(v) => void create(v)} />
    </>
  );
}
