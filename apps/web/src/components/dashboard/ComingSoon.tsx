import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { countdown, useUpcoming } from "../../lib/notifications.ts";
import { useGameIndex } from "../../lib/queries.ts";
import { releaseWhere } from "../../lib/releases.ts";
import { useGameDrawer } from "../../router.tsx";
import { niceDate } from "../drawer/shared.tsx";
import { GameArt } from "../GameArt.tsx";
import "../../styles/notifications.css";

/**
 * Games you track that aren't out yet, soonest first. Renders nothing when there are none (or the server has no release list).
 * `line` keeps it to one line for the soonest game, with the rest behind "Show all".
 */
export function ComingSoon({ today, line }: { today: string; line?: boolean }) {
  const q = useUpcoming();
  const index = useGameIndex();
  const drawer = useGameDrawer();
  const [all, setAll] = useState(false);
  const items = q.data ?? [];
  if (items.length === 0) return null;
  const one = !!line && !all;
  return (
    <section className={`cs${one ? " one" : ""}`} aria-labelledby="h-cs">
      <div className="cs-head">
        <span className="mark" aria-hidden="true" />
        <h2 id="h-cs">Coming soon</h2>
        {line && items.length > 1 ? (
          <button type="button" className="btn ghost sm cs-more" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show the soonest" : `Show all ${items.length}`}
          </button>
        ) : null}
        <Link to="/calendar" search={{ show: "releases" }} className="cs-all">
          All releases
        </Link>
      </div>
      <ul className="cs-list">
        {(one ? items.slice(0, 1) : items).map((r) => (
          <li key={r.gameId} className="cs-row" data-game-id={r.gameId}>
            {one ? null : <GameArt game={index.data?.find((g) => g.id === r.gameId) ?? { id: r.gameId, title: r.title }} w={64} />}
            <div className="cs-text">
              <button type="button" className="cs-title" onClick={() => drawer.open(r.gameId)}>
                {r.title}
              </button>
              <p>{releaseWhere(r)}</p>
            </div>
            <div className="cs-when">
              {r.releaseDate ? (
                <>
                  <b>{niceDate(r.releaseDate)}</b>
                  <span>{countdown(r.releaseDate, today)}</span>
                </>
              ) : (
                <>
                  <b>{r.releaseYear ?? "Unknown"}</b>
                  <span>{r.releaseYear === Number(today.slice(0, 4)) ? "exact date unknown" : "date not announced"}</span>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
