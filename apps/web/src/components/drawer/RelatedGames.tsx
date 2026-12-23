import { useQuery } from "@tanstack/react-query";
import { useState, type MouseEvent } from "react";
import { api } from "../../lib/api.ts";
import { STATUS_LABEL } from "../../lib/nav.ts";
import type { Game } from "../../lib/types.ts";
import { useOpenGame } from "../../router.tsx";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import "../../styles/related.css";

type RelatedGame = ArtGame & Pick<Game, "status" | "owned">;
interface Group {
  name: string | null;
  total: number;
  games: RelatedGame[];
}

/** How many of each group show before "Show all". */
const FEW = 6;
const MANY = 500;

const statusWord = (g: RelatedGame) => (g.status === "backlog" && !g.owned ? "Wishlist" : STATUS_LABEL[g.status]);

/** Other games of yours from the same series or developer. Nothing at all while loading, or when there are none. */
export function RelatedGames({ gameId }: { gameId: number }) {
  const [all, setAll] = useState({ series: false, developer: false });
  const limit = all.series || all.developer ? MANY : undefined;
  const open = useOpenGame();
  const { data } = useQuery({
    queryKey: ["data", "related", gameId, limit ?? FEW],
    queryFn: () => api<{ series: Group; developer: Group }>(`/api/games/${gameId}/related`, { query: { limit } }),
    placeholderData: (before) => before, // the list stays while the longer one comes
  });
  if (!data || (!data.series.total && !data.developer.total)) return null;

  const go = (e: MouseEvent<HTMLElement>, id: number) => {
    // The row goes away with this game: keep the focus in the panel, and start the next game at its top.
    const panel = e.currentTarget.closest<HTMLElement>('[role="dialog"]');
    panel?.focus({ preventScroll: true });
    panel?.querySelector(".dw-scroll")?.scrollTo({ top: 0 });
    open(id);
  };
  const list = (key: "series" | "developer", heading: string) => {
    const group = data[key];
    if (!group.total) return null;
    const rows = all[key] ? group.games : group.games.slice(0, FEW);
    return (
      <div>
        <h4 id={`dw-rel-${key}`}>{heading}</h4>
        <ul aria-labelledby={`dw-rel-${key}`}>
          {rows.map((g) => (
            <li key={g.id}>
              <button type="button" className="kin-row" onClick={(e) => go(e, g.id)}>
                <GameArt game={g} w={64} />
                <span>
                  <span className="kin-t">{g.title}</span>
                  <span className="kin-s">{statusWord(g)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!all[key] && group.total > FEW ? (
          <button type="button" className="btn sm dw-more" onClick={() => setAll((a) => ({ ...a, [key]: true }))}>
            Show all {group.total}
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <section className="kin" aria-labelledby="dw-related">
      <h3 id="dw-related" className="dw-h3">
        Related games
      </h3>
      {list("series", "Same series")}
      {list("developer", `More from ${data.developer.name}`)}
    </section>
  );
}
