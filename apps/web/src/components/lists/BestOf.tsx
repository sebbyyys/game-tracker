import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ListPlus } from "lucide-react";
import { useId, useState } from "react";
import { useRunAction } from "../../lib/actions.ts";
import { shortDate } from "../../lib/dates.ts";
import { bestName, listApi } from "../../lib/lists.ts";
import { queryOptions } from "../../lib/queries.ts";
import { useOpenGame } from "../../router.tsx";
import { ListsIcon } from "../icons/OwnIcon.tsx";
import { Select } from "../Select.tsx";
import { Button, EmptyState, ErrorState, GameArt, Panel, Skeleton } from "../ui.tsx";

/** Your best-scored games by year and genre, worked out from your completion scores, with a button to keep one as a list. */
export function BestOf() {
  const id = useId();
  const navigate = useNavigate();
  const openGame = useOpenGame();
  const { run, busy } = useRunAction();
  const [year, setYear] = useState("");
  const [genre, setGenre] = useState("");
  const best = useQuery({ ...queryOptions.bestOf(year, genre), placeholderData: (before) => before });
  const items = best.data?.items ?? [];
  const name = bestName(year, genre);

  const save = async () => {
    const made = await run(() => listApi.create({ name, numbered: true, gameIds: items.map((i) => i.game.id) }), `Saved as the list ${name}.`);
    if (made) void navigate({ to: "/lists", search: { list: made.id } });
  };

  return (
    <Panel
      className="lst-best"
      title="Best of"
      hue="done"
      aside="From your own scores"
      actions={
        <Button size="sm" icon={ListPlus} disabled={busy || !items.length || best.isPlaceholderData} onClick={() => void save()}>
          Save as a list
        </Button>
      }
    >
      <div className="lst-pick">
        <div className="field">
          <label htmlFor={`${id}-y`}>Year</label>
          <Select id={`${id}-y`} value={year} onChange={setYear} options={[{ value: "", label: "All years" }, ...(best.data?.years ?? []).map((y) => ({ value: String(y), label: String(y) }))]} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-g`}>Genre</label>
          <Select id={`${id}-g`} value={genre} onChange={setGenre} options={[{ value: "", label: "Any genre" }, ...(best.data?.genres ?? []).map((g) => ({ value: g, label: g }))]} />
        </div>
      </div>
      {best.isError && !best.data ? (
        <ErrorState error={best.error} retry={() => void best.refetch()} />
      ) : !best.data ? (
        <Skeleton rows={5} height={44} gap={6} />
      ) : items.length === 0 ? (
        year || genre ? (
          <EmptyState title="Nothing scored here">No finished game with a score matches. Try another year or genre.</EmptyState>
        ) : (
          <EmptyState icon={ListsIcon} title="No scores yet">Give a finished game a score and your best games show up here.</EmptyState>
        )
      ) : (
        <ol className="lst-ranks" aria-label={name}>
          {items.map((it, i) => (
            <li key={it.game.id}>
              <span className="lst-num" aria-hidden="true">{i + 1}</span>
              <button type="button" className="lst-open" data-game-id={it.game.id} onClick={() => openGame(it.game.id)}>
                <GameArt game={it.game} w={64} />
                <span className="lst-txt">
                  <span className="lst-title">{it.game.title}</span>
                  <span className="lst-sub">Finished {shortDate(it.completedOn)}</span>
                </span>
              </button>
              <span className="lst-score">
                <b>{it.score}</b>/10
              </span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
