import { Play } from "lucide-react";
import { useMemo } from "react";
import { formatDuration } from "@gt/core";
import { GameArt, Icon } from "../ui.tsx";
import type { ViewGame } from "../../lib/types.ts";
import type { Row } from "./cells.tsx";
import "../../styles/up-next.css";

const COUNT = 5;

/** The five best games by the "What next" ranking, each with why and a Start playing button. */
export function UpNext({ rows, onStart, onOpen }: { rows: Row[]; onStart: (g: ViewGame) => void; onOpen: (g: ViewGame) => void }) {
  const top = useMemo(
    () =>
      rows
        .filter((r) => r.row.whatNext != null)
        .sort((a, b) => b.row.whatNext! - a.row.whatNext!)
        .slice(0, COUNT),
    [rows],
  );
  if (top.length === 0) return null;
  return (
    <section className="upn" aria-label="Up next">
      <h2 className="upn-h">Up next</h2>
      <ol className="upn-list">
        {top.map((r) => (
          <li key={r.game.id} className="upn-item">
            <GameArt game={r.game} w={44} />
            <div className="upn-body">
              <button type="button" className="upn-t" title={r.game.title} onClick={() => onOpen(r.game)}>
                {r.game.title}
              </button>
              <span className="upn-why">
                {r.row.whatNextReasons.length ? r.row.whatNextReasons.join(" · ") : r.game.hltbMainMin ? `${formatDuration(r.game.hltbMainMin)} main` : "In your backlog"}
              </span>
            </div>
            <button type="button" className="ibtn2 upn-play" aria-label={`Start playing ${r.game.title}`} title="Start playing" onClick={() => onStart(r.game)}>
              <Icon icon={Play} />
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
