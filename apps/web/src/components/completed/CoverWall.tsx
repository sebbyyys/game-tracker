import { useQuery } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { useState } from "react";
import { buildRuns, formatDuration } from "@gt/core";
import { api } from "../../lib/api.ts";
import { initials, pickArt, steamTallUrl, type ArtCandidate } from "../../lib/art.ts";
import { shortDate } from "../../lib/dates.ts";
import { keys } from "../../lib/queries.ts";
import type { CompletedView, GameDetail } from "../../lib/types.ts";
import { useArtImages } from "../artImages.tsx";
import type { ArtGame } from "../GameArt.tsx";
import { Icon } from "../ui.tsx";
import { isSteamHeader } from "./wall.ts";

type Item = CompletedView["rows"][number];

/**
 * A game's picture in a portrait box, filling it around your focus point (or whole, on a blurred copy of itself, when you
 * chose that); a game without one gets its title on the plain fallback tile. Without pictures of your own, Steam's tall
 * cover replaces its cached header once it has loaded, when lookups are on.
 */
export function CoverArt({ game, portraits }: { game: ArtGame; portraits: boolean }) {
  const [steam, setSteam] = useState(false);
  const own = !!(game.artPrefs?.cover || game.artPrefs?.banner);
  const upgrade: ArtCandidate[] = steam && !own && game.steamAppId != null ? [{ src: steamTallUrl(game.steamAppId), slot: "cover", soft: true }] : [];
  const art = useArtImages(game, [...upgrade, ...pickArt(game, "tall", { portraits })], { className: "cw-pic", softClass: "cw-tall", backdrop: "cw-bg" });
  if (portraits && !steam && art.size && isSteamHeader(art.size.w, art.size.h)) setSteam(true);

  if (!art.images)
    return (
      <span className="gart cw-none" data-art="none">
        <span className="cw-mono" aria-hidden="true">
          {initials(game.title)}
        </span>
        <span className="cw-name">{game.title}</span>
      </span>
    );
  return <span className="cw-img">{art.images}</span>;
}

/** Which run of the game this completion was, named as in the drawer. Loaded only while the card is hovered or focused. */
function RunLine({ gameId, completion, peek }: { gameId: number; completion: NonNullable<Item["completion"]>; peek: boolean }) {
  const q = useQuery({ queryKey: keys.game(gameId), queryFn: () => api<GameDetail>(`/api/games/${gameId}`), enabled: peek });
  if (!q.data) return null;
  const runs = buildRuns(q.data.game, q.data.playthroughs, q.data.completions);
  const run = runs.find((r) => r.completionId === completion.id) ?? runs.find((r) => r.playthroughId !== null && r.playthroughId === completion.playthroughId);
  return run ? <span>{run.label}</span> : null;
}

/** The inside of one card of the wall: the cover, its score and 100% mark, and the details shown on hover and focus. */
export function CoverCard({ item, today, portraits, peek, detailsId }: { item: Item; today: string; portraits: boolean; peek: boolean; detailsId: string }) {
  const { game, row, completion } = item;
  const [seen, setSeen] = useState(false);
  if (peek && !seen) setSeen(true);
  return (
    <>
      <span className="cw-art">
        <CoverArt game={game} portraits={portraits} />
        <span className="cw-info">
          <span className="cw-info-t">{game.title}</span>
          <span className="cw-more" id={detailsId}>
            <span>{row ? `Finished ${shortDate(row.completedOn, today)}` : "No completion record"}</span>
            {row ? <span>{row.playedMin == null ? "Hours not logged" : `${formatDuration(row.playedMin)} played`}</span> : null}
            {seen && completion ? <RunLine gameId={game.id} completion={completion} peek={peek} /> : null}
          </span>
        </span>
        {row?.hundredPercent ? (
          <span className="cw-mark cw-100" title="Finished at 100%">
            100%
          </span>
        ) : null}
        {row?.score != null ? (
          <span className="cw-mark cw-score">
            <Icon icon={Star} size={11} />
            {row.score}
          </span>
        ) : null}
      </span>
      <span className="cw-cap">{game.title}</span>
    </>
  );
}

/** A year's heading: the year, how many games and the hours logged on them. */
export function WallHeading({ title, summary }: { title: string; summary: string }) {
  return (
    <h2 className="cw-year">
      {title} <span className="cw-sum">{summary}</span>
    </h2>
  );
}
