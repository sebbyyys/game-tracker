import { formatDuration } from "@gt/core";
import { shortDate } from "../../../lib/dates.ts";
import { initials } from "../../../lib/art.ts";
import type { CompletedView } from "../../../lib/types.ts";
import { GameArt } from "../../GameArt.tsx";
import "./salon.css";

/** One picture on the salon wall with its label: title, score, and when, how long and where. */
export default function SalonCard({ item: { game, row }, today, large }: { item: CompletedView["rows"][number]; today: string; large: boolean }) {
  const meta = row ? [shortDate(row.completedOn, today), row.playedMin == null ? null : formatDuration(row.playedMin), game.platform].filter(Boolean).join(", ") : "No completion record";
  const art = game.artKinds.includes("header") || game.artKinds.includes("hero");
  return (
    <>
      <span className="sa-art">
        {art ? <GameArt game={game} variant={large ? "hero" : "card"} /> : <span className="sa-noart" aria-hidden="true">{initials(game.title)}</span>}
        {row?.hundredPercent ? <span className="sa-100">100%</span> : null}
      </span>
      <span className="sa-label">
        <span className="sa-title" title={game.title}>{game.title}</span>
        {row?.score != null ? <span className="sa-score">{row.score}</span> : null}
        <span className="sa-meta">{meta}</span>
      </span>
    </>
  );
}
