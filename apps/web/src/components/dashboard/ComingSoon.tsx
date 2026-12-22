import { Link } from "@tanstack/react-router";
import { countdown, useUpcoming } from "../../lib/notifications.ts";
import { useGameIndex } from "../../lib/queries.ts";
import { releaseWhere } from "../../lib/releases.ts";
import { useGameDrawer } from "../../router.tsx";
import { niceDate } from "../drawer/shared.tsx";
import { GameArt } from "../GameArt.tsx";
import "../../styles/notifications.css";

/** Games you track that aren't out yet, soonest first. Renders nothing when there are none (or the server has no release list). */
export function ComingSoon({ today }: { today: string }) {
  const q = useUpcoming();
  const index = useGameIndex();
  const drawer = useGameDrawer();
  const items = q.data ?? [];
  if (items.length === 0) return null;
  return (
    <section className="cs" aria-labelledby="h-cs">
      <div className="cs-head">
        <span className="mark" aria-hidden="true" />
        <h2 id="h-cs">Coming soon</h2>
        <Link to="/calendar" search={{ show: "releases" }} className="cs-all">
          All releases
        </Link>
      </div>
      <ul className="cs-list">
        {items.map((r) => (
          <li key={r.gameId} className="cs-row">
            <GameArt game={index.data?.find((g) => g.id === r.gameId) ?? { id: r.gameId, title: r.title }} w={64} />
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
